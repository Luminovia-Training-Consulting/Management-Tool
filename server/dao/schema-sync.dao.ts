import { getTableName, is } from 'drizzle-orm'
import { SQLiteTable } from 'drizzle-orm/sqlite-core'
import { pushSQLiteSchema } from 'drizzle-kit/api'
import { getDb, getDbSchemaSyncAdapter } from '../db/client'
import type { AppDatabase } from '../db/client'
import * as schema from '../db/schema'

const ACTIVE_TABLE_NAMES = new Set<string>(
  Object.values(schema as Record<string, unknown>)
    .filter((entry): entry is SQLiteTable => is(entry, SQLiteTable))
    .map((table) => getTableName(table)),
)

let cachedFreshStatements: string[] | null = null

export async function syncDatabaseSchema(
  dbInstance: AppDatabase = getDb().db,
): Promise<{ appliedStatements: number; droppedTables: string[] }> {
  const adapter = getDbSchemaSyncAdapter(dbInstance)
  const existingTables = adapter ? adapter.listUserTableNames() : []

  if (adapter && existingTables.length === 0 && cachedFreshStatements !== null) {
    adapter.applyStatements(cachedFreshStatements)
    return { appliedStatements: cachedFreshStatements.length, droppedTables: [] }
  }

  const droppedTables = adapter ? adapter.dropObsoleteTables(ACTIVE_TABLE_NAMES) : []

  const plan = await pushSQLiteSchema(
    schema as Record<string, unknown>,
    dbInstance as unknown as Parameters<typeof pushSQLiteSchema>[1],
  )

  if (
    existingTables.length === 0 &&
    droppedTables.length === 0 &&
    plan.statementsToExecute.length > 0
  ) {
    cachedFreshStatements = [...plan.statementsToExecute]
  }

  if (plan.statementsToExecute.length > 0) {
    await plan.apply()
  }

  return { appliedStatements: plan.statementsToExecute.length, droppedTables }
}
