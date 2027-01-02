import { randomUUID } from 'node:crypto'
import { and, asc, count, desc, eq, inArray, isNull, lt, lte, or } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { jobs, notifications } from '../db/schema'
import type { JobRow, NotificationRow } from '../db/schema'
import type { ListNotificationsQuery, NotificationCategory } from '../../shared/schemas/settings'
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

const REDACT_URL_TOKEN_RE = /([?&](?:token|pwd|passcode|password|api_key|secret)=)[^&#\s"'<>]+/gi

function redactPayloadTokens(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.replace(REDACT_URL_TOKEN_RE, '$1[REDACTED]')
  }
  if (Array.isArray(value)) return value.map(redactPayloadTokens)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = redactPayloadTokens(v)
    }
    return out
  }
  return value
}

function mapJobDto(row: JobRow): JobDto {
  return {
    id: row.id,
    type: row.type,
    payload: redactPayloadTokens(safeJsonParse<unknown>(row.payloadJson, {})),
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
  const duePredicate = and(
    lt(jobs.attempts, jobs.maxAttempts),
    or(
      and(eq(jobs.status, 'pending'), lte(jobs.runAfter, input.nowIso)),
      and(
        eq(jobs.status, 'processing'),
        or(isNull(jobs.lockedUntil), lte(jobs.lockedUntil, input.nowIso)),
      ),
    ),
  )
  const staleExhaustedPredicate = and(
    lte(jobs.maxAttempts, jobs.attempts),
    or(
      eq(jobs.status, 'pending'),
      and(
        eq(jobs.status, 'processing'),
        or(isNull(jobs.lockedUntil), lte(jobs.lockedUntil, input.nowIso)),
      ),
    ),
  )
  // Avoid acquiring a write lock on idle scheduler ticks.
  const hasDue = db.select({ id: jobs.id }).from(jobs).where(duePredicate).limit(1).get()
  const hasStaleExhausted = db
    .select({ id: jobs.id })
    .from(jobs)
    .where(staleExhaustedPredicate)
    .limit(1)
    .get()
  if (!hasDue && !hasStaleExhausted) return []

  return db.transaction(
    (tx) => {
      if (hasStaleExhausted) {
        tx.update(jobs)
          .set({
            status: 'failed',
            lockedUntil: null,
            lastError: 'Worker lock expired after reaching max attempts',
            updatedAt: input.nowIso,
          })
          .where(staleExhaustedPredicate)
          .run()
      }
      const dueRows = tx
        .select()
        .from(jobs)
        .where(duePredicate)
        .orderBy(asc(jobs.runAfter), asc(jobs.createdAt))
        .limit(limit)
        .all()
      if (dueRows.length === 0) return []

      const byAttempts = new Map<number, string[]>()
      for (const row of dueRows) {
        const list = byAttempts.get(row.attempts) ?? []
        list.push(row.id)
        byAttempts.set(row.attempts, list)
      }

      const claimed: JobRow[] = []
      for (const [attempts, ids] of byAttempts.entries()) {
        const updated = tx
          .update(jobs)
          .set({
            status: 'processing',
            lockedUntil: input.lockUntilIso,
            attempts: attempts + 1,
            updatedAt: input.nowIso,
          })
          .where(inArray(jobs.id, ids))
          .returning()
          .all()
        claimed.push(...updated)
      }
      claimed.sort(
        (a, b) => a.runAfter.localeCompare(b.runAfter) || a.createdAt.localeCompare(b.createdAt),
      )
      return claimed
    },
    { behavior: 'immediate' },
  )
}

export function markJobCompleted(db: AppDatabase, id: string, nowIso: string): JobRow | undefined {
  return db.transaction(
    (tx) => {
      const existing = tx
        .select({ type: jobs.type, payloadJson: jobs.payloadJson })
        .from(jobs)
        .where(and(eq(jobs.id, id), eq(jobs.status, 'processing')))
        .get()
      if (!existing) return undefined
      const parsed = safeJsonParse<Record<string, unknown>>(existing.payloadJson, {})
      const scrubbedPayload =
        existing.type === 'email:send'
          ? JSON.stringify({
              to: typeof parsed.to === 'string' ? parsed.to : '',
              subject: typeof parsed.subject === 'string' ? parsed.subject : '',
              redacted: true,
            })
          : JSON.stringify({ redacted: true })
      return tx
        .update(jobs)
        .set({
          status: 'completed',
          lockedUntil: null,
          lastError: null,
          payloadJson: scrubbedPayload,
          updatedAt: nowIso,
        })
        .where(and(eq(jobs.id, id), eq(jobs.status, 'processing')))
        .returning()
        .get()
    },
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
      if (!existing || existing.status !== 'processing') return undefined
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
        .where(and(eq(jobs.id, id), eq(jobs.status, 'processing')))
        .returning()
        .get()
    },
    { behavior: 'immediate' },
  )
}

