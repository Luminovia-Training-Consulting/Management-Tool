import { randomUUID } from 'node:crypto'
import { and, desc, eq, isNull } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, courses, courseTemplates, files } from '../db/schema'
import type { CompanyRow, CourseTemplateRow } from '../db/schema'
import type {
  CourseSessionInput,
  CourseTemplateInput,
  PublishTemplateInput,
} from '../../shared/schemas/courses'
import { isLecturerRole, isManagementRole } from '../../shared/schemas/common'
import type {
  AccessType,
  ClaimMode,
  CoursePayoutMode,
  CurrencyCode,
  LuminoviaTone,
} from '../../shared/schemas/common'
import { nowUtcIso } from '../../shared/utils/dates'
import {
  DaoError,
  enqueueEmailsInTx,
  getActiveManagementEmailsInTx,
  insertAuditLogInTx,
  safeJsonParse,
} from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'
import { createCourseInTx } from './courses.dao'
import type { CourseDto } from './courses.dao'
import { ensureLabelsExistInTx } from './labels.dao'

export interface CourseTemplateDto {
  id: string
  companyId: string
  companyName: string
  companyCode: string
  companyTone: LuminoviaTone
  createdByUserId: string | null
  title: string
  description: string
  className: string
  labels: string[]
  currency: CurrencyCode
  claimMode: ClaimMode
  requiresExam: boolean
  requiresCertification: boolean
  accessType: AccessType
  credentialsProvided: boolean
  meetingLink: string | null
  companyPriceCents: number
  defaultSessions: CourseSessionInput[]
  createdAt: string
  updatedAt: string
  // Management-only fields (omitted strictly for company role)
  lecturerPayoutOverrideMode?: CoursePayoutMode
  lecturerPayoutOverrideValue?: number | null
  seniorLecturerPayoutOverrideValue?: number | null
  internalNotes?: string
}

function mapTemplateDto(
  actor: SessionActor,
  row: CourseTemplateRow,
  company: CompanyRow | undefined,
): CourseTemplateDto {
  const dto: CourseTemplateDto = {
    id: row.id,
    companyId: row.companyId,
    companyName: company?.name ?? 'Unknown',
    companyCode: company?.code ?? 'UNK',
    companyTone: company?.labelTone ?? 'slate',
    createdByUserId: row.createdByUserId,
    title: row.title,
    description: row.description,
    className: row.className,
    labels: safeJsonParse<string[]>(row.labelsJson, []),
    currency: row.currency,
    claimMode: row.claimMode,
    requiresExam: row.requiresExam,
    requiresCertification: row.requiresCertification,
    accessType: row.accessType,
    credentialsProvided: row.credentialsProvided,
    meetingLink: row.meetingLink,
    companyPriceCents: row.companyPriceCents,
    defaultSessions: safeJsonParse<CourseSessionInput[]>(row.defaultSessionsJson, []),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }

  if (isManagementRole(actor.role)) {
    dto.lecturerPayoutOverrideMode = row.lecturerPayoutOverrideMode
    dto.lecturerPayoutOverrideValue = row.lecturerPayoutOverrideValue
    dto.seniorLecturerPayoutOverrideValue = row.seniorLecturerPayoutOverrideValue
    dto.internalNotes = row.internalNotes
  }

  return dto
}

export function listTemplates(
  actor: SessionActor,
  db: AppDatabase = getDb().db,
): CourseTemplateDto[] {
  if (isLecturerRole(actor.role)) {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot access course templates')
  }
  if (actor.role === 'company' && !actor.companyId) return []

  const rows = db.query.courseTemplates
    .findMany({
      where:
        actor.role === 'company' && actor.companyId
          ? eq(courseTemplates.companyId, actor.companyId)
          : undefined,
      orderBy: [desc(courseTemplates.updatedAt)],
      with: { company: true },
    })
    .sync()

  return rows.map((row) => mapTemplateDto(actor, row, row.company ?? undefined))
}

