import { getDb } from '../db/client'
import type { DbClient } from '../db/client'

export interface DatabaseHealth {
  journalMode: string
  foreignKeys: number
  sqliteVersion: string
}

export function getDatabaseHealth(client: DbClient = getDb()): DatabaseHealth {
  return client.readHealth()
}
