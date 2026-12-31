import { getTableName, is } from 'drizzle-orm'
import { SQLiteTable } from 'drizzle-orm/sqlite-core'
import { pushSQLiteSchema } from 'drizzle-kit/api'
import { getDb, getDbSchemaSyncAdapter } from '../db/client'
import type { AppDatabase, DatabaseHealth } from '../db/client'
import * as schema from '../db/schema'

const ACTIVE_TABLE_NAMES = new Set<string>(
  Object.values(schema as Record<string, unknown>)
    .filter((entry): entry is SQLiteTable => is(entry, SQLiteTable))
    .map((table) => getTableName(table)),
)

let cachedFreshStatements: string[] | null = null

export function getDatabaseHealth(): DatabaseHealth {
  return getDb().readHealth()
}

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

  let totalApplied = 0
  const maxPasses = existingTables.length > 0 ? 3 : 1

  for (let pass = 0; pass < maxPasses; pass++) {
    const plan = await pushSQLiteSchema(
      schema as Record<string, unknown>,
      dbInstance as unknown as Parameters<typeof pushSQLiteSchema>[1],
    )

    if (
      pass === 0 &&
      existingTables.length === 0 &&
      droppedTables.length === 0 &&
      plan.statementsToExecute.length > 0
    ) {
      cachedFreshStatements = [...plan.statementsToExecute]
    }

    if (plan.statementsToExecute.length === 0) {
      break
    }

    if (adapter) {
      adapter.applyStatements(plan.statementsToExecute)
    } else {
      await plan.apply()
    }
    totalApplied += plan.statementsToExecute.length
  }

  return { appliedStatements: totalApplied, droppedTables }
}
