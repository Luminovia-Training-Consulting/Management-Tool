import { pushSQLiteSchema } from 'drizzle-kit/api'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import * as schema from '../db/schema'

export async function syncDatabaseSchema(
  dbInstance: AppDatabase = getDb().db,
): Promise<{ appliedStatements: number }> {
  const plan = await pushSQLiteSchema(
    schema as Record<string, unknown>,
    dbInstance as unknown as Parameters<typeof pushSQLiteSchema>[1],
  )
  if (plan.statementsToExecute.length > 0) {
    await plan.apply()
  }
  return { appliedStatements: plan.statementsToExecute.length }
}
