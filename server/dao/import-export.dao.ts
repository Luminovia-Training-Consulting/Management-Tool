import { randomUUID } from 'node:crypto'
import { and, eq, or } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, users } from '../db/schema'
import { isManagementRole, resolveAutoTone } from '../../shared/schemas/common'
import { IMPORT_EXPORT_SCHEMA_VERSION } from '../../shared/schemas/import-export'
import type {
  ExecuteImportRequest,
  ExecuteImportRequestInput,
  ExportEntity,
  ImportTargetMode,
} from '../../shared/schemas/import-export'
import { nowUtcIso } from '../../shared/utils/dates'
import { createZipArchive } from '../../shared/utils/zip'
import { DaoError, insertAuditLogInTx, listAuditLogs } from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'
import {
  computeCourseSchedule,
  createCourseInTx,
  hasLecturerOverlapInTx,
  isLecturerBlockedInTx,
  listCourses,
} from './courses.dao'
import type { CourseDto } from './courses.dao'
import { getFinanceSummary, listInvoices } from './finance.dao'
import { listRatings } from './ratings.dao'
import { listTickets, listWikiArticles } from './support.dao'
import { createTemplateInTx, listTemplates } from './templates.dao'
import type { CourseTemplateDto } from './templates.dao'
import { listCompanies } from './companies.dao'
import { listLecturers } from './lecturers.dao'
import { listJobs } from './jobs.dao'

interface ExportEnvelope<T = unknown> {
  schemaVersion: typeof IMPORT_EXPORT_SCHEMA_VERSION
  entity: ExportEntity
  exportedAt: string
  items?: T[]
  data?: T
}

interface ExecuteImportResult {
  importedCount: number
  courses: CourseDto[]
  templates: CourseTemplateDto[]
}

function deriveCompanyCode(rawName: string): string {
  const stripped = rawName
    .replace(
      /\b(?:gmbh\s*&\s*co\.?\s*kg|gmbh|ug\s*\(haftungsbeschr(?:ä|ae)nkt\)|ug|ag|kg|ohg|gbr|mbh|se|inc\.?|ltd\.?|llc)\b/gi,
      ' ',
    )
    .replace(/\be\.?\s*v\.?(?=\s|$)/gi, ' ')
    .replace(/ä/gi, 'ae')
    .replace(/ö/gi, 'oe')
    .replace(/ü/gi, 'ue')
    .replace(/ß/g, 'ss')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
    .replace(/-+$/g, '')

  if (stripped.length >= 2) return stripped
  if (stripped.length === 1) return `${stripped}-CO`
  return 'COMP'
}

