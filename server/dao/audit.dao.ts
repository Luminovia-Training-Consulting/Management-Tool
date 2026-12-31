import { randomUUID } from 'node:crypto'
import { and, desc, eq } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { auditLogs, jobs, users } from '../db/schema'
import type { AuditLogRow, JobRow } from '../db/schema'
import type { UserRole } from '../../shared/schemas/common'
import { nowUtcIso } from '../../shared/utils/dates'

export type AppTx = Parameters<Parameters<AppDatabase['transaction']>[0]>[0]
export type DbOrTx = AppDatabase | AppTx

export interface SessionActor {
  id: string
  email: string
  name: string
  role: UserRole
  companyId: string | null
}

export class DaoError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
  ) {
    super(message)
    this.name = 'DaoError'
  }
}

export interface AuditLogInput {
  actor: SessionActor | { id: string | null; email: string; role: string }
  action: string
  entityType: string
  entityId: string
  summary: string
  details?: Record<string, unknown>
  nowIso?: string
}

export interface AuditLogDto {
  id: string
  actorUserId: string | null
  actorEmail: string
  actorRole: string
  actorAvatarFileId: string | null
  action: string
  entityType: string
  entityId: string
  summary: string
  details: Record<string, unknown>
  createdAt: string
}

export interface EmailOutboxInput {
  to: string
  subject: string
  text: string
  html?: string
  runAfterIso?: string
  nowIso?: string
}

export function safeJsonParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function requireAdmin(actor: SessionActor): void {
  if (actor.role !== 'admin') {
    throw new DaoError(403, 'FORBIDDEN', 'Admin privileges are required for this action')
  }
}

export function isSqliteUniqueError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  const message = error.message.toUpperCase()
  const causeMsg =
    error.cause instanceof Error ? error.cause.message.toUpperCase() : String(error.cause ?? '')
  return (
    message.includes('UNIQUE CONSTRAINT') ||
    message.includes('SQLITE_CONSTRAINT_UNIQUE') ||
    causeMsg.includes('UNIQUE CONSTRAINT') ||
    causeMsg.includes('SQLITE_CONSTRAINT_UNIQUE')
  )
}

export function insertAuditLogInTx(tx: DbOrTx, input: AuditLogInput): AuditLogRow {
  const row = tx
    .insert(auditLogs)
    .values({
      id: randomUUID(),
      actorUserId: input.actor.id,
      actorEmail: input.actor.email,
      actorRole: input.actor.role,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      summary: input.summary,
      detailsJson: JSON.stringify(input.details ?? {}),
      createdAt: input.nowIso ?? nowUtcIso(),
    })
    .returning()
    .get()

  if (!row) {
    throw new DaoError(500, 'AUDIT_INSERT_FAILED', 'Failed to persist audit log entry')
  }
  return row
}

export function enqueueEmailInTx(tx: DbOrTx, input: EmailOutboxInput): JobRow {
  const nowIso = input.nowIso ?? nowUtcIso()
  const row = tx
    .insert(jobs)
    .values({
      id: randomUUID(),
      type: 'email:send',
      payloadJson: JSON.stringify({
        to: input.to.trim(),
        subject: input.subject,
        text: input.text,
        html: input.html,
      }),
      status: 'pending',
      attempts: 0,
      maxAttempts: 5,
      runAfter: input.runAfterIso ?? nowIso,
      lockedUntil: null,
      lastError: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    .returning()
    .get()

  if (!row) {
    throw new DaoError(500, 'JOB_INSERT_FAILED', 'Failed to enqueue email job')
  }
  return row
}

export function enqueueEmailsInTx(
  tx: DbOrTx,
  recipients: readonly string[],
  subject: string,
  text: string,
  html?: string,
  nowIso?: string,
): number {
  const seen = new Set<string>()
  const ts = nowIso ?? nowUtcIso()
  let count = 0

  for (const raw of recipients) {
    const email = raw.trim()
    if (!email) continue
    const key = email.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    enqueueEmailInTx(tx, { to: email, subject, text, html, nowIso: ts })
    count += 1
  }
  return count
}

export function getActiveAdminEmailsInTx(tx: DbOrTx): string[] {
  return tx
    .select({ email: users.email })
    .from(users)
    .where(and(eq(users.role, 'admin'), eq(users.isActive, true)))
    .all()
    .map((row) => row.email)
}

export function listAuditLogs(
  actor: SessionActor,
  limit = 100,
  db: AppDatabase = getDb().db,
): AuditLogDto[] {
  requireAdmin(actor)
  const boundedLimit = Math.max(1, Math.min(1000, Math.floor(limit)))
  const rows = db
    .select()
    .from(auditLogs)
    .orderBy(desc(auditLogs.createdAt))
    .limit(boundedLimit)
    .all()

  const avatarMap = new Map(
    db
      .select({ id: users.id, avatarFileId: users.avatarFileId })
      .from(users)
      .all()
      .map((u) => [u.id, u.avatarFileId ?? null]),
  )

  return rows.map((row) => ({
    id: row.id,
    actorUserId: row.actorUserId,
    actorEmail: row.actorEmail,
    actorRole: row.actorRole,
    actorAvatarFileId: row.actorUserId ? (avatarMap.get(row.actorUserId) ?? null) : null,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    summary: row.summary,
    details: safeJsonParse<Record<string, unknown>>(row.detailsJson, {}),
    createdAt: row.createdAt,
  }))
}
