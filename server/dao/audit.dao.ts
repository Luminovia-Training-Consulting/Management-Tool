import { randomBytes, randomUUID } from 'node:crypto'
import { and, eq, inArray, or } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, jobs, notifications, users } from '../db/schema'
import type { JobRow } from '../db/schema'
import { getAuditStore } from '../utils/audit-file'
import type { AuditLogRecord } from '../utils/audit-file'
import { isManagementRole } from '../../shared/schemas/common'
import type { UserRole } from '../../shared/schemas/common'
import type { NotificationCategory } from '../../shared/schemas/settings'
import { nowUtcIso } from '../../shared/utils/dates'

type AppTx = Parameters<Parameters<AppDatabase['transaction']>[0]>[0]
export type DbOrTx = AppDatabase | AppTx

export interface SessionActor {
  id: string
  email: string
  name: string
  role: UserRole
  companyId: string | null
  isLecturer?: boolean
  canBookCourses?: boolean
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

interface AuditLogInput {
  actor: SessionActor | { id: string | null; email: string; role: string }
  action: string
  entityType: string
  entityId: string
  summary: string
  details?: Record<string, unknown>
  nowIso?: string
}

interface AuditLogDto {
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

export interface EmailAttachmentRef {
  fileId: string
  filename?: string
}

interface EmailOutboxInput {
  to: string
  subject: string
  text: string
  html?: string
  attachments?: EmailAttachmentRef[]
  runAfterIso?: string
  nowIso?: string
  category?: NotificationCategory
  link?: string
  skipInApp?: boolean
  notifiedUserIds?: Set<string>
  allowInactiveRecipient?: boolean
}

export function safeJsonParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export function requireAdmin(actor: SessionActor): void {
  if (actor.role !== 'admin') {
    throw new DaoError(403, 'FORBIDDEN', 'Admin privileges are required for this action')
  }
}

export function requireManagement(actor: SessionActor): void {
  if (!isManagementRole(actor.role)) {
    throw new DaoError(403, 'FORBIDDEN', 'Management privileges are required for this action')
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

const SENSITIVE_AUDIT_KEY_RE =
  /(?:password|passwd|smtp[-_]?pass|secret|token|api[-_]?key|authorization|cookie)/i
const SENSITIVE_URL_PARAM_RE = /([?&](?:token|pwd|passcode|password|api_key|secret)=)[^&#\s"'<>]+/gi

export function redactSensitiveAuditData(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[TRUNCATED]'
  if (typeof value === 'string') {
    return value.replace(SENSITIVE_URL_PARAM_RE, '$1[REDACTED]')
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveAuditData(item, depth + 1))
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_AUDIT_KEY_RE.test(k)) {
        out[k] = '[REDACTED]'
      } else {
        out[k] = redactSensitiveAuditData(v, depth + 1)
      }
    }
    return out
  }
  return value
}

export function sanitizeEmailSubject(raw: string): string {
  return raw.replace(/[\r\n]+/g, ' ').trim()
}

export function isDeliverableEmailAddress(email: string): boolean {
  const lower = email.trim().toLowerCase()
  return Boolean(lower) && !lower.endsWith('.example')
}

export function insertAuditLogInTx(tx: DbOrTx, input: AuditLogInput): AuditLogRecord {
  const safeDetails = redactSensitiveAuditData(input.details ?? {})
  const row: AuditLogRecord = {
    id: randomUUID(),
    actorUserId: input.actor.id,
    actorEmail: input.actor.email,
    actorRole: input.actor.role,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    summary: input.summary,
    detailsJson: JSON.stringify(safeDetails),
    createdAt: input.nowIso ?? nowUtcIso(),
  }
  getAuditStore(tx).recordEntry(row)
  return row
}

export function clearAuditLogsInTx(tx: DbOrTx): void {
  getAuditStore(tx).clear()
}

export function pruneOldAuditLogs(
  nowIso = nowUtcIso(),
  retentionDays = 30,
  db: AppDatabase = getDb().db,
): number {
  const safeDays = Math.max(1, Math.floor(retentionDays))
  const cutoffIso = new Date(new Date(nowIso).getTime() - safeDays * 86_400_000).toISOString()
  return getAuditStore(db).pruneOlderThan(cutoffIso)
}

function inferNotificationMeta(
  subject: string,
  explicitCategory?: NotificationCategory,
  explicitLink?: string,
): { category: NotificationCategory; title: string; link: string } {
  const title = subject.replace(/^\[Luminovia(?:\s+Support)?\]\s*/i, '').trim() || subject.trim()
  if (explicitCategory && explicitLink) {
    return { category: explicitCategory, title, link: explicitLink }
  }
  if (/Neuer Kurs verfügbar|Ausschreibung|Job Board/i.test(subject)) {
    return {
      category: explicitCategory ?? 'tender',
      title,
      link: explicitLink ?? '/board',
    }
  }
  if (/Rechnung/i.test(subject)) {
    return {
      category: explicitCategory ?? 'finance',
      title,
      link: explicitLink ?? '/finance',
    }
  }
  if (/Bewertung/i.test(subject)) {
    return {
      category: explicitCategory ?? 'rating',
      title,
      link: explicitLink ?? '/profile',
    }
  }
  if (/Support|Ticket/i.test(subject)) {
    return {
      category: explicitCategory ?? 'support',
      title,
      link: explicitLink ?? '/support?tab=tickets',
    }
  }
  if (/Kurs|Dozent|Erinnerung|Sperre/i.test(subject)) {
    return {
      category: explicitCategory ?? 'course',
      title,
      link: explicitLink ?? '/courses',
    }
  }
  return {
    category: explicitCategory ?? 'system',
    title,
    link: explicitLink ?? '/',
  }
}

function mirrorEmailsToNotificationsInTx(
  tx: DbOrTx,
  normalizedRecipients: readonly string[],
  input: {
    subject: string
    text: string
    category?: NotificationCategory
    link?: string
    notifiedUserIds?: Set<string>
  },
  nowIso: string,
): void {
  const emails = [
    ...new Set(normalizedRecipients.map((e) => e.trim().toLowerCase()).filter(Boolean)),
  ]
  if (emails.length === 0) return

  const directUserRows = tx
    .select({ id: users.id, email: users.email, role: users.role, isActive: users.isActive })
    .from(users)
    .where(inArray(users.email, emails))
    .all()
  const directUsers = directUserRows.filter((u) => u.isActive)

  const directUserEmailSet = new Set(directUserRows.map((u) => u.email.trim().toLowerCase()))
  const companyCandidateEmails = emails.filter((e) => !directUserEmailSet.has(e))

  const matchingCompanies =
    companyCandidateEmails.length > 0
      ? tx
          .select({ id: companies.id })
          .from(companies)
          .where(
            and(
              inArray(companies.contactEmail, companyCandidateEmails),
              eq(companies.isActive, true),
            ),
          )
          .all()
      : []

  const companyUsers =
    matchingCompanies.length > 0
      ? tx
          .select({ id: users.id })
          .from(users)
          .where(
            and(
              inArray(
                users.companyId,
                matchingCompanies.map((c) => c.id),
              ),
              eq(users.role, 'company'),
              eq(users.isActive, true),
            ),
          )
          .all()
      : []

  const meta = inferNotificationMeta(input.subject, input.category, input.link)
  const body = input.text.trim().slice(0, 600)
  const seen = input.notifiedUserIds ?? new Set<string>()
  const rows: Array<typeof notifications.$inferInsert> = []

  for (const recipient of [...directUsers, ...companyUsers]) {
    if (seen.has(recipient.id)) continue
    seen.add(recipient.id)
    rows.push({
      id: randomUUID(),
      userId: recipient.id,
      category: meta.category,
      title: meta.title,
      body,
      link: meta.link,
      isRead: false,
      readAt: null,
      createdAt: nowIso,
    })
  }
  if (rows.length > 0) {
    tx.insert(notifications).values(rows).run()
  }
}

export function enqueueEmailInTx(tx: DbOrTx, input: EmailOutboxInput): JobRow | null {
  const email = input.to.trim()
  const lowerEmail = email.toLowerCase()
  const subject = sanitizeEmailSubject(input.subject)
  const nowIso = input.nowIso ?? nowUtcIso()
  if (!input.allowInactiveRecipient && lowerEmail) {
    const recipient = tx
      .select({ isActive: users.isActive, role: users.role, companyId: users.companyId })
      .from(users)
      .where(eq(users.email, lowerEmail))
      .get()
    if (recipient && !recipient.isActive) return null
    if (recipient?.role === 'company' && recipient.companyId) {
      const comp = tx
        .select({ isActive: companies.isActive })
        .from(companies)
        .where(eq(companies.id, recipient.companyId))
        .get()
      if (comp && !comp.isActive) return null
    } else if (!recipient) {
      const matchingCompanies = tx
        .select({ isActive: companies.isActive })
        .from(companies)
        .where(eq(companies.contactEmail, lowerEmail))
        .all()
      if (matchingCompanies.length > 0 && matchingCompanies.every((c) => !c.isActive)) return null
    }
  }

  let row: JobRow | null = null
  if (isDeliverableEmailAddress(lowerEmail)) {
    const inserted = tx
      .insert(jobs)
      .values({
        id: randomUUID(),
        type: 'email:send',
        payloadJson: JSON.stringify({
          to: email,
          subject,
          text: input.text,
          html: input.html,
          ...(input.attachments && input.attachments.length > 0
            ? { attachments: input.attachments }
            : {}),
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

    if (!inserted) {
      throw new DaoError(500, 'JOB_INSERT_FAILED', 'Failed to enqueue email job')
    }
    row = inserted
  }

  if (!input.skipInApp) {
    mirrorEmailsToNotificationsInTx(tx, [email], { ...input, subject }, nowIso)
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
  options?: {
    category?: NotificationCategory
    link?: string
    skipInApp?: boolean
    attachments?: EmailAttachmentRef[]
    allowInactiveRecipient?: boolean
  },
): number {
  const safeSubject = sanitizeEmailSubject(subject)
  const seen = new Set<string>()
  const uniqueEmails: string[] = []
  for (const raw of recipients) {
    const email = raw.trim()
    if (!email) continue
    const key = email.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    uniqueEmails.push(email)
  }
  if (uniqueEmails.length === 0) return 0

  let activeRecipients = uniqueEmails
  if (!options?.allowInactiveRecipient) {
    const lowerSet = uniqueEmails.map((e) => e.toLowerCase())
    const matchedUsers = tx
      .select({
        email: users.email,
        isActive: users.isActive,
        role: users.role,
        companyId: users.companyId,
      })
      .from(users)
      .where(inArray(users.email, lowerSet))
      .all()
    const inactiveSet = new Set(
      matchedUsers.filter((u) => !u.isActive).map((u) => u.email.toLowerCase()),
    )
    const userCompanyIds = [
      ...new Set(
        matchedUsers
          .filter((u) => u.role === 'company' && u.companyId)
          .map((u) => u.companyId as string),
      ),
    ]
    const inactiveCompanyIds =
      userCompanyIds.length > 0
        ? new Set(
            tx
              .select({ id: companies.id, isActive: companies.isActive })
              .from(companies)
              .where(inArray(companies.id, userCompanyIds))
              .all()
              .filter((c) => !c.isActive)
              .map((c) => c.id),
          )
        : new Set<string>()
    for (const u of matchedUsers) {
      if (u.role === 'company' && u.companyId && inactiveCompanyIds.has(u.companyId)) {
        inactiveSet.add(u.email.toLowerCase())
      }
    }
    const matchedUserEmails = new Set(matchedUsers.map((u) => u.email.toLowerCase()))
    const nonUserEmails = lowerSet.filter((e) => !matchedUserEmails.has(e))
    if (nonUserEmails.length > 0) {
      const compByEmail = new Map<string, boolean[]>()
      for (const comp of tx
        .select({ contactEmail: companies.contactEmail, isActive: companies.isActive })
        .from(companies)
        .where(inArray(companies.contactEmail, nonUserEmails))
        .all()) {
        const key = comp.contactEmail.toLowerCase()
        const list = compByEmail.get(key) ?? []
        list.push(comp.isActive)
        compByEmail.set(key, list)
      }
      for (const [emailKey, flags] of compByEmail.entries()) {
        if (flags.length > 0 && flags.every((f) => !f)) inactiveSet.add(emailKey)
      }
    }
    if (inactiveSet.size > 0) {
      activeRecipients = uniqueEmails.filter((e) => !inactiveSet.has(e.toLowerCase()))
    }
  }
  if (activeRecipients.length === 0) return 0

  const ts = nowIso ?? nowUtcIso()
  const attachments =
    options?.attachments && options.attachments.length > 0 ? options.attachments : undefined
  const deliverableRecipients = activeRecipients.filter(isDeliverableEmailAddress)
  if (deliverableRecipients.length > 0) {
    const jobRows = deliverableRecipients.map((email) => ({
      id: randomUUID(),
      type: 'email:send',
      payloadJson: JSON.stringify({
        to: email,
        subject: safeSubject,
        text,
        html,
        ...(attachments ? { attachments } : {}),
      }),
      status: 'pending' as const,
      attempts: 0,
      maxAttempts: 5,
      runAfter: ts,
      lockedUntil: null,
      lastError: null,
      createdAt: ts,
      updatedAt: ts,
    }))
    tx.insert(jobs).values(jobRows).run()
  }

  if (!options?.skipInApp) {
    mirrorEmailsToNotificationsInTx(
      tx,
      activeRecipients,
      { subject: safeSubject, text, category: options?.category, link: options?.link },
      ts,
    )
  }
  return deliverableRecipients.length
}

export function getActiveManagementEmailsInTx(tx: DbOrTx): string[] {
  return tx
    .select({ email: users.email })
    .from(users)
    .where(and(inArray(users.role, ['admin', 'manager']), eq(users.isActive, true)))
    .all()
    .map((row) => row.email)
}

export function importAuditLogRecords(
  records: AuditLogRecord[],
  dbOrTx: DbOrTx = getDb().db,
): number {
  const sanitized = records.map((record) => {
    const parsed = safeJsonParse<unknown>(record.detailsJson, null)
    const detailsJson =
      parsed !== null
        ? JSON.stringify(redactSensitiveAuditData(parsed))
        : String(redactSensitiveAuditData(record.detailsJson))
    return { ...record, detailsJson }
  })
  return getAuditStore(dbOrTx).upsertEntries(sanitized)
}

export const isLecturerUserSql = () =>
  or(eq(users.role, 'lecturer'), eq(users.role, 'senior_lecturer'), eq(users.isLecturer, true))

export function generateIcsToken(): string {
  return randomBytes(24).toString('hex')
}

export function nextSequentialCode(existingCodes: readonly string[], prefix: string): string {
  const taken = new Set(existingCodes)
  let maxNum = 0
  for (const code of existingCodes) {
    const num = Number.parseInt(code.slice(prefix.length), 10)
    if (Number.isFinite(num) && num > maxNum) maxNum = num
  }
  let next = maxNum + 1
  let candidate = `${prefix}${String(next).padStart(4, '0')}`
  while (taken.has(candidate)) {
    next += 1
    candidate = `${prefix}${String(next).padStart(4, '0')}`
  }
  return candidate
}

export function getUserAvatarMap(
  dbOrTx: DbOrTx,
  userIds: ReadonlyArray<string | null | undefined>,
): Map<string, string | null> {
  const uniqueIds = [...new Set(userIds.filter((id): id is string => Boolean(id)))]
  if (uniqueIds.length === 0) return new Map()
  return new Map(
    dbOrTx
      .select({ id: users.id, avatarFileId: users.avatarFileId })
      .from(users)
      .where(inArray(users.id, uniqueIds))
      .all()
      .map((u) => [u.id, u.avatarFileId ?? null]),
  )
}

export function listAuditLogs(
  actor: SessionActor,
  limit = 100,
  db: AppDatabase = getDb().db,
): AuditLogDto[] {
  requireManagement(actor)
  const boundedLimit = Math.max(1, Math.min(1000, Math.floor(limit)))
  const rows = getAuditStore(db).readEntries(boundedLimit)
  const avatarMap = getUserAvatarMap(
    db,
    rows.map((row) => row.actorUserId),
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