export function createTemplateInTx(
  tx: DbOrTx,
  actor: SessionActor,
  input: CourseTemplateInput,
): CourseTemplateDto {
  if (isLecturerRole(actor.role)) {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot create course templates')
  }
  const companyId = actor.role === 'company' ? actor.companyId : input.companyId
  if (!companyId) {
    throw new DaoError(400, 'COMPANY_REQUIRED', 'A company must be specified for the template')
  }
  const company = tx.select().from(companies).where(eq(companies.id, companyId)).get()
  if (!company) {
    throw new DaoError(404, 'COMPANY_NOT_FOUND', 'Company not found')
  }

  const id = randomUUID()
  const nowIso = nowUtcIso()
  const isMgmt = isManagementRole(actor.role)
  const normalizedLabels = ensureLabelsExistInTx(
    tx,
    input.labels ?? [],
    isMgmt ? null : companyId,
    actor.id,
    nowIso,
  )
  const created = tx
    .insert(courseTemplates)
    .values({
      id,
      companyId,
      createdByUserId: actor.id,
      title: input.title.trim(),
      description: input.description.trim(),
      className: (input.className ?? '').trim(),
      labelsJson: JSON.stringify(normalizedLabels),
      requiresExam: input.requiresExam,
      requiresCertification: input.requiresCertification,
      currency: input.currency ?? 'EUR',
      claimMode: input.claimMode ?? 'instant',
      accessType: input.accessType,
      credentialsProvided: input.credentialsProvided,
      meetingLink: input.meetingLink?.trim() || null,
      companyPriceCents: input.companyPriceCents,
      lecturerPayoutOverrideMode: isMgmt ? input.lecturerPayoutOverrideMode : 'auto',
      lecturerPayoutOverrideValue: isMgmt ? (input.lecturerPayoutOverrideValue ?? null) : null,
      seniorLecturerPayoutOverrideValue: isMgmt
        ? (input.seniorLecturerPayoutOverrideValue ?? null)
        : null,
      defaultSessionsJson: JSON.stringify(
        isMgmt
          ? input.defaultSessions
          : input.defaultSessions.map((s) => ({ ...s, lecturerId: null })),
      ),
      internalNotes: isMgmt ? input.internalNotes.trim() : '',
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    .returning()
    .get()

  if (!created) {
    throw new DaoError(500, 'TEMPLATE_CREATE_FAILED', 'Failed to create course template')
  }

  insertAuditLogInTx(tx, {
    actor,
    action: 'template.created',
    entityType: 'course_template',
    entityId: id,
    summary: `Created course template "${created.title}"`,
    details: { companyId },
    nowIso,
  })
  enqueueEmailsInTx(
    tx,
    [...getActiveManagementEmailsInTx(tx), company.contactEmail],
    `[Luminovia] Kursvorlage angelegt: ${created.title}`,
    `Die Kursvorlage "${created.title}" wurde für ${company.name} angelegt.`,
    undefined,
    nowIso,
    { category: 'course', link: '/courses' },
  )

  return mapTemplateDto(actor, created, company)
}

export function createTemplate(
  actor: SessionActor,
  input: CourseTemplateInput,
  db: AppDatabase = getDb().db,
): CourseTemplateDto {
  return db.transaction((tx) => createTemplateInTx(tx, actor, input), { behavior: 'immediate' })
}

export function updateTemplate(
  actor: SessionActor,
  templateId: string,
  input: Partial<CourseTemplateInput>,
  db: AppDatabase = getDb().db,
): CourseTemplateDto {
  if (isLecturerRole(actor.role)) {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot edit course templates')
  }

  return db.transaction(
    (tx) => {
      const existing = tx
        .select()
        .from(courseTemplates)
        .where(eq(courseTemplates.id, templateId))
        .get()
      if (!existing) {
        throw new DaoError(404, 'TEMPLATE_NOT_FOUND', 'Course template not found')
      }
      if (actor.role === 'company' && existing.companyId !== actor.companyId) {
        throw new DaoError(403, 'FORBIDDEN', 'You can only edit your own company templates')
      }

      const isMgmt = isManagementRole(actor.role)
      const nextCompanyId = isMgmt && input.companyId ? input.companyId : existing.companyId
      if (nextCompanyId !== existing.companyId) {
        const linkedCourse = tx
          .select({ id: courses.id })
          .from(courses)
          .where(eq(courses.templateId, templateId))
          .get()
        const linkedFile = tx
          .select({ id: files.id })
          .from(files)
          .where(eq(files.templateId, templateId))
          .get()
        if (linkedCourse || linkedFile) {
          throw new DaoError(
            409,
            'TEMPLATE_IN_USE',
            'Template company cannot be changed while courses or files reference this template',
          )
        }
      }
      const company = tx.select().from(companies).where(eq(companies.id, nextCompanyId)).get()
      if (!company) {
        throw new DaoError(404, 'COMPANY_NOT_FOUND', 'Company not found')
      }

      const nowIso = nowUtcIso()
      const nextLabelsJson =
        input.labels !== undefined
          ? JSON.stringify(
              ensureLabelsExistInTx(
                tx,
                input.labels,
                isMgmt ? null : nextCompanyId,
                actor.id,
                nowIso,
              ),
            )
          : existing.labelsJson
      const nextMode =
        isMgmt && input.lecturerPayoutOverrideMode !== undefined
          ? input.lecturerPayoutOverrideMode
          : existing.lecturerPayoutOverrideMode
      const nextVal =
        isMgmt && input.lecturerPayoutOverrideValue !== undefined
          ? input.lecturerPayoutOverrideValue
          : existing.lecturerPayoutOverrideValue
      const nextSen =
        isMgmt && input.seniorLecturerPayoutOverrideValue !== undefined
          ? input.seniorLecturerPayoutOverrideValue
          : existing.seniorLecturerPayoutOverrideValue
      if (nextMode === 'percent' && ((nextVal ?? 0) > 10000 || (nextSen ?? 0) > 10000)) {
        throw new DaoError(
          400,
          'INVALID_PAYOUT_PERCENT',
          'Percentage payout values cannot exceed 100% (10000 bps)',
        )
      }
      const updated = tx
        .update(courseTemplates)
        .set({
          companyId: nextCompanyId,
          title: input.title !== undefined ? input.title.trim() : existing.title,
          description:
            input.description !== undefined ? input.description.trim() : existing.description,
          className: input.className !== undefined ? input.className.trim() : existing.className,
          labelsJson: nextLabelsJson,
          currency: input.currency ?? existing.currency,
          claimMode: input.claimMode ?? existing.claimMode,
          requiresExam:
            input.requiresExam !== undefined ? input.requiresExam : existing.requiresExam,
          requiresCertification:
            input.requiresCertification !== undefined
              ? input.requiresCertification
              : existing.requiresCertification,
          accessType: input.accessType !== undefined ? input.accessType : existing.accessType,
          credentialsProvided:
            input.credentialsProvided !== undefined
              ? input.credentialsProvided
              : existing.credentialsProvided,
          meetingLink:
            input.meetingLink !== undefined
              ? input.meetingLink?.trim() || null
              : existing.meetingLink,
          companyPriceCents:
            input.companyPriceCents !== undefined
              ? input.companyPriceCents
              : existing.companyPriceCents,
          lecturerPayoutOverrideMode:
            isMgmt && input.lecturerPayoutOverrideMode !== undefined
              ? input.lecturerPayoutOverrideMode
              : existing.lecturerPayoutOverrideMode,
          lecturerPayoutOverrideValue:
            isMgmt && input.lecturerPayoutOverrideValue !== undefined
              ? input.lecturerPayoutOverrideValue
              : existing.lecturerPayoutOverrideValue,
          seniorLecturerPayoutOverrideValue:
            isMgmt && input.seniorLecturerPayoutOverrideValue !== undefined
              ? input.seniorLecturerPayoutOverrideValue
              : existing.seniorLecturerPayoutOverrideValue,
          defaultSessionsJson:
            input.defaultSessions !== undefined
              ? JSON.stringify(
                  isMgmt
                    ? input.defaultSessions
                    : input.defaultSessions.map((s) => ({ ...s, lecturerId: null })),
                )
              : existing.defaultSessionsJson,
          internalNotes:
            isMgmt && input.internalNotes !== undefined
              ? input.internalNotes.trim()
              : existing.internalNotes,
          updatedAt: nowIso,
        })
        .where(eq(courseTemplates.id, templateId))
        .returning()
        .get()

      if (!updated) {
        throw new DaoError(500, 'TEMPLATE_UPDATE_FAILED', 'Failed to update course template')
      }

      insertAuditLogInTx(tx, {
        actor,
        action: 'template.updated',
        entityType: 'course_template',
        entityId: templateId,
        summary: `Updated course template "${updated.title}"`,
        details: { fields: Object.keys(input) },
        nowIso,
      })
      enqueueEmailsInTx(
        tx,
        [...getActiveManagementEmailsInTx(tx), company.contactEmail],
        `[Luminovia] Kursvorlage aktualisiert: ${updated.title}`,
        `Die Kursvorlage "${updated.title}" (${company.name}) wurde aktualisiert.`,
        undefined,
        nowIso,
        { category: 'course', link: '/courses' },
      )

      return mapTemplateDto(actor, updated, company)
    },
    { behavior: 'immediate' },
  )
}

export function deleteTemplate(
  actor: SessionActor,
  templateId: string,
  db: AppDatabase = getDb().db,
): { deleted: true; id: string; storedFileNames?: string[] } {
  if (isLecturerRole(actor.role)) {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot delete course templates')
  }

  return db.transaction(
    (tx) => {
      const existing = tx
        .select()
        .from(courseTemplates)
        .where(eq(courseTemplates.id, templateId))
        .get()
      if (!existing) {
        throw new DaoError(404, 'TEMPLATE_NOT_FOUND', 'Course template not found')
      }
      if (actor.role === 'company' && existing.companyId !== actor.companyId) {
        throw new DaoError(403, 'FORBIDDEN', 'You can only delete your own company templates')
      }

      const candidateCourses = tx
        .select({ id: courses.id, status: courses.status, archivedAt: courses.archivedAt })
        .from(courses)
        .where(and(eq(courses.templateId, templateId), eq(courses.companyId, existing.companyId)))
        .orderBy(desc(courses.createdAt))
        .all()
      const referencingCourse =
        candidateCourses.find((c) => !c.archivedAt && c.status !== 'cancelled') ??
        candidateCourses[0]

      const exclusiveMats = tx
        .select({ id: files.id, storedName: files.storedName })
        .from(files)
        .where(
          and(
            eq(files.templateId, templateId),
            isNull(files.courseId),
            eq(files.category, 'material'),
          ),
        )
        .all()
      let storedFileNames: string[] = []
      let reattachedMaterials = 0
      if (exclusiveMats.length > 0) {
        if (referencingCourse) {
          tx.update(files)
            .set({ courseId: referencingCourse.id, templateId: null })
            .where(
              and(
                eq(files.templateId, templateId),
                isNull(files.courseId),
                eq(files.category, 'material'),
              ),
            )
            .run()
          reattachedMaterials = exclusiveMats.length
        } else {
          storedFileNames = exclusiveMats.map((m) => m.storedName)
          tx.delete(files)
            .where(
              and(
                eq(files.templateId, templateId),
                isNull(files.courseId),
                eq(files.category, 'material'),
              ),
            )
            .run()
        }
      }

      const company = tx.select().from(companies).where(eq(companies.id, existing.companyId)).get()
      const nowIso = nowUtcIso()
      tx.delete(courseTemplates).where(eq(courseTemplates.id, templateId)).run()
      insertAuditLogInTx(tx, {
        actor,
        action: 'template.deleted',
        entityType: 'course_template',
        entityId: templateId,
        summary: `Deleted course template "${existing.title}"`,
        details: { deletedMaterials: storedFileNames.length, reattachedMaterials },
        nowIso,
      })
      enqueueEmailsInTx(
        tx,
        [...getActiveManagementEmailsInTx(tx), ...(company ? [company.contactEmail] : [])],
        `[Luminovia] Kursvorlage gelöscht: ${existing.title}`,
        `Die Kursvorlage "${existing.title}" wurde gelöscht.`,
        undefined,
        nowIso,
        { category: 'course', link: '/courses' },
      )

      return {
        deleted: true as const,
        id: templateId,
        ...(storedFileNames.length > 0 ? { storedFileNames } : {}),
      }
    },
    { behavior: 'immediate' },
  )
}

export function publishTemplate(
  actor: SessionActor,
  templateId: string,
  input: PublishTemplateInput,
  db: AppDatabase = getDb().db,
): CourseDto {
  if (isLecturerRole(actor.role)) {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot publish course templates')
  }
  if (input.status === 'assigned' && !input.lecturerId) {
    throw new DaoError(
      400,
      'LECTURER_REQUIRED',
      'A lecturer must be specified when publishing directly as assigned',
    )
  }

  return db.transaction(
    (tx) => {
      const tpl = tx.select().from(courseTemplates).where(eq(courseTemplates.id, templateId)).get()
      if (!tpl) {
        throw new DaoError(404, 'TEMPLATE_NOT_FOUND', 'Course template not found')
      }
      if (actor.role === 'company' && tpl.companyId !== actor.companyId) {
        throw new DaoError(403, 'FORBIDDEN', 'You can only publish your own company templates')
      }

      return createCourseInTx(
        tx,
        actor,
        {
          companyId: tpl.companyId,
          lecturerId: input.lecturerId ?? null,
          templateId: tpl.id,
          title: tpl.title,
          description: tpl.description,
          className: tpl.className,
          labels: safeJsonParse<string[]>(tpl.labelsJson, []),
          currency: tpl.currency,
          claimMode: tpl.claimMode,
          status: input.status,
          requiresExam: tpl.requiresExam,
          requiresCertification: tpl.requiresCertification,
          accessType: tpl.accessType,
          credentialsProvided: tpl.credentialsProvided,
          meetingLink: tpl.meetingLink,
          companyPriceCents: tpl.companyPriceCents,
          lecturerPayoutMode: tpl.lecturerPayoutOverrideMode,
          lecturerPayoutValue: tpl.lecturerPayoutOverrideValue,
          seniorLecturerPayoutValue: tpl.seniorLecturerPayoutOverrideValue,
          internalNotes: tpl.internalNotes,
          sessions: input.sessions,
          saveAsTemplate: false,
        },
        {
          lecturerPayoutMode: tpl.lecturerPayoutOverrideMode,
          lecturerPayoutValue: tpl.lecturerPayoutOverrideValue,
          seniorLecturerPayoutValue: tpl.seniorLecturerPayoutOverrideValue,
          internalNotes: tpl.internalNotes,
        },
      )
    },
    { behavior: 'immediate' },
  )
}
