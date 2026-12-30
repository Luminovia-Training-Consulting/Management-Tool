import { randomUUID } from 'node:crypto'
import { and, eq, like, sql } from 'drizzle-orm'
import { z } from 'zod'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import {
  auditLogs,
  companies,
  companyLecturerBlocks,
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
import { payoutModeSchema } from '../../shared/schemas/common'
import { courseTemplateSchema } from '../../shared/schemas/courses'
import { invoiceStatusSchema } from '../../shared/schemas/finance'
import {
  IMPORT_EXPORT_SCHEMA_VERSION,
  importCourseItemSchema,
  universalEntityImportSchema,
} from '../../shared/schemas/import-export'
import type {
  ExecuteImportRequest,
  ExportEntity,
  ImportTargetMode,
} from '../../shared/schemas/import-export'
import {
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  wikiArticleSchema,
} from '../../shared/schemas/support'
import { nowUtcIso } from '../../shared/utils/dates'
import { createZipArchive } from '../../shared/utils/zip'
import { DaoError, insertAuditLogInTx, listAuditLogs } from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'
import {
  computeCourseSchedule,
  createCourseInTx,
  hasLecturerOverlapInTx,
  listCourses,
} from './courses.dao'
import type { CourseDto } from './courses.dao'
import { getFinanceSummary, listInvoices, listRatings } from './finance.dao'
import { listTickets, listWikiArticles } from './support.dao'
import { createTemplateInTx, listTemplates } from './templates.dao'
import type { CourseTemplateDto } from './templates.dao'
import { listCompanies, listJobs, listLecturers } from './users.dao'

export interface ExportEnvelope<T = unknown> {
  schemaVersion: typeof IMPORT_EXPORT_SCHEMA_VERSION
  entity: ExportEntity
  exportedAt: string
  items?: T[]
  data?: T
}

export interface ExecuteImportResult {
  importedCount: number
  courses: CourseDto[]
  templates: CourseTemplateDto[]
}

export interface UniversalImportResult {
  entity: string
  importedCount: number
  details: Record<string, number>
}

export function exportEntityData(
  actor: SessionActor,
  entity: ExportEntity,
  db: AppDatabase = getDb().db,
): ExportEnvelope {
  const exportedAt = nowUtcIso()

  let envelope: ExportEnvelope

  switch (entity) {
    case 'courses': {
      envelope = {
        schemaVersion: IMPORT_EXPORT_SCHEMA_VERSION,
        entity,
        exportedAt,
        items: listCourses(actor, undefined, db),
      }
      break
    }
    case 'templates': {
      if (actor.role === 'lecturer') {
        throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot export course templates')
      }
      envelope = {
        schemaVersion: IMPORT_EXPORT_SCHEMA_VERSION,
        entity,
        exportedAt,
        items: listTemplates(actor, db),
      }
      break
    }
    case 'companies': {
      if (actor.role === 'lecturer') {
        throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot export companies')
      }
      envelope = {
        schemaVersion: IMPORT_EXPORT_SCHEMA_VERSION,
        entity,
        exportedAt,
        items: listCompanies(actor, db),
      }
      break
    }
    case 'lecturers': {
      if (actor.role === 'lecturer') {
        throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot export lecturers directory')
      }
      envelope = {
        schemaVersion: IMPORT_EXPORT_SCHEMA_VERSION,
        entity,
        exportedAt,
        items: listLecturers(actor, db),
      }
      break
    }
    case 'finance': {
      envelope = {
        schemaVersion: IMPORT_EXPORT_SCHEMA_VERSION,
        entity,
        exportedAt,
        data: getFinanceSummary(actor, undefined, db),
      }
      break
    }
    case 'invoices': {
      if (actor.role === 'company') {
        throw new DaoError(403, 'FORBIDDEN', 'Companies cannot export lecturer invoices')
      }
      envelope = {
        schemaVersion: IMPORT_EXPORT_SCHEMA_VERSION,
        entity,
        exportedAt,
        items: listInvoices(actor, db),
      }
      break
    }
    case 'logs': {
      if (actor.role !== 'admin') {
        throw new DaoError(403, 'FORBIDDEN', 'Only admins can export system logs')
      }
      envelope = {
        schemaVersion: IMPORT_EXPORT_SCHEMA_VERSION,
        entity,
        exportedAt,
        data: {
          auditLogs: listAuditLogs(actor, 500, db),
          jobs: listJobs(500, db),
        },
      }
      break
    }
    case 'ratings': {
      envelope = {
        schemaVersion: IMPORT_EXPORT_SCHEMA_VERSION,
        entity,
        exportedAt,
        items: listRatings(actor, undefined, db),
      }
      break
    }
    case 'tickets': {
      envelope = {
        schemaVersion: IMPORT_EXPORT_SCHEMA_VERSION,
        entity,
        exportedAt,
        items: listTickets(actor, db),
      }
      break
    }
    case 'wiki': {
      envelope = {
        schemaVersion: IMPORT_EXPORT_SCHEMA_VERSION,
        entity,
        exportedAt,
        items: listWikiArticles(undefined, db),
      }
      break
    }
    case 'bundle': {
      const data: Record<string, unknown> = {
        courses: listCourses(actor, undefined, db),
        finance: getFinanceSummary(actor, undefined, db),
        ratings: listRatings(actor, undefined, db),
        tickets: listTickets(actor, db),
        wiki: listWikiArticles(undefined, db),
      }
      if (actor.role === 'admin' || actor.role === 'company') {
        data.companies = listCompanies(actor, db)
        data.templates = listTemplates(actor, db)
      }
      if (actor.role === 'admin' || actor.role === 'lecturer') {
        data.invoices = listInvoices(actor, db)
      }
      if (actor.role === 'admin') {
        data.lecturers = listLecturers(actor, db)
        data.logs = {
          auditLogs: listAuditLogs(actor, 500, db),
          jobs: listJobs(500, db),
        }
      }
      envelope = {
        schemaVersion: IMPORT_EXPORT_SCHEMA_VERSION,
        entity,
        exportedAt,
        data,
      }
      break
    }
  }

  db.transaction(
    (tx) => {
      insertAuditLogInTx(tx, {
        actor,
        action: 'export.downloaded',
        entityType: 'export',
        entityId: entity,
        summary: `Exported ${entity} JSON (${actor.role})`,
        nowIso: exportedAt,
      })
    },
    { behavior: 'immediate' },
  )

  return envelope
}

export function exportCoursesAsZip(actor: SessionActor, db: AppDatabase = getDb().db): Uint8Array {
  const courseList = listCourses(actor, undefined, db)
  const exportedAt = nowUtcIso()

  const entries = [
    {
      name: 'manifest.json',
      data: JSON.stringify(
        {
          schemaVersion: IMPORT_EXPORT_SCHEMA_VERSION,
          entity: 'courses',
          role: actor.role,
          count: courseList.length,
          exportedAt,
        },
        null,
        2,
      ),
    },
    ...courseList.map((course, idx) => {
      const safeCode = course.courseCode.replace(/[^A-Za-z0-9_-]/g, '_') || `course_${idx + 1}`
      return {
        name: `courses/${safeCode}.json`,
        data: JSON.stringify(
          {
            schemaVersion: IMPORT_EXPORT_SCHEMA_VERSION,
            entity: 'course',
            exportedAt,
            ...course,
          },
          null,
          2,
        ),
      }
    }),
  ]

  db.transaction(
    (tx) => {
      insertAuditLogInTx(tx, {
        actor,
        action: 'export.courses_zip',
        entityType: 'export',
        entityId: 'courses_zip',
        summary: `Exported ${courseList.length} courses as ZIP archive`,
        nowIso: exportedAt,
      })
    },
    { behavior: 'immediate' },
  )

  return createZipArchive(entries)
}

export function executeCourseImport(
  actor: SessionActor,
  request: ExecuteImportRequest,
  db: AppDatabase = getDb().db,
): ExecuteImportResult {
  if (actor.role === 'lecturer') {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot import courses or templates')
  }

  const selectedItems = request.items.filter((item) => item.selected)
  if (selectedItems.length === 0) {
    throw new DaoError(400, 'NO_ITEMS_SELECTED', 'Select at least one item to import')
  }

  return db.transaction(
    (tx) => {
      const createdCourses: CourseDto[] = []
      const createdTemplates: CourseTemplateDto[] = []

      for (const item of selectedItems) {
        // Precedence: per-item override > global override > item field
        const targetMode: ImportTargetMode =
          item.overrideTargetMode ?? request.globalTargetMode ?? item.targetMode ?? 'draft'

        let companyId: string | null = null
        if (actor.role === 'company') {
          companyId = actor.companyId
        } else {
          companyId = item.overrideCompanyId ?? request.globalCompanyId ?? item.companyId ?? null
          if (!companyId && item.companyCode) {
            const byCode = tx
              .select({ id: companies.id })
              .from(companies)
              .where(eq(sql`upper(${companies.code})`, item.companyCode.trim().toUpperCase()))
              .get()
            companyId = byCode?.id ?? null
          }
        }

        if (!companyId) {
          throw new DaoError(
            400,
            'COMPANY_REQUIRED',
            `Missing company mapping for imported item "${item.title}"`,
          )
        }

        let lecturerId: string | null =
          item.overrideLecturerId !== undefined
            ? item.overrideLecturerId
            : request.globalLecturerId !== undefined
              ? request.globalLecturerId
              : (item.lecturerId ?? null)

        if (!lecturerId && item.lecturerEmail) {
          const lec = tx
            .select({ id: users.id })
            .from(users)
            .where(
              and(
                eq(sql`lower(${users.email})`, item.lecturerEmail.trim().toLowerCase()),
                eq(users.role, 'lecturer'),
              ),
            )
            .get()
          lecturerId = lec?.id ?? null
        }

        if (targetMode === 'template') {
          const tpl = createTemplateInTx(tx, actor, {
            companyId,
            title: item.title,
            description: item.description,
            requiresExam: item.requiresExam,
            requiresCertification: item.requiresCertification,
            accessType: item.accessType,
            credentialsProvided: item.credentialsProvided,
            meetingLink: item.meetingLink ?? null,
            companyPriceCents: item.companyPriceCents,
            lecturerPayoutOverrideMode: actor.role === 'admin' ? item.lecturerPayoutMode : 'auto',
            lecturerPayoutOverrideValue:
              actor.role === 'admin' ? (item.lecturerPayoutValue ?? null) : null,
            defaultSessions: item.sessions,
            internalNotes: actor.role === 'admin' ? item.internalNotes : '',
          })
          createdTemplates.push(tpl)
        } else {
          if (targetMode === 'assigned' && !lecturerId) {
            throw new DaoError(
              400,
              'LECTURER_REQUIRED',
              `An assigned import requires a lecturer for "${item.title}"`,
            )
          }
          const course = createCourseInTx(tx, actor, {
            courseCode: item.courseCode,
            companyId,
            lecturerId: targetMode === 'published' ? null : lecturerId,
            templateId: null,
            title: item.title,
            description: item.description,
            status: targetMode,
            requiresExam: item.requiresExam,
            requiresCertification: item.requiresCertification,
            accessType: item.accessType,
            credentialsProvided: item.credentialsProvided,
            meetingLink: item.meetingLink ?? null,
            companyPriceCents: item.companyPriceCents,
            lecturerPayoutMode: actor.role === 'admin' ? item.lecturerPayoutMode : 'auto',
            lecturerPayoutValue: actor.role === 'admin' ? (item.lecturerPayoutValue ?? null) : null,
            internalNotes: actor.role === 'admin' ? item.internalNotes : '',
            sessions: item.sessions,
            saveAsTemplate: false,
          })
          createdCourses.push(course)
        }
      }

      insertAuditLogInTx(tx, {
        actor,
        action: 'import.executed',
        entityType: 'import',
        entityId: nowUtcIso(),
        summary: `Imported ${createdCourses.length} course(s) and ${createdTemplates.length} template(s)`,
        details: {
          coursesCount: createdCourses.length,
          templatesCount: createdTemplates.length,
          globalTargetMode: request.globalTargetMode,
        },
      })

      return {
        importedCount: createdCourses.length + createdTemplates.length,
        courses: createdCourses,
        templates: createdTemplates,
      }
    },
    { behavior: 'immediate' },
  )
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function formatZodIssue(error: z.ZodError): string {
  const first = error.issues[0]
  if (!first) return 'Invalid payload'
  const path = first.path.join('.')
  return path ? `${path}: ${first.message}` : first.message
}

function extractEntityItems(
  items: unknown[] | undefined,
  data: unknown,
  nestedKey: string,
): unknown[] {
  if (Array.isArray(items)) return items
  if (Array.isArray(data)) return data
  if (isPlainObject(data) && Array.isArray(data[nestedKey])) {
    return data[nestedKey]
  }
  throw new DaoError(
    400,
    'INVALID_IMPORT_PAYLOAD',
    `Expected an array in "items" or "data.${nestedKey}" for import`,
  )
}

function extractLogItems(items: unknown[] | undefined, data: unknown): unknown[] {
  if (Array.isArray(items)) return items
  if (Array.isArray(data)) return data
  if (isPlainObject(data) && Array.isArray(data.auditLogs)) {
    return data.auditLogs
  }
  throw new DaoError(
    400,
    'INVALID_IMPORT_PAYLOAD',
    'Expected an array in "items" or "data.auditLogs" for log import',
  )
}

function generateImportTicketCodeInTx(tx: DbOrTx, year = 2027): string {
  const prefix = `SUP-${year}-`
  const codes = tx
    .select({ ticketCode: supportTickets.ticketCode })
    .from(supportTickets)
    .where(like(supportTickets.ticketCode, `${prefix}%`))
    .all()
    .map((r) => r.ticketCode)

  let maxNum = 0
  const taken = new Set(codes)
  for (const code of codes) {
    const n = Number.parseInt(code.slice(prefix.length), 10)
    if (Number.isFinite(n) && n > maxNum) maxNum = n
  }
  let next = maxNum + 1
  let candidate = `${prefix}${String(next).padStart(4, '0')}`
  while (taken.has(candidate)) {
    next += 1
    candidate = `${prefix}${String(next).padStart(4, '0')}`
  }
  return candidate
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

function resolveAdminCompanyIdInTx(
  tx: DbOrTx,
  companyId?: string | null,
  companyCode?: string | null,
): string {
  if (companyId) {
    const found = tx
      .select({ id: companies.id })
      .from(companies)
      .where(eq(companies.id, companyId))
      .get()
    if (found) return found.id
  }
  if (companyCode) {
    const byCode = tx
      .select({ id: companies.id })
      .from(companies)
      .where(eq(sql`upper(${companies.code})`, companyCode.trim().toUpperCase()))
      .get()
    if (byCode) return byCode.id
  }
  const fallback = tx.select({ id: companies.id }).from(companies).limit(1).get()
  if (!fallback) {
    throw new DaoError(400, 'COMPANY_REQUIRED', 'No company exists in the database for import')
  }
  return fallback.id
}

function importWikiItemsInTx(tx: DbOrTx, rawItems: unknown[], nowIso: string): number {
  let count = 0
  for (let i = 0; i < rawItems.length; i += 1) {
    const raw = rawItems[i]
    const parsed = wikiArticleSchema.safeParse(raw)
    if (!parsed.success) {
      throw new DaoError(
        400,
        'INVALID_WIKI_ITEM',
        `Wiki item #${i + 1}: ${formatZodIssue(parsed.error)}`,
      )
    }
    const input = parsed.data
    const slug = input.slug.trim().toLowerCase()
    const existing = tx.select().from(wikiArticles).where(eq(wikiArticles.slug, slug)).get()

    if (existing) {
      tx.update(wikiArticles)
        .set({
          category: input.category,
          tone: input.tone,
          titleDe: input.titleDe.trim(),
          titleEn: input.titleEn.trim(),
          summaryDe: input.summaryDe.trim(),
          summaryEn: input.summaryEn.trim(),
          bodyDe: input.bodyDe.trim(),
          bodyEn: input.bodyEn.trim(),
          sortOrder: input.sortOrder,
          updatedAt: nowIso,
        })
        .where(eq(wikiArticles.id, existing.id))
        .run()
    } else {
      const candidateId =
        isPlainObject(raw) && typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : null
      const idTaken = candidateId
        ? Boolean(
            tx
              .select({ id: wikiArticles.id })
              .from(wikiArticles)
              .where(eq(wikiArticles.id, candidateId))
              .get(),
          )
        : false
      tx.insert(wikiArticles)
        .values({
          id: candidateId && !idTaken ? candidateId : randomUUID(),
          slug,
          category: input.category,
          tone: input.tone,
          titleDe: input.titleDe.trim(),
          titleEn: input.titleEn.trim(),
          summaryDe: input.summaryDe.trim(),
          summaryEn: input.summaryEn.trim(),
          bodyDe: input.bodyDe.trim(),
          bodyEn: input.bodyEn.trim(),
          sortOrder: input.sortOrder,
          updatedAt: nowIso,
        })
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
    const parsed = createCompanySchema.safeParse(raw)
    if (!parsed.success) {
      throw new DaoError(
        400,
        'INVALID_COMPANY_ITEM',
        `Company item #${i + 1}: ${formatZodIssue(parsed.error)}`,
      )
    }
    const input = parsed.data
    const normalizedCode = input.code.trim().toUpperCase()
    const existing = tx
      .select()
      .from(companies)
      .where(eq(sql`upper(${companies.code})`, normalizedCode))
      .get()

    if (existing) {
      tx.update(companies)
        .set({
          name: input.name.trim(),
          labelTone: input.labelTone,
          contactPerson: input.contactPerson.trim(),
          contactEmail: input.contactEmail.trim().toLowerCase(),
          phone: input.phone.trim(),
          website: input.website?.trim() || null,
          address: input.address?.trim() || null,
          defaultHasCredentials: input.defaultHasCredentials,
          updatedAt: nowIso,
        })
        .where(eq(companies.id, existing.id))
        .run()
    } else {
      const candidateId =
        isPlainObject(raw) && typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : null
      const idTaken = candidateId
        ? Boolean(
            tx
              .select({ id: companies.id })
              .from(companies)
              .where(eq(companies.id, candidateId))
              .get(),
          )
        : false
      tx.insert(companies)
        .values({
          id: candidateId && !idTaken ? candidateId : randomUUID(),
          code: normalizedCode,
          name: input.name.trim(),
          labelTone: input.labelTone,
          contactPerson: input.contactPerson.trim(),
          contactEmail: input.contactEmail.trim().toLowerCase(),
          phone: input.phone.trim(),
          website: input.website?.trim() || null,
          address: input.address?.trim() || null,
          defaultHasCredentials: input.defaultHasCredentials,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run()
    }
    count += 1
  }
  return count
}

const importLecturerItemSchema = z.object({
  id: z.string().trim().min(1).max(120).optional(),
  email: z.string().trim().email().max(200),
  name: z.string().trim().min(2).max(160),
  isActive: z.boolean().default(true),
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

function importLecturerItemsInTx(
  tx: DbOrTx,
  rawItems: unknown[],
  fallbackPasswordHash: string,
  nowIso: string,
): number {
  let count = 0
  for (let i = 0; i < rawItems.length; i += 1) {
    const raw = rawItems[i]
    const parsed = importLecturerItemSchema.safeParse(raw)
    if (!parsed.success) {
      throw new DaoError(
        400,
        'INVALID_LECTURER_ITEM',
        `Lecturer item #${i + 1}: ${formatZodIssue(parsed.error)}`,
      )
    }
    const input = parsed.data
    const normalizedEmail = input.email.trim().toLowerCase()
    const normalizedPayoutValue =
      input.payoutMode === 'percent' ? Math.min(10000, input.payoutValue) : input.payoutValue

    const existing = tx
      .select()
      .from(users)
      .where(eq(sql`lower(${users.email})`, normalizedEmail))
      .get()

    let lecturerId: string
    if (existing) {
      if (existing.role !== 'lecturer') {
        throw new DaoError(
          409,
          'EMAIL_ROLE_CONFLICT',
          `Lecturer item #${i + 1}: Email ${normalizedEmail} belongs to a non-lecturer account`,
        )
      }
      lecturerId = existing.id
      tx.update(users)
        .set({
          name: input.name.trim(),
          isActive: input.isActive,
          updatedAt: nowIso,
        })
        .where(eq(users.id, existing.id))
        .run()
    } else {
      const candidateId = input.id?.trim() || null
      const idTaken = candidateId
        ? Boolean(tx.select({ id: users.id }).from(users).where(eq(users.id, candidateId)).get())
        : false
      lecturerId = candidateId && !idTaken ? candidateId : randomUUID()
      tx.insert(users)
        .values({
          id: lecturerId,
          email: normalizedEmail,
          name: input.name.trim(),
          role: 'lecturer',
          companyId: null,
          passwordHash: fallbackPasswordHash,
          isActive: input.isActive,
          sessionVersion: 1,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run()
    }

    const existingProfile = tx
      .select({ userId: lecturerProfiles.userId })
      .from(lecturerProfiles)
      .where(eq(lecturerProfiles.userId, lecturerId))
      .get()
    if (existingProfile) {
      tx.update(lecturerProfiles)
        .set({
          headline: input.headline,
          bio: input.bio,
          qualificationsText: input.qualificationsText,
          skillsJson: JSON.stringify(input.skills),
          phone: input.phone,
          city: input.city,
          website: input.website,
          payoutMode: input.payoutMode,
          payoutValue: normalizedPayoutValue,
          updatedAt: nowIso,
        })
        .where(eq(lecturerProfiles.userId, lecturerId))
        .run()
    } else {
      tx.insert(lecturerProfiles)
        .values({
          userId: lecturerId,
          headline: input.headline,
          bio: input.bio,
          qualificationsText: input.qualificationsText,
          skillsJson: JSON.stringify(input.skills),
          phone: input.phone,
          city: input.city,
          website: input.website,
          payoutMode: input.payoutMode,
          payoutValue: normalizedPayoutValue,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run()
    }
    count += 1
  }
  return count
}

function importTemplateItemsInTx(tx: DbOrTx, actor: SessionActor, rawItems: unknown[]): number {
  let count = 0
  for (let i = 0; i < rawItems.length; i += 1) {
    const raw = rawItems[i]
    const parsed = courseTemplateSchema.safeParse(raw)
    if (!parsed.success) {
      throw new DaoError(
        400,
        'INVALID_TEMPLATE_ITEM',
        `Template item #${i + 1}: ${formatZodIssue(parsed.error)}`,
      )
    }
    const input = parsed.data
    const companyCode =
      isPlainObject(raw) && typeof raw.companyCode === 'string' ? raw.companyCode : null
    const companyId =
      actor.role === 'company'
        ? actor.companyId
        : resolveAdminCompanyIdInTx(tx, input.companyId, companyCode)

    if (!companyId) {
      throw new DaoError(400, 'COMPANY_REQUIRED', `Template item #${i + 1} requires a company`)
    }

    createTemplateInTx(tx, actor, {
      ...input,
      companyId,
      lecturerPayoutOverrideMode:
        actor.role === 'admin' ? input.lecturerPayoutOverrideMode : 'auto',
      lecturerPayoutOverrideValue:
        actor.role === 'admin' ? (input.lecturerPayoutOverrideValue ?? null) : null,
      internalNotes: actor.role === 'admin' ? input.internalNotes : '',
    })
    count += 1
  }
  return count
}

function resolveLecturerIdInTx(
  tx: DbOrTx,
  lecturerId?: string | null,
  lecturerEmail?: string | null,
  activeOnly = false,
): string | null {
  if (lecturerId) {
    const found = tx
      .select({ id: users.id, isActive: users.isActive })
      .from(users)
      .where(and(eq(users.id, lecturerId), eq(users.role, 'lecturer')))
      .get()
    if (found && (!activeOnly || found.isActive)) {
      return found.id
    }
  }
  if (lecturerEmail && lecturerEmail.trim()) {
    const byEmail = tx
      .select({ id: users.id, isActive: users.isActive })
      .from(users)
      .where(
        and(
          eq(sql`lower(${users.email})`, lecturerEmail.trim().toLowerCase()),
          eq(users.role, 'lecturer'),
        ),
      )
      .get()
    if (byEmail && (!activeOnly || byEmail.isActive)) {
      return byEmail.id
    }
  }
  return null
}

function importCourseItemsInTx(tx: DbOrTx, actor: SessionActor, rawItems: unknown[]): number {
  let count = 0
  for (let i = 0; i < rawItems.length; i += 1) {
    const raw = rawItems[i]
    const parsed = importCourseItemSchema.safeParse(raw)
    if (!parsed.success) {
      throw new DaoError(
        400,
        'INVALID_COURSE_ITEM',
        `Course item #${i + 1}: ${formatZodIssue(parsed.error)}`,
      )
    }
    const item = parsed.data

    const companyId =
      actor.role === 'company'
        ? actor.companyId
        : resolveAdminCompanyIdInTx(tx, item.companyId, item.companyCode)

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

    if (lecturerId) {
      const blocked = tx
        .select({ id: companyLecturerBlocks.id })
        .from(companyLecturerBlocks)
        .where(
          and(
            eq(companyLecturerBlocks.companyId, companyId),
            eq(companyLecturerBlocks.lecturerId, lecturerId),
          ),
        )
        .get()
      if (blocked) {
        lecturerId = null
      }
    }

    if (status === 'published') {
      lecturerId = null
    } else if (status === 'assigned') {
      if (!lecturerId) {
        status = 'draft'
      } else {
        const schedule = computeCourseSchedule(item.sessions)
        const conflict = hasLecturerOverlapInTx(tx, lecturerId, schedule.sortedSessions)
        if (conflict.overlap) {
          status = 'draft'
          lecturerId = null
        }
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
      status,
      requiresExam: item.requiresExam,
      requiresCertification: item.requiresCertification,
      accessType: item.accessType,
      credentialsProvided: item.credentialsProvided,
      meetingLink: item.meetingLink ?? null,
      companyPriceCents: item.companyPriceCents,
      lecturerPayoutMode: actor.role === 'admin' ? item.lecturerPayoutMode : 'auto',
      lecturerPayoutValue: actor.role === 'admin' ? (item.lecturerPayoutValue ?? null) : null,
      internalNotes: actor.role === 'admin' ? item.internalNotes : '',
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
  let count = 0
  for (let i = 0; i < rawItems.length; i += 1) {
    const parsed = importInvoiceItemSchema.safeParse(rawItems[i])
    if (!parsed.success) {
      throw new DaoError(
        400,
        'INVALID_INVOICE_ITEM',
        `Invoice item #${i + 1}: ${formatZodIssue(parsed.error)}`,
      )
    }
    const item = parsed.data

    if (item.id) {
      const exists = tx
        .select({ id: invoices.id })
        .from(invoices)
        .where(eq(invoices.id, item.id))
        .get()
      if (exists) continue
    }

    const lecturerId =
      actor.role === 'lecturer'
        ? actor.id
        : resolveLecturerIdInTx(tx, item.lecturerId, item.lecturerEmail, false)
    if (!lecturerId) {
      throw new DaoError(
        400,
        'LECTURER_NOT_FOUND',
        `Invoice item #${i + 1} (${item.invoiceNumber}): matching lecturer not found`,
      )
    }

    const validCourseId = item.courseId
      ? (tx.select({ id: courses.id }).from(courses).where(eq(courses.id, item.courseId)).get()
          ?.id ?? null)
      : null
    const validFileId = item.fileId
      ? (tx.select({ id: files.id }).from(files).where(eq(files.id, item.fileId)).get()?.id ?? null)
      : null
    const validPaidByUserId =
      actor.role === 'admin' && item.paidByUserId
        ? (tx.select({ id: users.id }).from(users).where(eq(users.id, item.paidByUserId)).get()
            ?.id ?? null)
        : null

    const status = actor.role === 'admin' ? item.status : 'open'
    const paidAt = actor.role === 'admin' && status === 'paid' ? (item.paidAt ?? nowIso) : null

    tx.insert(invoices)
      .values({
        id: item.id ?? randomUUID(),
        invoiceNumber: item.invoiceNumber.trim(),
        lecturerId,
        courseId: validCourseId,
        fileId: validFileId,
        amountCents: item.amountCents,
        status,
        notes: item.notes.trim(),
        paidAt,
        paidByUserId: validPaidByUserId,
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
    const parsed = importRatingItemSchema.safeParse(rawItems[i])
    if (!parsed.success) {
      throw new DaoError(
        400,
        'INVALID_RATING_ITEM',
        `Rating item #${i + 1}: ${formatZodIssue(parsed.error)}`,
      )
    }
    const item = parsed.data

    if (item.id) {
      const exists = tx
        .select({ id: ratings.id })
        .from(ratings)
        .where(eq(ratings.id, item.id))
        .get()
      if (exists) continue
    }

    const lecturerId = resolveLecturerIdInTx(tx, item.lecturerId, item.lecturerEmail, false)
    if (!lecturerId) {
      throw new DaoError(
        400,
        'LECTURER_NOT_FOUND',
        `Rating item #${i + 1}: matching lecturer not found`,
      )
    }

    const companyId =
      actor.role === 'company'
        ? actor.companyId
        : item.companyId
          ? (tx
              .select({ id: companies.id })
              .from(companies)
              .where(eq(companies.id, item.companyId))
              .get()?.id ?? null)
          : null

    const courseId = item.courseId
      ? (tx.select({ id: courses.id }).from(courses).where(eq(courses.id, item.courseId)).get()
          ?.id ?? null)
      : null

    const authorUserId =
      actor.role === 'company'
        ? actor.id
        : item.authorUserId
          ? (tx.select({ id: users.id }).from(users).where(eq(users.id, item.authorUserId)).get()
              ?.id ?? actor.id)
          : actor.id

    const authorName = actor.role === 'company' ? actor.name : item.authorName?.trim() || actor.name

    tx.insert(ratings)
      .values({
        id: item.id ?? randomUUID(),
        lecturerId,
        companyId,
        courseId,
        authorUserId,
        authorName,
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
  let count = 0
  for (let i = 0; i < rawItems.length; i += 1) {
    const parsed = importTicketItemSchema.safeParse(rawItems[i])
    if (!parsed.success) {
      throw new DaoError(
        400,
        'INVALID_TICKET_ITEM',
        `Ticket item #${i + 1}: ${formatZodIssue(parsed.error)}`,
      )
    }
    const item = parsed.data

    if (item.id) {
      const exists = tx
        .select({ id: supportTickets.id })
        .from(supportTickets)
        .where(eq(supportTickets.id, item.id))
        .get()
      if (exists) continue
    }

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
    const ticketCode = rawCode && !codeExists ? rawCode : generateImportTicketCodeInTx(tx)

    const authorUserId =
      actor.role === 'admin' && item.authorUserId
        ? (tx.select({ id: users.id }).from(users).where(eq(users.id, item.authorUserId)).get()
            ?.id ?? actor.id)
        : actor.id

    const status =
      actor.role === 'admin'
        ? item.status
        : item.status === 'resolved' || item.status === 'closed'
          ? item.status
          : 'open'

    const ticketId = item.id ?? randomUUID()
    tx.insert(supportTickets)
      .values({
        id: ticketId,
        ticketCode,
        authorUserId,
        subject: item.subject.trim(),
        category: item.category,
        priority: item.priority,
        status,
        createdAt: item.createdAt ?? nowIso,
        updatedAt: item.updatedAt ?? nowIso,
      })
      .run()

    if (item.messages) {
      for (const msg of item.messages) {
        if (msg.id) {
          const msgExists = tx
            .select({ id: supportMessages.id })
            .from(supportMessages)
            .where(eq(supportMessages.id, msg.id))
            .get()
          if (msgExists) continue
        }

        const msgAuthorUserId =
          actor.role === 'admin'
            ? msg.authorUserId
              ? (tx.select({ id: users.id }).from(users).where(eq(users.id, msg.authorUserId)).get()
                  ?.id ?? null)
              : null
            : actor.id

        const msgAuthorName =
          actor.role === 'admin' ? msg.authorName?.trim() || actor.name : actor.name
        const msgAuthorRole =
          actor.role === 'admin' ? msg.authorRole?.trim() || actor.role : actor.role

        tx.insert(supportMessages)
          .values({
            id: msg.id ?? randomUUID(),
            ticketId,
            authorUserId: msgAuthorUserId,
            authorName: msgAuthorName,
            authorRole: msgAuthorRole,
            body: msg.body.trim(),
            createdAt: msg.createdAt ?? nowIso,
          })
          .run()
      }
    }

    count += 1
  }
  return count
}

function importLogItemsInTx(tx: DbOrTx, rawItems: unknown[], nowIso: string): number {
  let count = 0
  for (let i = 0; i < rawItems.length; i += 1) {
    const parsed = importLogItemSchema.safeParse(rawItems[i])
    if (!parsed.success) {
      throw new DaoError(
        400,
        'INVALID_LOG_ITEM',
        `Log item #${i + 1}: ${formatZodIssue(parsed.error)}`,
      )
    }
    const item = parsed.data

    if (item.id) {
      const exists = tx
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(eq(auditLogs.id, item.id))
        .get()
      if (exists) continue
    }

    tx.insert(auditLogs)
      .values({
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
      })
      .run()
    count += 1
  }
  return count
}

export function importEntityEnvelope(
  actor: SessionActor,
  rawPayload: unknown,
  db: AppDatabase = getDb().db,
): UniversalImportResult {
  const parsed = universalEntityImportSchema.safeParse(rawPayload)
  if (!parsed.success) {
    throw new DaoError(
      400,
      'INVALID_IMPORT_ENVELOPE',
      `Invalid import envelope: ${formatZodIssue(parsed.error)}`,
    )
  }

  const envelope = parsed.data
  const nowIso = nowUtcIso()
  const needsLecturerHash =
    actor.role === 'admin' && (envelope.entity === 'lecturers' || envelope.entity === 'bundle')
  const fallbackPasswordHash = needsLecturerHash
    ? Bun.password.hashSync('ChangeMe-Luminovia2027!', { algorithm: 'argon2id' })
    : ''

  return db.transaction(
    (tx) => {
      const details: Record<string, number> = {}

      switch (envelope.entity) {
        case 'wiki': {
          if (actor.role !== 'admin') {
            throw new DaoError(403, 'FORBIDDEN', 'Only admins can import wiki articles')
          }
          const items = extractEntityItems(envelope.items, envelope.data, 'wiki')
          details.wiki = importWikiItemsInTx(tx, items, nowIso)
          break
        }
        case 'companies': {
          if (actor.role !== 'admin') {
            throw new DaoError(403, 'FORBIDDEN', 'Only admins can import companies')
          }
          const items = extractEntityItems(envelope.items, envelope.data, 'companies')
          details.companies = importCompanyItemsInTx(tx, items, nowIso)
          break
        }
        case 'lecturers': {
          if (actor.role !== 'admin') {
            throw new DaoError(403, 'FORBIDDEN', 'Only admins can import lecturers')
          }
          const items = extractEntityItems(envelope.items, envelope.data, 'lecturers')
          details.lecturers = importLecturerItemsInTx(tx, items, fallbackPasswordHash, nowIso)
          break
        }
        case 'templates': {
          if (actor.role === 'lecturer') {
            throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot import course templates')
          }
          const items = extractEntityItems(envelope.items, envelope.data, 'templates')
          details.templates = importTemplateItemsInTx(tx, actor, items)
          break
        }
        case 'courses': {
          if (actor.role === 'lecturer') {
            throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot import courses')
          }
          const items = extractEntityItems(envelope.items, envelope.data, 'courses')
          details.courses = importCourseItemsInTx(tx, actor, items)
          break
        }
        case 'invoices': {
          if (actor.role === 'company') {
            throw new DaoError(403, 'FORBIDDEN', 'Companies cannot import lecturer invoices')
          }
          const items = extractEntityItems(envelope.items, envelope.data, 'invoices')
          details.invoices = importInvoiceItemsInTx(tx, actor, items, nowIso)
          break
        }
        case 'ratings': {
          if (actor.role === 'lecturer') {
            throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot import ratings')
          }
          const items = extractEntityItems(envelope.items, envelope.data, 'ratings')
          details.ratings = importRatingItemsInTx(tx, actor, items, nowIso)
          break
        }
        case 'tickets': {
          const items = extractEntityItems(envelope.items, envelope.data, 'tickets')
          details.tickets = importTicketItemsInTx(tx, actor, items, nowIso)
          break
        }
        case 'logs': {
          if (actor.role !== 'admin') {
            throw new DaoError(403, 'FORBIDDEN', 'Only admins can import audit logs')
          }
          const items = extractLogItems(envelope.items, envelope.data)
          details.logs = importLogItemsInTx(tx, items, nowIso)
          break
        }
        case 'bundle': {
          if (!isPlainObject(envelope.data)) {
            throw new DaoError(
              400,
              'INVALID_BUNDLE',
              'Bundle import requires a "data" object containing entity arrays',
            )
          }
          const data = envelope.data
          if (actor.role === 'admin' && Array.isArray(data.companies)) {
            details.companies = importCompanyItemsInTx(tx, data.companies, nowIso)
          }
          if (actor.role === 'admin' && Array.isArray(data.lecturers)) {
            details.lecturers = importLecturerItemsInTx(
              tx,
              data.lecturers,
              fallbackPasswordHash,
              nowIso,
            )
          }
          if (actor.role === 'admin' && Array.isArray(data.wiki)) {
            details.wiki = importWikiItemsInTx(tx, data.wiki, nowIso)
          }
          if (
            (actor.role === 'admin' || actor.role === 'company') &&
            Array.isArray(data.templates)
          ) {
            details.templates = importTemplateItemsInTx(tx, actor, data.templates)
          }
          if ((actor.role === 'admin' || actor.role === 'company') && Array.isArray(data.courses)) {
            details.courses = importCourseItemsInTx(tx, actor, data.courses)
          }
          if (
            (actor.role === 'admin' || actor.role === 'lecturer') &&
            Array.isArray(data.invoices)
          ) {
            details.invoices = importInvoiceItemsInTx(tx, actor, data.invoices, nowIso)
          }
          if ((actor.role === 'admin' || actor.role === 'company') && Array.isArray(data.ratings)) {
            details.ratings = importRatingItemsInTx(tx, actor, data.ratings, nowIso)
          }
          if (Array.isArray(data.tickets)) {
            details.tickets = importTicketItemsInTx(tx, actor, data.tickets, nowIso)
          }
          if (actor.role === 'admin' && data.logs !== undefined) {
            const logItems = Array.isArray(data.logs)
              ? data.logs
              : isPlainObject(data.logs) && Array.isArray(data.logs.auditLogs)
                ? data.logs.auditLogs
                : null
            if (logItems) {
              details.logs = importLogItemsInTx(tx, logItems, nowIso)
            }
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

      return {
        entity: envelope.entity,
        importedCount,
        details,
      }
    },
    { behavior: 'immediate' },
  )
}
