import { randomUUID } from 'node:crypto'
import { and, eq, like, or } from 'drizzle-orm'
import { z } from 'zod'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import {
  companies,
  courses,
  files,
  invoices,
  lecturerProfiles,
  ratings,
  supportMessages,
  supportTickets,
  users,
  wikiArticles,
} from '../db/schema'
import { createCompanySchema } from '../../shared/schemas/auth'
import {
  formatZodIssue as sharedFormatZodIssue,
  isManagementRole,
  isPlainObject,
  isoDateSchema,
  payoutModeSchema,
  resolveAutoTone,
  wikiCategoryTone,
} from '../../shared/schemas/common'
import { courseTemplateSchema } from '../../shared/schemas/courses'
import { invoiceStatusSchema } from '../../shared/schemas/finance'
import {
  importCourseItemSchema,
  universalEntityImportSchema,
} from '../../shared/schemas/import-export'
import {
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  wikiArticleSchema,
} from '../../shared/schemas/support'
import { nowUtcIso } from '../../shared/utils/dates'
import {
  DaoError,
  importAuditLogRecords,
  insertAuditLogInTx,
  nextSequentialCode,
} from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'
import {
  computeCourseSchedule,
  hasLecturerOverlapInTx,
  isLecturerBlockedInTx,
} from './course-rules.dao'
import { createCourseInTx } from './courses.dao'
import { resolveOrCreateImportCompanyInTx } from './import-export.dao'
import { createTemplateInTx } from './templates.dao'

interface UniversalImportResult {
  entity: string
  importedCount: number
  details: Record<string, number>
}

function parseItem<T>(schema: z.ZodType<T>, raw: unknown, code: string, label: string): T {
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    throw new DaoError(
      400,
      code,
      `${label}: ${sharedFormatZodIssue(parsed.error, 'Invalid payload').message}`,
    )
  }
  return parsed.data
}

function extractEntityItems(
  items: unknown[] | undefined,
  data: unknown,
  nestedKey: string,
): unknown[] {
  if (Array.isArray(items)) return items
  if (Array.isArray(data)) return data
  if (isPlainObject(data) && Array.isArray(data[nestedKey])) return data[nestedKey]
  throw new DaoError(
    400,
    'INVALID_IMPORT_PAYLOAD',
    `Expected an array in "items" or "data.${nestedKey}" for import`,
  )
}

function extractCandidateId(raw: unknown): string | null {
  return isPlainObject(raw) && typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : null
}

function hasId(
  tx: DbOrTx,
  table:
    | typeof wikiArticles
    | typeof companies
    | typeof users
    | typeof courses
    | typeof files
    | typeof invoices
    | typeof ratings
    | typeof supportTickets
    | typeof supportMessages,
  id: string,
): boolean {
  return Boolean(tx.select({ id: table.id }).from(table).where(eq(table.id, id)).get())
}

function pickId(
  tx: DbOrTx,
  table: typeof wikiArticles | typeof companies | typeof users,
  candidateId: string | null,
): string {
  return candidateId && !hasId(tx, table, candidateId) ? candidateId : randomUUID()
}

function existingIdOrNull(
  tx: DbOrTx,
  table: typeof companies | typeof courses | typeof files | typeof users,
  id: string | null | undefined,
): string | null {
  return id && hasId(tx, table, id) ? id : null
}

function generateImportTicketCodeInTx(tx: DbOrTx, year = 2027): string {
  const prefix = `SUP-${year}-`
  const codes = tx
    .select({ ticketCode: supportTickets.ticketCode })
    .from(supportTickets)
    .where(like(supportTickets.ticketCode, `${prefix}%`))
    .all()
    .map((r) => r.ticketCode)
  return nextSequentialCode(codes, prefix)
}

const optionalEmailSchema = z.union([z.string().trim().email(), z.literal('')]).optional()

