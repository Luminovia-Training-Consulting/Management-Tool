import { and, eq } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, users } from '../db/schema'
import { IMPORT_EXPORT_SCHEMA_VERSION } from '../../shared/schemas/import-export'
import type {
  ExecuteImportRequest,
  ExportEntity,
  ImportTargetMode,
} from '../../shared/schemas/import-export'
import { nowUtcIso } from '../../shared/utils/dates'
import { createZipArchive } from '../../shared/utils/zip'
import { DaoError, insertAuditLogInTx, listAuditLogs } from './audit.dao'
import type { SessionActor } from './audit.dao'
import { createCourseInTx, listCourses } from './courses.dao'
import type { CourseDto } from './courses.dao'
import { getFinanceSummary, listInvoices, listRatings } from './finance.dao'
import { listTickets, listWikiArticles } from './support.dao'
import { createTemplateInTx, listTemplates } from './templates.dao'
import type { CourseTemplateDto } from './templates.dao'
import { listCompanies } from './companies.dao'
import { listLecturers } from './lecturers.dao'
import { listJobs } from './users.dao'

export { importEntityEnvelope } from './universal-import.dao'
export type { UniversalImportResult } from './universal-import.dao'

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
              .where(eq(companies.code, item.companyCode.trim().toUpperCase()))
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
                eq(users.email, item.lecturerEmail.trim().toLowerCase()),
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
