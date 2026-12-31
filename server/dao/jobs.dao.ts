import { randomUUID } from 'node:crypto'
import { and, asc, count, desc, eq, isNotNull, lt, lte, or } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { jobs, notifications } from '../db/schema'
import type { JobRow } from '../db/schema'
import { nowUtcIso } from '../../shared/utils/dates'
import {
  DaoError,
  insertAuditLogInTx,
  requireAdmin,
  requireManagement,
  safeJsonParse,
} from './audit.dao'
import type { SessionActor } from './audit.dao'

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

export interface JobDto {
  id: string
  type: string
  payload: unknown
  status: JobRow['status']
  attempts: number
  maxAttempts: number
  runAfter: string
  lockedUntil: string | null
  lastError: string | null
  createdAt: string
  updatedAt: string
}

export interface JobCountsDto {
  pending: number
  processing: number
  completed: number
  failed: number
  total: number
}

function mapJobDto(row: JobRow): JobDto {
  return {
    id: row.id,
    type: row.type,
    payload: safeJsonParse<unknown>(row.payloadJson, {}),
    status: row.status,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    runAfter: row.runAfter,
    lockedUntil: row.lockedUntil,
    lastError: row.lastError,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

export function enqueueJob(db: AppDatabase, input: EnqueueJobInput): JobRow {
  return db.transaction(
    (tx) => {
      const row = tx
        .insert(jobs)
        .values({
          id: input.id ?? randomUUID(),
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
      if (!row) throw new Error('Failed to enqueue outbox job')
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
            attempts: row.attempts + 1,
            updatedAt: input.nowIso,
          })
          .where(eq(jobs.id, row.id))
          .returning()
          .get()
        if (updated) claimed.push(updated)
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
        .set({ status: 'completed', lockedUntil: null, lastError: null, updatedAt: nowIso })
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
      if (!existing) return undefined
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

export function listJobs(limit = 100, db: AppDatabase = getDb().db): JobDto[] {
  const boundedLimit = Math.max(1, Math.min(1000, Math.floor(limit)))
  return db
    .select()
    .from(jobs)
    .orderBy(desc(jobs.createdAt))
    .limit(boundedLimit)
    .all()
    .map(mapJobDto)
}

export function getJobCounts(db: AppDatabase = getDb().db): JobCountsDto {
  const rows = db
    .select({ status: jobs.status, count: count() })
    .from(jobs)
    .groupBy(jobs.status)
    .all()
  const counts: JobCountsDto = { pending: 0, processing: 0, completed: 0, failed: 0, total: 0 }
  for (const row of rows) {
    const c = Number(row.count)
    counts[row.status] = c
    counts.total += c
  }
  return counts
}

function requireJob(
  db: AppDatabase | Parameters<Parameters<AppDatabase['transaction']>[0]>[0],
  jobId: string,
): JobRow {
  const row = db.select().from(jobs).where(eq(jobs.id, jobId)).get()
  if (!row) throw new DaoError(404, 'JOB_NOT_FOUND', 'Auftrag wurde nicht gefunden.')
  return row
}

export function retryJobByAdmin(
  actor: SessionActor,
  jobId: string,
  db: AppDatabase = getDb().db,
): JobDto {
  requireManagement(actor)
  return db.transaction(
    (tx) => {
      const existing = requireJob(tx, jobId)
      const nowIso = nowUtcIso()
      const updated = tx
        .update(jobs)
        .set({
          status: 'pending',
          attempts: 0,
          lockedUntil: null,
          lastError: null,
          runAfter: nowIso,
          updatedAt: nowIso,
        })
        .where(eq(jobs.id, jobId))
        .returning()
        .get()
      if (!updated) throw new DaoError(404, 'JOB_NOT_FOUND', 'Auftrag wurde nicht gefunden.')
      insertAuditLogInTx(tx, {
        actor,
        action: 'job.retried',
        entityType: 'job',
        entityId: jobId,
        summary: `Outbox-Job ${jobId} (${existing.type}) erneut eingereiht`,
        details: { type: existing.type, previousStatus: existing.status },
        nowIso,
      })
      return mapJobDto(updated)
    },
    { behavior: 'immediate' },
  )
}

export function deleteJobByAdmin(
  actor: SessionActor,
  jobId: string,
  db: AppDatabase = getDb().db,
): { deleted: true; id: string } {
  requireAdmin(actor)
  return db.transaction(
    (tx) => {
      const existing = requireJob(tx, jobId)
      const nowIso = nowUtcIso()
      tx.delete(jobs).where(eq(jobs.id, jobId)).run()
      insertAuditLogInTx(tx, {
        actor,
        action: 'job.deleted',
        entityType: 'job',
        entityId: jobId,
        summary: `Outbox-Job ${jobId} (${existing.type}) gelöscht`,
        details: { type: existing.type, previousStatus: existing.status },
        nowIso,
      })
      return { deleted: true as const, id: jobId }
    },
    { behavior: 'immediate' },
  )
}

export function pruneOldJobsAndNotifications(
  db: AppDatabase = getDb().db,
  nowIso = nowUtcIso(),
): { prunedJobs: number; prunedNotifications: number } {
  const nowMs = new Date(nowIso).getTime()
  const jobsCutoffIso = new Date(nowMs - 14 * 86_400_000).toISOString()
  const notificationsCutoffIso = new Date(nowMs - 30 * 86_400_000).toISOString()

  return db.transaction(
    (tx) => {
      const prunedJobs = tx
        .delete(jobs)
        .where(
          or(
            and(eq(jobs.status, 'completed'), lt(jobs.updatedAt, jobsCutoffIso)),
            and(eq(jobs.status, 'failed'), lt(jobs.updatedAt, notificationsCutoffIso)),
          ),
        )
        .returning({ id: jobs.id })
        .all().length
      const prunedNotifications = tx
        .delete(notifications)
        .where(
          and(eq(notifications.isRead, true), lt(notifications.createdAt, notificationsCutoffIso)),
        )
        .returning({ id: notifications.id })
        .all().length
      return { prunedJobs, prunedNotifications }
    },
    { behavior: 'immediate' },
  )
}
