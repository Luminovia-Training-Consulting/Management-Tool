import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import type { BunSQLiteDatabase } from 'drizzle-orm/bun-sqlite'
import * as schema from './schema'

export type AppDatabase = BunSQLiteDatabase<typeof schema>

export interface DbClient {
  sqlite: Database
  db: AppDatabase
  close: () => void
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

  return {
    sqlite,
    db,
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