const importInvoiceItemSchema = z.object({
  id: z.string().trim().min(1).max(120).optional(),
  invoiceNumber: z.string().trim().min(1).max(80),
  lecturerId: z.string().trim().min(1).nullable().optional(),
  lecturerEmail: optionalEmailSchema,
  courseId: z.string().trim().min(1).nullable().optional(),
  fileId: z.string().trim().min(1).nullable().optional(),
  amountCents: z.number().int().min(1).max(500_000_000),
  status: invoiceStatusSchema.default('open'),
  dueDate: isoDateSchema.nullable().optional(),
  notes: z.string().trim().max(1000).default(''),
  paidAt: z.string().nullable().optional(),
  paidByUserId: z.string().trim().min(1).nullable().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
})

const importRatingItemSchema = z.object({
  id: z.string().trim().min(1).max(120).optional(),
  lecturerId: z.string().trim().min(1).optional(),
  lecturerEmail: optionalEmailSchema,
  companyId: z.string().trim().min(1).nullable().optional(),
  courseId: z.string().trim().min(1).nullable().optional(),
  authorUserId: z.string().trim().min(1).nullable().optional(),
  authorName: z.string().trim().max(160).optional(),
  stars: z.number().int().min(1).max(5),
  comment: z.string().trim().min(1).max(2000),
  createdAt: z.string().optional(),
})

const importTicketMessageSchema = z.object({
  id: z.string().trim().min(1).max(120).optional(),
  authorUserId: z.string().trim().min(1).nullable().optional(),
  authorName: z.string().trim().max(160).optional(),
  authorRole: z.string().trim().max(40).optional(),
  body: z.string().trim().min(1).max(5000),
  createdAt: z.string().optional(),
})

const importTicketItemSchema = z.object({
  id: z.string().trim().min(1).max(120).optional(),
  ticketCode: z.string().trim().max(40).optional(),
  authorUserId: z.string().trim().min(1).optional(),
  subject: z.string().trim().min(2).max(200),
  category: z.enum(TICKET_CATEGORIES).default('course'),
  priority: z.enum(TICKET_PRIORITIES).default('normal'),
  status: z.enum(TICKET_STATUSES).default('open'),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
  messages: z.array(importTicketMessageSchema).optional(),
})

const importLogItemSchema = z.object({
  id: z.string().trim().min(1).max(120).optional(),
  actorUserId: z.string().trim().nullable().optional(),
  actorEmail: z.string().trim().min(1).max(200).default('imported@luminovia.system'),
  actorRole: z.string().trim().min(1).max(40).default('system'),
  action: z.string().trim().min(1).max(120),
  entityType: z.string().trim().min(1).max(120),
  entityId: z.string().trim().min(1).max(200),
  summary: z.string().trim().min(1).max(1000),
  details: z.record(z.string(), z.unknown()).optional(),
  detailsJson: z.string().optional(),
  createdAt: z.string().optional(),
})

const importLecturerItemSchema = z.object({
  id: z.string().trim().min(1).max(120).optional(),
  email: z.string().trim().email().max(200),
  name: z.string().trim().min(2).max(160),
  isActive: z.boolean().default(true),
  canBookCourses: z.boolean().optional(),
  headline: z.string().trim().max(240).default(''),
  bio: z.string().trim().max(4000).default(''),
  qualificationsText: z.string().trim().max(4000).default(''),
  skills: z.array(z.string().trim().min(1).max(80)).default([]),
  phone: z.string().trim().max(80).default(''),
  city: z.string().trim().max(120).default(''),
  website: z.string().trim().max(300).default(''),
  payoutMode: payoutModeSchema.default('percent'),
  payoutValue: z.number().int().min(0).max(100_000_000).default(5000),
})

function resolveAdminCompanyIdInTx(
  tx: DbOrTx,
  actor: SessionActor,
  companyId?: string | null,
  companyCode?: string | null,
  companyName?: string | null,
): string {
  const resolved = resolveOrCreateImportCompanyInTx(tx, actor, {
    itemCompanyId: companyId,
    companyCode,
    companyName,
  })
  if (resolved) return resolved
  const fallback = tx.select({ id: companies.id }).from(companies).limit(1).get()
  if (!fallback) {
    throw new DaoError(400, 'COMPANY_REQUIRED', 'No company exists in the database for import')
  }
  return fallback.id
}

