import { Database } from 'bun:sqlite'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import type { BunSQLiteDatabase } from 'drizzle-orm/bun-sqlite'
import * as schema from './schema'
import { aliasAuditStore, registerAuditStore } from '../utils/audit-file'

export type AppDatabase = BunSQLiteDatabase<typeof schema>

interface DbSchemaSyncAdapter {
  listUserTableNames: () => string[]
  dropObsoleteTables: (allowedTableNames: ReadonlySet<string>) => string[]
  applyStatements: (statements: string[]) => void
  compactDatabase: () => void
  optimizeDatabase: () => void
  createPreSyncBackup: () => string | null
  removePreSyncBackup: (backupPath: string | null) => void
}

export interface DatabaseHealth {
  journalMode: string
  foreignKeys: number
  sqliteVersion: string
}

export interface DbClient {
  sqlite: Database
  db: AppDatabase
  readHealth: () => DatabaseHealth
  close: () => void
}

const schemaSyncAdapters = new WeakMap<AppDatabase, DbSchemaSyncAdapter>()

export function getDbSchemaSyncAdapter(db: AppDatabase): DbSchemaSyncAdapter | undefined {
  return schemaSyncAdapters.get(db)
}

interface TableInfoRow {
  name: string
  type: string
  notnull: number
  dflt_value: string | null
}

function fallbackLiteral(colType: string): string {
  if (/INT|REAL|NUM|FLOA|DOUB/i.test(colType)) return '0'
  if (/BLOB/i.test(colType)) return "X''"
  return "''"
}

