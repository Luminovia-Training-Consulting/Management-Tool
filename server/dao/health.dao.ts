import { getDb } from '../db/client'
import type { DbClient } from '../db/client'

export interface DatabaseHealth {
  journalMode: string
  foreignKeys: number
  sqliteVersion: string
}

export function getDatabaseHealth(client: DbClient = getDb()): DatabaseHealth {
  const journalRow = client.sqlite.query('PRAGMA journal_mode').get() as {
    journal_mode?: string
  } | null
  const fkRow = client.sqlite.query('PRAGMA foreign_keys').get() as {
    foreign_keys?: number
  } | null
  const versionRow = client.sqlite.query('SELECT sqlite_version() AS version').get() as {
    version?: string
  } | null

  return {
    journalMode: String(journalRow?.journal_mode ?? 'unknown').toLowerCase(),
    foreignKeys: Number(fkRow?.foreign_keys ?? 0),
    sqliteVersion: String(versionRow?.version ?? 'unknown'),
  }
}