function resolveLecturerIdInTx(
  tx: DbOrTx,
  lecturerId?: string | null,
  lecturerEmail?: string | null,
  activeOnly = false,
): string | null {
  const isLecturerFilter = or(eq(users.role, 'lecturer'), eq(users.isLecturer, true))
  if (lecturerId) {
    const found = tx
      .select({ id: users.id, isActive: users.isActive })
      .from(users)
      .where(and(eq(users.id, lecturerId), isLecturerFilter))
      .get()
    if (found && (!activeOnly || found.isActive)) return found.id
  }
  if (lecturerEmail?.trim()) {
    const byEmail = tx
      .select({ id: users.id, isActive: users.isActive })
      .from(users)
      .where(and(eq(users.email, lecturerEmail.trim().toLowerCase()), isLecturerFilter))
      .get()
    if (byEmail && (!activeOnly || byEmail.isActive)) return byEmail.id
  }
  return null
}

function importWikiItemsInTx(tx: DbOrTx, rawItems: unknown[], nowIso: string): number {
  let count = 0
  for (let i = 0; i < rawItems.length; i += 1) {
    const raw = rawItems[i]
    const input = parseItem(wikiArticleSchema, raw, 'INVALID_WIKI_ITEM', `Wiki item #${i + 1}`)
    const slug = input.slug.trim().toLowerCase()
    const payload = {
      category: input.category,
      tone: input.tone ?? wikiCategoryTone(input.category),
      titleDe: input.titleDe.trim(),
      titleEn: input.titleEn.trim(),
      summaryDe: input.summaryDe.trim(),
      summaryEn: input.summaryEn.trim(),
      bodyDe: input.bodyDe.trim(),
      bodyEn: input.bodyEn.trim(),
      sortOrder: input.sortOrder,
      updatedAt: nowIso,
    }
    const existing = tx
      .select({ id: wikiArticles.id })
      .from(wikiArticles)
      .where(eq(wikiArticles.slug, slug))
      .get()
    if (existing) {
      tx.update(wikiArticles).set(payload).where(eq(wikiArticles.id, existing.id)).run()
    } else {
      tx.insert(wikiArticles)
        .values({ id: pickId(tx, wikiArticles, extractCandidateId(raw)), slug, ...payload })
        .run()
    }
    count += 1
  }
  return count
}

function importCompanyItemsInTx(tx: DbOrTx, rawItems: unknown[], nowIso: string): number {
  let count = 0
  for (let i = 0; i < rawItems.length; i += 1) {
    const raw = rawItems[i]
    const input = parseItem(
      createCompanySchema,
      raw,
      'INVALID_COMPANY_ITEM',
      `Company item #${i + 1}`,
    )
    const code = input.code.trim().toUpperCase()
    const existing = tx
      .select({ id: companies.id, labelTone: companies.labelTone })
      .from(companies)
      .where(eq(companies.code, code))
      .get()
    const payload = {
      name: input.name.trim(),
      labelTone:
        input.labelTone ??
        existing?.labelTone ??
        resolveAutoTone(
          `${code} ${input.name.trim()}`,
          tx
            .select({ labelTone: companies.labelTone })
            .from(companies)
            .all()
            .map((r) => r.labelTone),
        ),
      contactPerson: input.contactPerson.trim(),
      contactEmail: input.contactEmail.trim().toLowerCase(),
      phone: input.phone.trim(),
      website: input.website?.trim() || null,
      address: input.address?.trim() || null,
      defaultHasCredentials: input.defaultHasCredentials,
      updatedAt: nowIso,
    }
    if (existing) {
      tx.update(companies).set(payload).where(eq(companies.id, existing.id)).run()
    } else {
      tx.insert(companies)
        .values({
          id: pickId(tx, companies, extractCandidateId(raw)),
          code,
          ...payload,
          createdAt: nowIso,
        })
        .run()
    }
    count += 1
  }
  return count
}

