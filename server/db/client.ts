import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import type { BunSQLiteDatabase } from 'drizzle-orm/bun-sqlite'
import * as schema from './schema'
import { aliasAuditStore, registerAuditStore } from '../utils/audit-file'

export type AppDatabase = BunSQLiteDatabase<typeof schema>

export interface DbSchemaSyncAdapter {
  listUserTableNames: () => string[]
  dropObsoleteTables: (allowedTableNames: ReadonlySet<string>) => string[]
  applyStatements: (statements: string[]) => void
  compactDatabase: () => void
}

export interface DbClient {
  sqlite: Database
  db: AppDatabase
  readHealth: () => { journalMode: string; foreignKeys: number; sqliteVersion: string }
  close: () => void
}

const schemaSyncAdapters = new WeakMap<AppDatabase, DbSchemaSyncAdapter>()

export function getDbSchemaSyncAdapter(db: AppDatabase): DbSchemaSyncAdapter | undefined {
  return schemaSyncAdapters.get(db)
}

export function createDbClient(dbPath: string): DbClient {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true })
  }

  const sqlite = new Database(dbPath, { create: true })
  sqlite.exec('PRAGMA busy_timeout = 5000;')
  const currentJournal = sqlite.query('PRAGMA journal_mode').get() as {
    journal_mode?: string
  } | null
  if (String(currentJournal?.journal_mode ?? '').toLowerCase() !== 'wal') {
    sqlite.exec('PRAGMA journal_mode = WAL;')
  }
  sqlite.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA synchronous = NORMAL;
  `)

  const db = drizzle(sqlite, { schema })
  const auditStore = registerAuditStore(db, dbPath)
  const origTransaction = db.transaction.bind(db)
  db.transaction = ((
    fn: Parameters<typeof origTransaction>[0],
    config?: Parameters<typeof origTransaction>[1],
  ) => {
    auditStore.beginTx()
    try {
      const result = origTransaction((tx) => {
        aliasAuditStore(tx, db)
        return fn(tx)
      }, config)
      auditStore.commitTx()
      return result
    } catch (error) {
      auditStore.rollbackTx()
      throw error
    }
  }) as typeof db.transaction

  const sanitizeSyncStatement = (stmt: string): string => {
    const indexFixed = stmt.replace(
      /^(\s*CREATE\s+(?:UNIQUE\s+)?INDEX)\s+(?!IF\s+NOT\s+EXISTS\b)/i,
      '$1 IF NOT EXISTS ',
    )
    const rebuildMatch = indexFixed.match(
      /^(\s*INSERT\s+INTO\s+[`"](__new_[^`"]+)[`"]\s*)\(([^)]+)\)\s*SELECT\s+(.+?)\s+FROM\s+[`"]([^`"]+)[`"]\s*;?\s*$/is,
    )
    if (!rebuildMatch) return indexFixed
    const [, prefix, , rawTargetCols, , sourceTable] = rebuildMatch
    if (!prefix || !rawTargetCols || !sourceTable) return indexFixed
    const escapedSource = sourceTable.replaceAll('"', '""')
    const infoRows = sqlite.query(`PRAGMA table_info("${escapedSource}")`).all() as Array<{
      name: string
    }>
    if (infoRows.length === 0) return indexFixed
    const existingCols = new Set(infoRows.map((r) => r.name))
    const targetCols = rawTargetCols
      .split(',')
      .map((c) => c.trim().replace(/^[`"]|[`"]$/g, ''))
      .filter((col) => existingCols.has(col))
    const colsSql = targetCols.map((c) => `"${c.replaceAll('"', '""')}"`).join(', ')
    return `${prefix}(${colsSql}) SELECT ${colsSql} FROM \`${sourceTable}\`;`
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
        for (const tableName of obsolete) {
          const escaped = tableName.replaceAll('"', '""')
          sqlite.exec(`DROP TABLE IF EXISTS "${escaped}";`)
        }
      } finally {
        sqlite.exec('PRAGMA foreign_keys = ON;')
      }
      return obsolete
    },
    applyStatements: (statements) => {
      const seenIndexStatements = new Set<string>()
      try {
        for (const raw of statements) {
          const stmt = sanitizeSyncStatement(raw)
          if (/^\s*CREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(stmt)) {
            const key = stmt.trim().replace(/\s+/g, ' ')
            if (seenIndexStatements.has(key)) continue
            seenIndexStatements.add(key)
          }
          sqlite.exec(stmt)
        }
      } finally {
        sqlite.exec('PRAGMA foreign_keys = ON;')
      }
    },
    compactDatabase: () => {
      sqlite.exec('PRAGMA wal_checkpoint(TRUNCATE);')
      sqlite.exec('VACUUM;')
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
      const versionRow = sqlite.query('SELECT sqlite_version() AS version').get() as {
        version?: string
      } | null

      return {
        journalMode: String(journalRow?.journal_mode ?? 'unknown').toLowerCase(),
        foreignKeys: Number(fkRow?.foreign_keys ?? 0),
        sqliteVersion: String(versionRow?.version ?? 'unknown'),
      }
    },
    close: () => sqlite.close(),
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
