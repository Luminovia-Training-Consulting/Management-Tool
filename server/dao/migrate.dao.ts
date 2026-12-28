import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'

export function runMigrations(
  dbInstance: AppDatabase = getDb().db,
  migrationsFolder = './drizzle',
): void {
  migrate(dbInstance, { migrationsFolder })
}
