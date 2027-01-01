import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { isLecturerRole, isManagementRole } from '../../shared/schemas/common'
import { IMPORT_EXPORT_SCHEMA_VERSION } from '../../shared/schemas/import-export'
import type { ExportEntity } from '../../shared/schemas/import-export'
import { nowUtcIso } from '../../shared/utils/dates'
import { createZipArchive } from '../../shared/utils/zip'
import { DaoError, insertAuditLogInTx, listAuditLogs } from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'
import {
  executeCourseImport,
  resolveOrCreateImportCompanyInTx as resolveImportCompanyRecordInTx,
} from './course-import.dao'
import type { ExecuteImportResult } from './course-import.dao'
import { listCourses } from './courses.dao'
import { getFinanceSummary, listInvoices } from './finance.dao'
import { listRatings } from './ratings.dao'
import { listTickets, listWikiArticles } from './support.dao'
import { listTemplates } from './templates.dao'
import { listCompanies } from './companies.dao'
import { listLecturers } from './lecturers.dao'
import { listJobs } from './jobs.dao'

export { executeCourseImport }
export type { ExecuteImportResult }

interface ExportEnvelope<T = unknown> {
  schemaVersion: typeof IMPORT_EXPORT_SCHEMA_VERSION
  entity: ExportEntity
  exportedAt: string
  items?: T[]
  data?: T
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
  return resolveImportCompanyRecordInTx(tx, actor, opts)?.id ?? null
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
      if (isLecturerRole(actor.role)) {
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
      if (isLecturerRole(actor.role)) {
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
      if (!isMgmt) {
        throw new DaoError(403, 'FORBIDDEN', 'Only management can export lecturers directory')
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
        courses: listCourses(actor, { includeArchived: isMgmt }, db),
        finance: getFinanceSummary(actor, undefined, db),
        ratings: listRatings(actor, undefined, db),
        tickets: listTickets(actor, db),
        wiki: listWikiArticles(undefined, db),
      }
      if (isMgmt || actor.role === 'company') {
        data.companies = listCompanies(actor, db)
        data.templates = listTemplates(actor, db)
      }
      if (isMgmt || isLecturerRole(actor.role)) {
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
  const allowArchived = isManagementRole(actor.role)
  const courseList = listCourses(
    actor,
    ids && ids.length > 0
      ? { ids, includeArchived: allowArchived }
      : { includeArchived: allowArchived },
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