function importLecturerItemsInTx(
  tx: DbOrTx,
  actor: SessionActor,
  rawItems: unknown[],
  fallbackPasswordHash: string,
  nowIso: string,
): number {
  let count = 0
  for (let i = 0; i < rawItems.length; i += 1) {
    const input = parseItem(
      importLecturerItemSchema,
      rawItems[i],
      'INVALID_LECTURER_ITEM',
      `Lecturer item #${i + 1}`,
    )
    const email = input.email.trim().toLowerCase()
    const payoutValue =
      input.payoutMode === 'percent' ? Math.min(10000, input.payoutValue) : input.payoutValue
    const existing = tx.select().from(users).where(eq(users.email, email)).get()

    let lecturerId: string
    if (existing) {
      if (existing.role !== 'lecturer' && !existing.isLecturer) {
        throw new DaoError(
          409,
          'EMAIL_ROLE_CONFLICT',
          `Lecturer item #${i + 1}: Email ${email} belongs to a non-lecturer account`,
        )
      }
      if (actor.role !== 'admin' && existing.role !== 'lecturer') {
        throw new DaoError(
          403,
          'FORBIDDEN',
          `Lecturer item #${i + 1}: Only admins may modify management accounts`,
        )
      }
      lecturerId = existing.id
      tx.update(users)
        .set({
          name: input.name.trim(),
          ...(existing.role === 'lecturer' ? { isActive: input.isActive } : {}),
          ...(input.canBookCourses !== undefined ? { canBookCourses: input.canBookCourses } : {}),
          ...(existing.role === 'lecturer' && !input.isActive
            ? { sessionVersion: existing.sessionVersion + 1 }
            : {}),
          updatedAt: nowIso,
        })
        .where(eq(users.id, existing.id))
        .run()
    } else {
      lecturerId = pickId(tx, users, input.id?.trim() || null)
      tx.insert(users)
        .values({
          id: lecturerId,
          email,
          name: input.name.trim(),
          role: 'lecturer',
          companyId: null,
          isLecturer: true,
          canBookCourses: input.canBookCourses ?? true,
          passwordHash: fallbackPasswordHash,
          isActive: input.isActive,
          sessionVersion: 1,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run()
    }

    const profilePayload = {
      headline: input.headline,
      bio: input.bio,
      qualificationsText: input.qualificationsText,
      skillsJson: JSON.stringify(input.skills),
      phone: input.phone,
      city: input.city,
      website: input.website,
      payoutMode: input.payoutMode,
      payoutValue,
      updatedAt: nowIso,
    }
    const existingProfile = tx
      .select({ userId: lecturerProfiles.userId })
      .from(lecturerProfiles)
      .where(eq(lecturerProfiles.userId, lecturerId))
      .get()
    if (existingProfile) {
      tx.update(lecturerProfiles)
        .set(profilePayload)
        .where(eq(lecturerProfiles.userId, lecturerId))
        .run()
    } else {
      tx.insert(lecturerProfiles)
        .values({ userId: lecturerId, ...profilePayload, createdAt: nowIso })
        .run()
    }
    count += 1
  }
  return count
}

function importTemplateItemsInTx(tx: DbOrTx, actor: SessionActor, rawItems: unknown[]): number {
  const isMgmt = isManagementRole(actor.role)
  let count = 0
  for (let i = 0; i < rawItems.length; i += 1) {
    const raw = rawItems[i]
    const input = parseItem(
      courseTemplateSchema,
      raw,
      'INVALID_TEMPLATE_ITEM',
      `Template item #${i + 1}`,
    )
    const companyCode =
      isPlainObject(raw) && typeof raw.companyCode === 'string' ? raw.companyCode : null
    const companyName =
      isPlainObject(raw) && typeof raw.companyName === 'string' ? raw.companyName : null
    const companyId =
      actor.role === 'company'
        ? actor.companyId
        : resolveAdminCompanyIdInTx(tx, actor, input.companyId, companyCode, companyName)
    if (!companyId) {
      throw new DaoError(400, 'COMPANY_REQUIRED', `Template item #${i + 1} requires a company`)
    }
    createTemplateInTx(tx, actor, {
      ...input,
      companyId,
      className: input.className ?? '',
      labels: input.labels ?? [],
      lecturerPayoutOverrideMode: isMgmt ? input.lecturerPayoutOverrideMode : 'auto',
      lecturerPayoutOverrideValue: isMgmt ? (input.lecturerPayoutOverrideValue ?? null) : null,
      internalNotes: isMgmt ? input.internalNotes : '',
    })
    count += 1
  }
  return count
}

function importCourseItemsInTx(tx: DbOrTx, actor: SessionActor, rawItems: unknown[]): number {
  const isMgmt = isManagementRole(actor.role)
  let count = 0
  for (let i = 0; i < rawItems.length; i += 1) {
    const raw = rawItems[i]
    const item = parseItem(
      importCourseItemSchema,
      raw,
      'INVALID_COURSE_ITEM',
      `Course item #${i + 1}`,
    )
    const companyId =
      actor.role === 'company'
        ? actor.companyId
        : resolveAdminCompanyIdInTx(tx, actor, item.companyId, item.companyCode, item.companyName)
    if (!companyId) {
      throw new DaoError(400, 'COMPANY_REQUIRED', `Course item #${i + 1} requires a company`)
    }

    let lecturerId = resolveLecturerIdInTx(tx, item.lecturerId, item.lecturerEmail, true)
    const rawStatus = isPlainObject(raw) && typeof raw.status === 'string' ? raw.status : undefined
    let status: 'draft' | 'published' | 'assigned' =
      item.targetMode === 'published' ||
      item.targetMode === 'assigned' ||
      item.targetMode === 'draft'
        ? item.targetMode
        : rawStatus === 'published' || rawStatus === 'assigned' || rawStatus === 'draft'
          ? rawStatus
          : 'draft'

    if (lecturerId && isLecturerBlockedInTx(tx, companyId, lecturerId)) {
      lecturerId = null
    }
    if (status === 'published') {
      lecturerId = null
    } else if (status === 'assigned') {
      if (!lecturerId) {
        status = 'draft'
      } else if (
        hasLecturerOverlapInTx(tx, lecturerId, computeCourseSchedule(item.sessions).sortedSessions)
          .overlap
      ) {
        status = 'draft'
        lecturerId = null
      }
    }

    const rawCode = item.courseCode?.trim() || undefined
    const existingByCode = rawCode
      ? tx.select({ id: courses.id }).from(courses).where(eq(courses.courseCode, rawCode)).get()
      : undefined
    createCourseInTx(tx, actor, {
      courseCode: existingByCode ? undefined : rawCode,
      companyId,
      lecturerId,
      templateId: null,
      title: item.title,
      description: item.description,
      className: item.className ?? '',
      labels: item.labels ?? [],
      currency: item.currency ?? 'EUR',
      claimMode: item.claimMode ?? 'instant',
      freeCancellationUntil: item.freeCancellationUntil ?? null,
      status,
      requiresExam: item.requiresExam,
      requiresCertification: item.requiresCertification,
      accessType: item.accessType,
      credentialsProvided: item.credentialsProvided,
      meetingLink: item.meetingLink ?? null,
      companyPriceCents: item.companyPriceCents,
      lecturerPayoutMode: isMgmt ? item.lecturerPayoutMode : 'auto',
      lecturerPayoutValue: isMgmt ? (item.lecturerPayoutValue ?? null) : null,
      internalNotes: isMgmt ? item.internalNotes : '',
      sessions: item.sessions,
      saveAsTemplate: false,
    })
    count += 1
  }
  return count
}

function importInvoiceItemsInTx(
  tx: DbOrTx,
  actor: SessionActor,
  rawItems: unknown[],
  nowIso: string,
): number {
  const isMgmt = isManagementRole(actor.role)
  let count = 0
  for (let i = 0; i < rawItems.length; i += 1) {
    const item = parseItem(
      importInvoiceItemSchema,
      rawItems[i],
      'INVALID_INVOICE_ITEM',
      `Invoice item #${i + 1}`,
    )
    if (item.id && hasId(tx, invoices, item.id)) continue

    const lecturerId =
      actor.role === 'lecturer'
        ? actor.id
        : (resolveLecturerIdInTx(tx, item.lecturerId, item.lecturerEmail, false) ??
          (actor.isLecturer ? actor.id : null))
    if (!lecturerId) {
      throw new DaoError(
        400,
        'LECTURER_NOT_FOUND',
        `Invoice item #${i + 1} (${item.invoiceNumber}): matching lecturer not found`,
      )
    }

    const resolvedCourseId = existingIdOrNull(tx, courses, item.courseId)
    const resolvedFileId = existingIdOrNull(tx, files, item.fileId)
    if (!isMgmt && resolvedFileId) {
      const fRow = tx
        .select({ ownerUserId: files.ownerUserId })
        .from(files)
        .where(eq(files.id, resolvedFileId))
        .get()
      if (fRow && fRow.ownerUserId !== actor.id) {
        throw new DaoError(
          403,
          'FORBIDDEN',
          `Invoice item #${i + 1}: cannot attach another user's file`,
        )
      }
    }
    if (!isMgmt && resolvedCourseId) {
      const cRow = tx
        .select({ lecturerId: courses.lecturerId })
        .from(courses)
        .where(eq(courses.id, resolvedCourseId))
        .get()
      if (cRow && cRow.lecturerId !== actor.id) {
        throw new DaoError(
          403,
          'FORBIDDEN',
          `Invoice item #${i + 1}: cannot attach invoice to another lecturer's course`,
        )
      }
    }

    const status = isMgmt ? item.status : 'open'
    tx.insert(invoices)
      .values({
        id: item.id ?? randomUUID(),
        invoiceNumber: item.invoiceNumber.trim(),
        lecturerId,
        courseId: resolvedCourseId,
        fileId: resolvedFileId,
        amountCents: item.amountCents,
        status,
        dueDate: item.dueDate ?? null,
        notes: item.notes.trim(),
        paidAt: isMgmt && status === 'paid' ? (item.paidAt ?? nowIso) : null,
        paidByUserId: isMgmt ? existingIdOrNull(tx, users, item.paidByUserId) : null,
        createdAt: item.createdAt ?? nowIso,
        updatedAt: item.updatedAt ?? nowIso,
      })
      .run()
    count += 1
  }
  return count
}

function importRatingItemsInTx(
  tx: DbOrTx,
  actor: SessionActor,
  rawItems: unknown[],
  nowIso: string,
): number {
  let count = 0
  for (let i = 0; i < rawItems.length; i += 1) {
    const item = parseItem(
      importRatingItemSchema,
      rawItems[i],
      'INVALID_RATING_ITEM',
      `Rating item #${i + 1}`,
    )
    if (item.id && hasId(tx, ratings, item.id)) continue

    const lecturerId = resolveLecturerIdInTx(tx, item.lecturerId, item.lecturerEmail, false)
    if (!lecturerId) {
      throw new DaoError(
        400,
        'LECTURER_NOT_FOUND',
        `Rating item #${i + 1}: matching lecturer not found`,
      )
    }
    if (lecturerId === actor.id) {
      throw new DaoError(403, 'FORBIDDEN', `Rating item #${i + 1}: self-rating is not allowed`)
    }
    const resolvedCourseId = existingIdOrNull(tx, courses, item.courseId)
    if (actor.role === 'company' && resolvedCourseId) {
      const cRow = tx
        .select({ companyId: courses.companyId })
        .from(courses)
        .where(eq(courses.id, resolvedCourseId))
        .get()
      if (cRow && cRow.companyId !== actor.companyId) {
        throw new DaoError(
          403,
          'FORBIDDEN',
          `Rating item #${i + 1}: cannot rate another company's course`,
        )
      }
    }
    tx.insert(ratings)
      .values({
        id: item.id ?? randomUUID(),
        lecturerId,
        companyId:
          actor.role === 'company'
            ? actor.companyId
            : existingIdOrNull(tx, companies, item.companyId),
        courseId: resolvedCourseId,
        authorUserId:
          actor.role === 'company'
            ? actor.id
            : (existingIdOrNull(tx, users, item.authorUserId) ?? actor.id),
        authorName: actor.role === 'company' ? actor.name : item.authorName?.trim() || actor.name,
        stars: item.stars,
        comment: item.comment.trim(),
        createdAt: item.createdAt ?? nowIso,
      })
      .run()
    count += 1
  }
  return count
}

function importTicketItemsInTx(
  tx: DbOrTx,
  actor: SessionActor,
  rawItems: unknown[],
  nowIso: string,
): number {
  const isMgmt = isManagementRole(actor.role)
  let count = 0
  for (let i = 0; i < rawItems.length; i += 1) {
    const item = parseItem(
      importTicketItemSchema,
      rawItems[i],
      'INVALID_TICKET_ITEM',
      `Ticket item #${i + 1}`,
    )
    if (item.id && hasId(tx, supportTickets, item.id)) continue

    const rawCode = item.ticketCode?.trim()
    const codeExists = rawCode
      ? Boolean(
          tx
            .select({ id: supportTickets.id })
            .from(supportTickets)
            .where(eq(supportTickets.ticketCode, rawCode))
            .get(),
        )
      : false
    const ticketId = item.id ?? randomUUID()
    tx.insert(supportTickets)
      .values({
        id: ticketId,
        ticketCode: rawCode && !codeExists ? rawCode : generateImportTicketCodeInTx(tx),
        authorUserId: isMgmt
          ? (existingIdOrNull(tx, users, item.authorUserId) ?? actor.id)
          : actor.id,
        subject: item.subject.trim(),
        category: item.category,
        priority: item.priority,
        status: isMgmt
          ? item.status
          : item.status === 'resolved' || item.status === 'closed'
            ? item.status
            : 'open',
        createdAt: item.createdAt ?? nowIso,
        updatedAt: item.updatedAt ?? nowIso,
      })
      .run()

    for (const msg of item.messages ?? []) {
      if (msg.id && hasId(tx, supportMessages, msg.id)) continue
      tx.insert(supportMessages)
        .values({
          id: msg.id ?? randomUUID(),
          ticketId,
          authorUserId: isMgmt ? existingIdOrNull(tx, users, msg.authorUserId) : actor.id,
          authorName: isMgmt ? msg.authorName?.trim() || actor.name : actor.name,
          authorRole: isMgmt ? msg.authorRole?.trim() || actor.role : actor.role,
          body: msg.body.trim(),
          createdAt: msg.createdAt ?? nowIso,
        })
        .run()
    }
    count += 1
  }
  return count
}

function importLogItemsInTx(tx: DbOrTx, rawItems: unknown[], nowIso: string): number {
  const records = rawItems.map((raw, i) => {
    const item = parseItem(importLogItemSchema, raw, 'INVALID_LOG_ITEM', `Log item #${i + 1}`)
    return {
      id: item.id ?? randomUUID(),
      actorUserId: item.actorUserId ?? null,
      actorEmail: item.actorEmail,
      actorRole: item.actorRole,
      action: item.action,
      entityType: item.entityType,
      entityId: item.entityId,
      summary: item.summary,
      detailsJson:
        typeof item.detailsJson === 'string'
          ? item.detailsJson
          : JSON.stringify(item.details ?? {}),
      createdAt: item.createdAt ?? nowIso,
    }
  })
  return importAuditLogRecords(records, tx)
}

export function importEntityEnvelope(
  actor: SessionActor,
  rawPayload: unknown,
  db: AppDatabase = getDb().db,
): UniversalImportResult {
  const envelope = parseItem(
    universalEntityImportSchema,
    rawPayload,
    'INVALID_IMPORT_ENVELOPE',
    'Invalid import envelope',
  )
  const nowIso = nowUtcIso()
  const isMgmt = isManagementRole(actor.role)
  const needsLecturerHash =
    isMgmt && (envelope.entity === 'lecturers' || envelope.entity === 'bundle')
  const fallbackPasswordHash = needsLecturerHash
    ? Bun.password.hashSync('ChangeMe-Luminovia2027!', { algorithm: 'argon2id' })
    : ''

  return db.transaction(
    (tx) => {
      const details: Record<string, number> = {}
      const getItems = (key: string) => extractEntityItems(envelope.items, envelope.data, key)
      switch (envelope.entity) {
        case 'wiki':
          if (!isMgmt)
            throw new DaoError(403, 'FORBIDDEN', 'Only management can import wiki articles')
          details.wiki = importWikiItemsInTx(tx, getItems('wiki'), nowIso)
          break
        case 'companies':
          if (!isMgmt) throw new DaoError(403, 'FORBIDDEN', 'Only management can import companies')
          details.companies = importCompanyItemsInTx(tx, getItems('companies'), nowIso)
          break
        case 'lecturers':
          if (!isMgmt) throw new DaoError(403, 'FORBIDDEN', 'Only management can import lecturers')
          details.lecturers = importLecturerItemsInTx(
            tx,
            actor,
            getItems('lecturers'),
            fallbackPasswordHash,
            nowIso,
          )
          break
        case 'templates':
          if (actor.role === 'lecturer')
            throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot import course templates')
          details.templates = importTemplateItemsInTx(tx, actor, getItems('templates'))
          break
        case 'courses':
          if (actor.role === 'lecturer')
            throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot import courses')
          details.courses = importCourseItemsInTx(tx, actor, getItems('courses'))
          break
        case 'invoices':
          if (actor.role === 'company')
            throw new DaoError(403, 'FORBIDDEN', 'Companies cannot import lecturer invoices')
          details.invoices = importInvoiceItemsInTx(tx, actor, getItems('invoices'), nowIso)
          break
        case 'ratings':
          if (actor.role === 'lecturer')
            throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot import ratings')
          details.ratings = importRatingItemsInTx(tx, actor, getItems('ratings'), nowIso)
          break
        case 'tickets':
          details.tickets = importTicketItemsInTx(tx, actor, getItems('tickets'), nowIso)
          break
        case 'logs':
          if (actor.role !== 'admin')
            throw new DaoError(403, 'FORBIDDEN', 'Only admins can import audit logs')
          details.logs = importLogItemsInTx(tx, getItems('auditLogs'), nowIso)
          break
        case 'bundle': {
          if (!isPlainObject(envelope.data)) {
            throw new DaoError(
              400,
              'INVALID_BUNDLE',
              'Bundle import requires a "data" object containing entity arrays',
            )
          }
          const d = envelope.data
          if (isMgmt && Array.isArray(d.companies))
            details.companies = importCompanyItemsInTx(tx, d.companies, nowIso)
          if (isMgmt && Array.isArray(d.lecturers))
            details.lecturers = importLecturerItemsInTx(
              tx,
              actor,
              d.lecturers,
              fallbackPasswordHash,
              nowIso,
            )
          if (isMgmt && Array.isArray(d.wiki))
            details.wiki = importWikiItemsInTx(tx, d.wiki, nowIso)
          if ((isMgmt || actor.role === 'company') && Array.isArray(d.templates))
            details.templates = importTemplateItemsInTx(tx, actor, d.templates)
          if ((isMgmt || actor.role === 'company') && Array.isArray(d.courses))
            details.courses = importCourseItemsInTx(tx, actor, d.courses)
          if (
            (isMgmt || actor.role === 'lecturer' || actor.isLecturer) &&
            Array.isArray(d.invoices)
          )
            details.invoices = importInvoiceItemsInTx(tx, actor, d.invoices, nowIso)
          if ((isMgmt || actor.role === 'company') && Array.isArray(d.ratings))
            details.ratings = importRatingItemsInTx(tx, actor, d.ratings, nowIso)
          if (Array.isArray(d.tickets))
            details.tickets = importTicketItemsInTx(tx, actor, d.tickets, nowIso)
          if (actor.role === 'admin' && d.logs !== undefined) {
            const logItems = Array.isArray(d.logs)
              ? d.logs
              : isPlainObject(d.logs) && Array.isArray(d.logs.auditLogs)
                ? d.logs.auditLogs
                : null
            if (logItems) details.logs = importLogItemsInTx(tx, logItems, nowIso)
          }
          break
        }
      }

      const importedCount = Object.values(details).reduce((sum, n) => sum + n, 0)
      insertAuditLogInTx(tx, {
        actor,
        action: 'import.entity_executed',
        entityType: 'import',
        entityId: envelope.entity,
        summary: `Imported ${importedCount} record(s) for entity "${envelope.entity}"`,
        details,
        nowIso,
      })
      return { entity: envelope.entity, importedCount, details }
    },
    { behavior: 'immediate' },
  )
}
