import { getDb } from '../db/client'
import type { DatabaseHealth, DbClient } from '../db/client'

export type { DatabaseHealth }

export function getDatabaseHealth(client: DbClient = getDb()): DatabaseHealth {
  return client.readHealth()
}