export function createDbClient(dbPath: string): DbClient {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true })
  }

  const sqlite = new Database(dbPath, { create: true })
  sqlite.exec('PRAGMA busy_timeout = 5000;')
  if (dbPath !== ':memory:') {
    const currentJournal = sqlite.query('PRAGMA journal_mode').get() as {
      journal_mode?: string
    } | null
    if (String(currentJournal?.journal_mode ?? '').toLowerCase() !== 'wal') {
      sqlite.exec('PRAGMA journal_mode = WAL;')
    }
    sqlite.exec(`
      PRAGMA journal_size_limit = 67108864;
      PRAGMA cache_size = -32000;
      PRAGMA mmap_size = 134217728;
    `)
  }
  sqlite.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA synchronous = NORMAL;
    PRAGMA temp_store = MEMORY;
  `)
  const sqliteVersionRow = sqlite.query('SELECT sqlite_version() AS version').get() as {
    version?: string
  } | null
  const sqliteVersion = String(sqliteVersionRow?.version ?? 'unknown')

  const db = drizzle(sqlite, { schema })
  const auditStore = registerAuditStore(db, dbPath)
  const origTransaction = db.transaction.bind(db)
  const wrapTxForAudit = (
    txObj: AppDatabase | Parameters<Parameters<typeof origTransaction>[0]>[0],
  ) => {
    aliasAuditStore(txObj, db)
    if (typeof txObj.transaction !== 'function') return
    const innerOrig = txObj.transaction.bind(txObj)
    txObj.transaction = ((
      innerFn: Parameters<typeof innerOrig>[0],
      innerConfig?: Parameters<typeof innerOrig>[1],
    ) => {
      auditStore.beginTx()
      try {
        const res = innerOrig((nestedTx) => {
          wrapTxForAudit(nestedTx)
          const res = innerFn(nestedTx)
          if (res instanceof Promise) {
            throw new Error('Async callback is forbidden inside synchronous SQLite transaction')
          }
          return res
        }, innerConfig)
        auditStore.commitTx()
        return res
      } catch (error) {
        auditStore.rollbackTx()
        throw error
      }
    }) as typeof txObj.transaction
  }
  db.transaction = ((
    fn: Parameters<typeof origTransaction>[0],
    config?: Parameters<typeof origTransaction>[1],
  ) => {
    auditStore.beginTx()
    try {
      const result = origTransaction(
        (tx) => {
          wrapTxForAudit(tx)
          const res = fn(tx)
          if (res instanceof Promise) {
            throw new Error('Async callback is forbidden inside synchronous SQLite transaction')
          }
          return res
        },
        config ?? { behavior: 'immediate' },
      )
      auditStore.commitTx()
      return result
    } catch (error) {
      auditStore.rollbackTx()
      throw error
    }
  }) as typeof db.transaction

  const buildRebuildCopySql = (
    newTable: string,
    sourceTable: string,
    explicitTargetCols?: string[],
  ): string | null => {
    const escapedSource = sourceTable.replaceAll('"', '""')
    const escapedNewTable = newTable.replaceAll('"', '""')
    const infoRows = sqlite.query(`PRAGMA table_info("${escapedSource}")`).all() as TableInfoRow[]
    const newInfoRows = sqlite
      .query(`PRAGMA table_info("${escapedNewTable}")`)
      .all() as TableInfoRow[]
    if (infoRows.length === 0 || newInfoRows.length === 0) return null

    const oldColsByName = new Map(infoRows.map((r) => [r.name, r]))
    const newColsByName = new Map(newInfoRows.map((r) => [r.name, r]))
    const insertCols: string[] = []
    const selectExprs: string[] = []
    const includedCols = new Set<string>()
    const candidateCols = explicitTargetCols ?? newInfoRows.map((col) => col.name)

    for (const col of candidateCols) {
      const oldCol = oldColsByName.get(col)
      const newCol = newColsByName.get(col)
      if (!oldCol || !newCol || includedCols.has(col)) continue
      const quotedCol = `"${col.replaceAll('"', '""')}"`
      insertCols.push(quotedCol)
      includedCols.add(col)
      if (newCol.notnull === 1 && oldCol.notnull === 0) {
        selectExprs.push(
          `COALESCE(${quotedCol}, ${newCol.dflt_value ?? fallbackLiteral(newCol.type)})`,
        )
      } else {
        selectExprs.push(quotedCol)
      }
    }

    for (const newCol of newInfoRows) {
      if (oldColsByName.has(newCol.name) || includedCols.has(newCol.name)) continue
      if (newCol.notnull === 1 && newCol.dflt_value === null) {
        const quotedCol = `"${newCol.name.replaceAll('"', '""')}"`
        insertCols.push(quotedCol)
        selectExprs.push(fallbackLiteral(newCol.type))
        includedCols.add(newCol.name)
      }
    }

    if (insertCols.length === 0) return 'SELECT 1;'
    return `INSERT INTO "${escapedNewTable}" (${insertCols.join(', ')}) SELECT ${selectExprs.join(', ')} FROM "${escapedSource}";`
  }

  const sanitizeSyncStatement = (stmt: string): string => {
    const indexFixed = stmt
      .replace(/^(\s*CREATE\s+(?:UNIQUE\s+)?INDEX)\s+(?!IF\s+NOT\s+EXISTS\b)/i, '$1 IF NOT EXISTS ')
      .replace(/^(\s*DROP\s+INDEX)\s+(?!IF\s+EXISTS\b)/i, '$1 IF EXISTS ')
    const rebuildMatch = indexFixed.match(
      /^(\s*INSERT\s+INTO\s+[`"](__new_[^`"]+)[`"]\s*)\(([^)]+)\)\s*SELECT\s+(.+?)\s+FROM\s+[`"]([^`"]+)[`"]\s*;?\s*$/is,
    )
    if (!rebuildMatch) return indexFixed
    const [, , newTable, rawTargetCols, , sourceTable] = rebuildMatch
    if (!newTable || !rawTargetCols || !sourceTable) return indexFixed
    const explicitCols = rawTargetCols.split(',').map((c) => c.trim().replace(/^[`"]|[`"]$/g, ''))
    return buildRebuildCopySql(newTable, sourceTable, explicitCols) ?? indexFixed
  }

  schemaSyncAdapters.set(db, {
    listUserTableNames: () => {
      const rows = sqlite
        .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all() as Array<{ name: string }>
      return rows.map((r) => r.name)
    },
    dropObsoleteTables: (allowedTableNames) => {
      const rows = sqlite
        .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all() as Array<{ name: string }>
      const obsolete = rows.map((r) => r.name).filter((name) => !allowedTableNames.has(name))
      if (obsolete.length === 0) return []
      sqlite.exec('PRAGMA foreign_keys = OFF;')
      try {
        sqlite.exec('BEGIN IMMEDIATE;')
        try {
          for (const tableName of obsolete) {
            const escaped = tableName.replaceAll('"', '""')
            sqlite.exec(`DROP TABLE IF EXISTS "${escaped}";`)
          }
          sqlite.exec('COMMIT;')
        } catch (error) {
          try {
            sqlite.exec('ROLLBACK;')
          } catch {}
          throw error
        }
      } finally {
        sqlite.exec('PRAGMA foreign_keys = ON;')
      }
      return obsolete
    },
    applyStatements: (statements) => {
      const pending = statements.filter((raw) => {
        const trimmed = raw.trim()
        if (!trimmed) return false
        if (/^PRAGMA\s+foreign_keys\b/i.test(trimmed)) return false
        if (
          /^(?:BEGIN(?:\s+(?:DEFERRED|IMMEDIATE|EXCLUSIVE))?(?:\s+TRANSACTION)?|COMMIT(?:\s+TRANSACTION)?|ROLLBACK(?:\s+TRANSACTION)?)\s*;?$/i.test(
            trimmed,
          )
        ) {
          return false
        }
        return true
      })
      if (pending.length === 0) return

      const rebuildTargetTables = new Set<string>()
      for (const raw of pending) {
        const createNewMatch = raw.match(/^\s*CREATE\s+TABLE\s+[`"]__new_([^`"]+)[`"]/i)
        if (createNewMatch?.[1]) rebuildTargetTables.add(createNewMatch[1])
      }

      const createdNewTables = new Set<string>()
      const copiedNewTables = new Set<string>()
      const seenIndexStatements = new Set<string>()
      sqlite.exec('PRAGMA foreign_keys = OFF;')
      try {
        sqlite.exec('BEGIN IMMEDIATE;')
        try {
          for (const raw of pending) {
            if (/^\s*DELETE\s+FROM\s+[`"]?[A-Za-z0-9_]+[`"]?\s*;?\s*$/i.test(raw)) {
              continue
            }

            const dropTableMatch = raw.match(
              /^\s*DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?[`"]([^`"]+)[`"]\s*;?\s*$/i,
            )
            if (dropTableMatch?.[1]) {
              const sourceTable = dropTableMatch[1]
              const newTable = `__new_${sourceTable}`
              if (createdNewTables.has(newTable) && !copiedNewTables.has(newTable)) {
                const copySql = buildRebuildCopySql(newTable, sourceTable)
                if (copySql) {
                  sqlite.exec(copySql)
                  copiedNewTables.add(newTable)
                }
              }
            }

            const stmt = sanitizeSyncStatement(raw)
            const createNewMatch = stmt.match(/^\s*CREATE\s+TABLE\s+[`"](__new_[^`"]+)[`"]/i)
            if (createNewMatch?.[1]) {
              createdNewTables.add(createNewMatch[1])
            }
            const insertNewMatch = stmt.match(/^\s*INSERT\s+INTO\s+[`"](__new_[^`"]+)[`"]/i)
            if (insertNewMatch?.[1]) {
              copiedNewTables.add(insertNewMatch[1])
            }

            if (/^\s*CREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(stmt)) {
              const key = stmt.trim().replace(/\s+/g, ' ')
              if (seenIndexStatements.has(key)) continue
              seenIndexStatements.add(key)
            }
            sqlite.exec(stmt)
          }
          sqlite.exec('COMMIT;')
        } catch (error) {
          try {
            sqlite.exec('ROLLBACK;')
          } catch {}
          throw error
        }
      } finally {
        sqlite.exec('PRAGMA foreign_keys = ON;')
      }
    },
    compactDatabase: () => {
      sqlite.exec('PRAGMA optimize;')
      sqlite.exec('PRAGMA wal_checkpoint(TRUNCATE);')
      sqlite.exec('VACUUM;')
    },
    optimizeDatabase: () => {
      sqlite.exec('PRAGMA optimize;')
    },
    createPreSyncBackup: () => {
      if (dbPath === ':memory:' || !existsSync(dbPath)) return null
      const snap = `${dbPath}.pre-sync`
      const tmp = `${snap}.tmp-${process.pid}`
      rmSync(tmp, { force: true })
      const escapedTmp = tmp.replaceAll('"', '""')
      try {
        sqlite.exec(`VACUUM INTO "${escapedTmp}";`)
        renameSync(tmp, snap)
        return snap
      } catch (error) {
        rmSync(tmp, { force: true })
        throw error
      }
    },
    removePreSyncBackup: (backupPath) => {
      if (!backupPath) return
      rmSync(backupPath, { force: true })
    },
  })

  return {
    sqlite,
    db,
    readHealth: () => {
      const journalRow = sqlite.query('PRAGMA journal_mode').get() as {
        journal_mode?: string
      } | null
      const fkRow = sqlite.query('PRAGMA foreign_keys').get() as {
        foreign_keys?: number
      } | null

      return {
        journalMode: String(journalRow?.journal_mode ?? 'unknown').toLowerCase(),
        foreignKeys: Number(fkRow?.foreign_keys ?? 0),
        sqliteVersion,
      }
    },
    close: () => {
      try {
        sqlite.exec('PRAGMA optimize;')
        if (dbPath !== ':memory:') {
          sqlite.exec('PRAGMA wal_checkpoint(TRUNCATE);')
        }
      } catch {
        // Ignore if connection already closed
      }
      if (globalForDb.__luminoviaDb?.sqlite === sqlite) {
        globalForDb.__luminoviaDb = undefined
        globalForDb.__luminoviaDbPath = undefined
      }
      sqlite.close()
    },
  }
}

const globalForDb = globalThis as typeof globalThis & {
  __luminoviaDb?: DbClient
  __luminoviaDbPath?: string
}

export function getDb(): DbClient {
  const dbPath = process.env.DATABASE_PATH || './.data/luminovia.db'
  if (!globalForDb.__luminoviaDb || globalForDb.__luminoviaDbPath !== dbPath) {
    globalForDb.__luminoviaDb = createDbClient(dbPath)
    globalForDb.__luminoviaDbPath = dbPath
  }
  return globalForDb.__luminoviaDb
}