export function resolveOrCreateImportCompanyInTx(
  tx: DbOrTx,
  actor: SessionActor,
  opts: {
    explicitCompanyId?: string | null
    itemCompanyId?: string | null
    companyCode?: string | null
    companyName?: string | null
  },
): string | null {
  if (actor.role === 'company') {
    return actor.companyId
  }
  if (opts.explicitCompanyId) {
    return opts.explicitCompanyId
  }
  if (opts.itemCompanyId) {
    const byId = tx
      .select({ id: companies.id })
      .from(companies)
      .where(eq(companies.id, opts.itemCompanyId))
      .get()
    if (byId) return byId.id
  }

  const trimmedCode = opts.companyCode?.trim().toUpperCase() || ''
  if (trimmedCode) {
    const byCode = tx
      .select({ id: companies.id })
      .from(companies)
      .where(eq(companies.code, trimmedCode))
      .get()
    if (byCode) return byCode.id
  }

  const trimmedName = opts.companyName?.trim() || ''
  const allCompanies =
    trimmedName || (isManagementRole(actor.role) && (trimmedName || trimmedCode))
      ? tx
          .select({
            id: companies.id,
            code: companies.code,
            name: companies.name,
            labelTone: companies.labelTone,
          })
          .from(companies)
          .all()
      : []

  if (trimmedName) {
    const lowerName = trimmedName.toLowerCase()
    const byName = allCompanies.find((c) => c.name.trim().toLowerCase() === lowerName)
    if (byName) return byName.id
  }

  if (isManagementRole(actor.role) && (trimmedName || trimmedCode)) {
    const name = (trimmedName || trimmedCode).slice(0, 160)
    const baseCode = deriveCompanyCode(trimmedCode || name)
    const takenCodes = new Set(allCompanies.map((c) => c.code.toUpperCase()))
    let code = baseCode
    let suffix = 2
    while (takenCodes.has(code)) {
      const tag = `-${suffix}`
      code = `${baseCode.slice(0, Math.max(2, 24 - tag.length))}${tag}`
      suffix += 1
    }

    const labelTone = resolveAutoTone(
      `${code} ${name}`,
      allCompanies.map((c) => c.labelTone),
    )
    const emailDomain = code.toLowerCase().replace(/[^a-z0-9-]/g, '') || 'company'
    const nowIso = nowUtcIso()
    const newId = randomUUID()
    tx.insert(companies)
      .values({
        id: newId,
        code,
        name,
        labelTone,
        contactPerson: name.slice(0, 120),
        contactEmail: `kontakt@${emailDomain}.example`,
        phone: '',
        website: null,
        address: null,
        description: '',
        logoFileId: null,
        isActive: true,
        defaultHasCredentials: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run()

    insertAuditLogInTx(tx, {
      actor,
      action: 'company.created',
      entityType: 'company',
      entityId: newId,
      summary: `Auto-created company ${name} (${code}) during course import`,
      details: { code, name, autoCreated: true },
      nowIso,
    })

    return newId
  }

  return null
}

export function exportEntityData(
  actor: SessionActor,
  entity: ExportEntity,
  db: AppDatabase = getDb().db,
  ids?: readonly string[],
): ExportEnvelope {
  const exportedAt = nowUtcIso()
  const isMgmt = isManagementRole(actor.role)
  let envelope: ExportEnvelope

  switch (entity) {
    case 'courses': {
      const courseFilters = ids && ids.length > 0 ? { ids } : undefined
      envelope = {
        schemaVersion: IMPORT_EXPORT_SCHEMA_VERSION,
        entity,
        exportedAt,
        items: listCourses(actor, courseFilters, db),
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
      if (!isMgmt) {
        throw new DaoError(403, 'FORBIDDEN', 'Only management can export system logs')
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
        courses: listCourses(actor, { includeArchived: true }, db),
        finance: getFinanceSummary(actor, undefined, db),
        ratings: listRatings(actor, undefined, db),
        tickets: listTickets(actor, db),
        wiki: listWikiArticles(undefined, db),
      }
      if (isMgmt || actor.role === 'company') {
        data.companies = listCompanies(actor, db)
        data.templates = listTemplates(actor, db)
      }
      if (isMgmt || actor.role === 'lecturer') {
        data.invoices = listInvoices(actor, db)
      }
      if (isMgmt) {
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
        summary: `Exported ${entity} JSON (${actor.role})${ids && ids.length > 0 ? ` [${ids.length} selected]` : ''}`,
        nowIso: exportedAt,
      })
    },
    { behavior: 'immediate' },
  )

  return envelope
}

export function exportCoursesAsZip(
  actor: SessionActor,
  db: AppDatabase = getDb().db,
  ids?: readonly string[],
): Uint8Array {
  const courseList = listCourses(
    actor,
    ids && ids.length > 0 ? { ids, includeArchived: true } : { includeArchived: true },
    db,
  )
  const exportedAt = nowUtcIso()
  const usedNames = new Set<string>()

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
      const baseCode = course.courseCode.replace(/[^A-Za-z0-9_-]/g, '_') || `course_${idx + 1}`
      let safeCode = baseCode
      let suffix = 2
      while (usedNames.has(safeCode.toLowerCase())) {
        safeCode = `${baseCode}_${suffix}`
        suffix += 1
      }
      usedNames.add(safeCode.toLowerCase())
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
  request: ExecuteImportRequest | ExecuteImportRequestInput,
  db: AppDatabase = getDb().db,
): ExecuteImportResult {
  if (actor.role === 'lecturer') {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot import courses or templates')
  }

  const selectedItems = request.items.filter((item) => item.selected !== false)
  if (selectedItems.length === 0) {
    throw new DaoError(400, 'NO_ITEMS_SELECTED', 'Select at least one item to import')
  }

  const isMgmt = isManagementRole(actor.role)

  return db.transaction(
    (tx) => {
      const createdCourses: CourseDto[] = []
      const createdTemplates: CourseTemplateDto[] = []

      for (const item of selectedItems) {
        // Precedence: per-item override > global override > item field
        let targetMode: ImportTargetMode =
          item.overrideTargetMode ?? request.globalTargetMode ?? item.targetMode ?? 'draft'

        const companyId = resolveOrCreateImportCompanyInTx(tx, actor, {
          explicitCompanyId: item.overrideCompanyId ?? request.globalCompanyId ?? null,
          itemCompanyId: item.companyId ?? null,
          companyCode: item.companyCode ?? null,
          companyName: item.companyName ?? null,
        })

        if (!companyId) {
          throw new DaoError(
            400,
            'COMPANY_REQUIRED',
            `Missing company mapping for imported item "${item.title}"`,
          )
        }

        const hasExplicitLecturerOverride = Boolean(
          item.overrideLecturerId || request.globalLecturerId,
        )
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
                eq(users.email, item.lecturerEmail.trim().toLowerCase()),
                eq(users.isActive, true),
                or(eq(users.role, 'lecturer'), eq(users.isLecturer, true)),
              ),
            )
            .get()
          lecturerId = lec?.id ?? null
        }

        const className = item.className ?? ''
        const labels = item.labels ?? []
        const requiresExam = item.requiresExam ?? false
        const requiresCertification = item.requiresCertification ?? false
        const accessType = item.accessType ?? 'company_credentials'
        const credentialsProvided = item.credentialsProvided ?? false
        const companyPriceCents = item.companyPriceCents ?? 0
        const payoutMode = item.lecturerPayoutMode ?? 'auto'
        const internalNotes = item.internalNotes ?? ''
        const normalizedSessions = item.sessions.map((s) => ({
          ...s,
          startTime: s.startTime ?? '09:00',
          endTime: s.endTime ?? '17:00',
          label: s.label ?? '',
        }))

        if (targetMode === 'template') {
          const tpl = createTemplateInTx(tx, actor, {
            companyId,
            title: item.title,
            description: item.description,
            className,
            labels,
            currency: item.currency ?? 'EUR',
            claimMode: item.claimMode ?? 'instant',
            requiresExam,
            requiresCertification,
            accessType,
            credentialsProvided,
            meetingLink: item.meetingLink ?? null,
            companyPriceCents,
            lecturerPayoutOverrideMode: isMgmt ? payoutMode : 'auto',
            lecturerPayoutOverrideValue: isMgmt ? (item.lecturerPayoutValue ?? null) : null,
            defaultSessions: normalizedSessions,
            internalNotes: isMgmt ? internalNotes : '',
          })
          createdTemplates.push(tpl)
        } else {
          if (targetMode === 'assigned' && !lecturerId) {
            if (
              item.lecturerEmail &&
              item.overrideTargetMode !== 'assigned' &&
              !hasExplicitLecturerOverride
            ) {
              targetMode = 'published'
            } else {
              throw new DaoError(
                400,
                'LECTURER_REQUIRED',
                `An assigned import requires a lecturer for "${item.title}"`,
              )
            }
          }

          if (
            targetMode === 'assigned' &&
            lecturerId &&
            item.lecturerEmail &&
            !hasExplicitLecturerOverride
          ) {
            const blocked = isLecturerBlockedInTx(tx, companyId, lecturerId)
            const overlap = hasLecturerOverlapInTx(
              tx,
              lecturerId,
              computeCourseSchedule(normalizedSessions).sortedSessions,
            ).overlap
            if (blocked || overlap) {
              targetMode = 'draft'
              lecturerId = null
            }
          }

          const course = createCourseInTx(tx, actor, {
            courseCode: item.courseCode,
            companyId,
            lecturerId: targetMode === 'published' ? null : lecturerId,
            templateId: null,
            title: item.title,
            description: item.description,
            className,
            labels,
            currency: item.currency ?? 'EUR',
            claimMode: item.claimMode ?? 'instant',
            freeCancellationUntil: item.freeCancellationUntil ?? null,
            status: targetMode,
            requiresExam,
            requiresCertification,
            accessType,
            credentialsProvided,
            meetingLink: item.meetingLink ?? null,
            companyPriceCents,
            lecturerPayoutMode: isMgmt ? payoutMode : 'auto',
            lecturerPayoutValue: isMgmt ? (item.lecturerPayoutValue ?? null) : null,
            internalNotes: isMgmt ? internalNotes : '',
            sessions: normalizedSessions,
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
          globalTargetMode: request.globalTargetMode ?? 'draft',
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
