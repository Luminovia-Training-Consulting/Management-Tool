import { randomUUID } from 'node:crypto'
import { and, asc, eq, isNotNull, lte, or, sql } from 'drizzle-orm'
import type { AppDatabase } from '../db/client'
import { jobs } from '../db/schema'
import type { JobRow } from '../db/schema'

export interface EnqueueJobInput {
  id?: string
  type: string
  payload: unknown
  runAfterIso: string
  nowIso: string
  maxAttempts?: number
}

export interface ClaimDueJobsInput {
  nowIso: string
  lockUntilIso: string
  limit?: number
}

export function enqueueJob(db: AppDatabase, input: EnqueueJobInput): JobRow {
  return db.transaction(
    (tx) => {
      const id = input.id ?? randomUUID()
      const row = tx
        .insert(jobs)
        .values({
          id,
          type: input.type,
          payloadJson: JSON.stringify(input.payload),
          status: 'pending',
          attempts: 0,
          maxAttempts: input.maxAttempts ?? 5,
          runAfter: input.runAfterIso,
          lockedUntil: null,
          lastError: null,
          createdAt: input.nowIso,
          updatedAt: input.nowIso,
        })
        .returning()
        .get()

      if (!row) {
        throw new Error('Failed to enqueue outbox job')
      }
      return row
    },
    { behavior: 'immediate' },
  )
}

export function claimDueJobs(db: AppDatabase, input: ClaimDueJobsInput): JobRow[] {
  const limit = input.limit ?? 25

  return db.transaction(
    (tx) => {
      const dueRows = tx
        .select()
        .from(jobs)
        .where(
          or(
            and(eq(jobs.status, 'pending'), lte(jobs.runAfter, input.nowIso)),
            and(
              eq(jobs.status, 'processing'),
              isNotNull(jobs.lockedUntil),
              lte(jobs.lockedUntil, input.nowIso),
            ),
          ),
        )
        .orderBy(asc(jobs.runAfter), asc(jobs.createdAt))
        .limit(limit)
        .all()

      const claimed: JobRow[] = []
      for (const row of dueRows) {
        const updated = tx
          .update(jobs)
          .set({
            status: 'processing',
            lockedUntil: input.lockUntilIso,
            attempts: sql`${jobs.attempts} + 1`,
            updatedAt: input.nowIso,
          })
          .where(eq(jobs.id, row.id))
          .returning()
          .get()

        if (updated) {
          claimed.push(updated)
        }
      }

      return claimed
    },
    { behavior: 'immediate' },
  )
}

export function markJobCompleted(db: AppDatabase, id: string, nowIso: string): JobRow | undefined {
  return db.transaction(
    (tx) =>
      tx
        .update(jobs)
        .set({
          status: 'completed',
          lockedUntil: null,
          lastError: null,
          updatedAt: nowIso,
        })
        .where(eq(jobs.id, id))
        .returning()
        .get(),
    { behavior: 'immediate' },
  )
}

export function markJobFailed(
  db: AppDatabase,
  id: string,
  errorMessage: string,
  nextRunAfterIso: string,
  nowIso: string,
): JobRow | undefined {
  return db.transaction(
    (tx) => {
      const existing = tx.select().from(jobs).where(eq(jobs.id, id)).get()
      if (!existing) {
        return undefined
      }

      const exhausted = existing.attempts >= existing.maxAttempts
      return tx
        .update(jobs)
        .set({
          status: exhausted ? 'failed' : 'pending',
          lockedUntil: null,
          runAfter: exhausted ? existing.runAfter : nextRunAfterIso,
          lastError: errorMessage,
          updatedAt: nowIso,
        })
        .where(eq(jobs.id, id))
        .returning()
        .get()
    },
    { behavior: 'immediate' },
  )
}