export function releaseUnattemptedJobs(
  db: AppDatabase,
  jobIds: readonly string[],
  nowIso: string,
): number {
  if (jobIds.length === 0) return 0
  return db.transaction(
    (tx) => {
      const rows = tx
        .select({ id: jobs.id, attempts: jobs.attempts })
        .from(jobs)
        .where(and(inArray(jobs.id, [...jobIds]), eq(jobs.status, 'processing')))
        .all()
      let released = 0
      for (const row of rows) {
        tx.update(jobs)
          .set({
            status: 'pending',
            lockedUntil: null,
            attempts: Math.max(0, row.attempts - 1),
            updatedAt: nowIso,
          })
          .where(and(eq(jobs.id, row.id), eq(jobs.status, 'processing')))
          .run()
        released += 1
      }
      return released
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
      if (existing.status === 'completed') {
        throw new DaoError(
          409,
          'JOB_ALREADY_COMPLETED',
          'Abgeschlossene Aufträge können nicht erneut eingereiht werden.',
        )
      }
      if (
        existing.status === 'processing' &&
        existing.lockedUntil &&
        existing.lockedUntil > nowIso
      ) {
        throw new DaoError(409, 'JOB_PROCESSING', 'Auftrag wird aktuell verarbeitet.')
      }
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
      if (
        existing.status === 'processing' &&
        existing.lockedUntil &&
        existing.lockedUntil > nowIso
      ) {
        throw new DaoError(409, 'JOB_PROCESSING', 'Auftrag wird aktuell verarbeitet.')
      }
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
  const unreadCutoffIso = new Date(nowMs - 180 * 86_400_000).toISOString()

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
          or(
            and(
              eq(notifications.isRead, true),
              lt(notifications.createdAt, notificationsCutoffIso),
            ),
            lt(notifications.createdAt, unreadCutoffIso),
          ),
        )
        .returning({ id: notifications.id })
        .all().length
      return { prunedJobs, prunedNotifications }
    },
    { behavior: 'immediate' },
  )
}

export interface NotificationDto {
  id: string
  userId: string
  category: NotificationCategory
  title: string
  body: string
  link: string
  isRead: boolean
  readAt: string | null
  createdAt: string
}

export interface NotificationListResult {
  items: NotificationDto[]
  unreadCount: number
}

function mapNotificationDto(row: NotificationRow): NotificationDto {
  return {
    id: row.id,
    userId: row.userId,
    category: row.category,
    title: row.title,
    body: row.body,
    link: row.link,
    isRead: row.isRead,
    readAt: row.readAt,
    createdAt: row.createdAt,
  }
}

export function listNotifications(
  actor: SessionActor,
  filters: Partial<ListNotificationsQuery> = {},
  db: AppDatabase = getDb().db,
): NotificationListResult {
  const unreadOnly = filters.unreadOnly === 'true' || filters.unreadOnly === '1'
  const limit = Math.max(1, Math.min(100, Math.floor(filters.limit ?? 40)))

  const conditions = [eq(notifications.userId, actor.id)]
  if (unreadOnly) conditions.push(eq(notifications.isRead, false))
  if (filters.category) conditions.push(eq(notifications.category, filters.category))

  const rows = db
    .select()
    .from(notifications)
    .where(and(...conditions))
    .orderBy(desc(notifications.createdAt))
    .limit(limit)
    .all()

  const unreadRow = db
    .select({ value: count() })
    .from(notifications)
    .where(and(eq(notifications.userId, actor.id), eq(notifications.isRead, false)))
    .get()

  return {
    items: rows.map(mapNotificationDto),
    unreadCount: Number(unreadRow?.value ?? 0),
  }
}

export function markNotificationRead(
  actor: SessionActor,
  notificationId: string,
  isRead = true,
  db: AppDatabase = getDb().db,
): NotificationDto {
  return db.transaction(
    (tx) => {
      const existing = tx
        .select()
        .from(notifications)
        .where(and(eq(notifications.id, notificationId), eq(notifications.userId, actor.id)))
        .get()
      if (!existing) {
        throw new DaoError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found')
      }

      const nowIso = nowUtcIso()
      const updated = tx
        .update(notifications)
        .set({
          isRead,
          readAt: isRead ? (existing.readAt ?? nowIso) : null,
        })
        .where(and(eq(notifications.id, notificationId), eq(notifications.userId, actor.id)))
        .returning()
        .get()

      if (!updated) {
        throw new DaoError(500, 'NOTIFICATION_UPDATE_FAILED', 'Failed to update notification')
      }
      return mapNotificationDto(updated)
    },
    { behavior: 'immediate' },
  )
}

export function markAllNotificationsRead(
  actor: SessionActor,
  db: AppDatabase = getDb().db,
): { updated: number } {
  return db.transaction(
    (tx) => {
      const nowIso = nowUtcIso()
      const rows = tx
        .update(notifications)
        .set({ isRead: true, readAt: nowIso })
        .where(and(eq(notifications.userId, actor.id), eq(notifications.isRead, false)))
        .returning({ id: notifications.id })
        .all()
      return { updated: rows.length }
    },
    { behavior: 'immediate' },
  )
}

export function deleteNotification(
  actor: SessionActor,
  notificationId: string,
  db: AppDatabase = getDb().db,
): { deleted: true; id: string } {
  return db.transaction(
    (tx) => {
      const deleted = tx
        .delete(notifications)
        .where(and(eq(notifications.id, notificationId), eq(notifications.userId, actor.id)))
        .returning({ id: notifications.id })
        .get()
      if (!deleted) {
        throw new DaoError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found')
      }
      return { deleted: true as const, id: deleted.id }
    },
    { behavior: 'immediate' },
  )
}

export function clearReadNotifications(
  actor: SessionActor,
  db: AppDatabase = getDb().db,
): { deleted: number } {
  return db.transaction(
    (tx) => {
      const rows = tx
        .delete(notifications)
        .where(and(eq(notifications.userId, actor.id), eq(notifications.isRead, true)))
        .returning({ id: notifications.id })
        .all()
      return { deleted: rows.length }
    },
    { behavior: 'immediate' },
  )
}
