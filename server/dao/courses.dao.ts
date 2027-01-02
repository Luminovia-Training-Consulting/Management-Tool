import { randomUUID } from 'node:crypto'
import { and, asc, eq } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, courses, courseSessions, courseTemplates, users } from '../db/schema'
import type { CreateCourseInput, UpdateCourseInput } from '../../shared/schemas/courses'
import { isLecturerRole, isManagementRole } from '../../shared/schemas/common'
import type { CoursePayoutMode, CourseStatus } from '../../shared/schemas/common'
import { nowUtcIso, resolveFreeCancellationUntil } from '../../shared/utils/dates'
import { purgeAccessRemindersForCourses } from '../utils/audit-file'
import {
  DaoError,
  enqueueEmailInTx,
  enqueueEmailsInTx,
  getActiveManagementEmailsInTx,
  insertAuditLogInTx,
  safeJsonParse,
} from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'
import { purgeChangeRequestsForScope } from './change-requests.dao'
import {
  computeCoursePublicDiff,
  computeCourseSchedule,
  dispatchCourseUpdateNotificationsInTx,
  generateCourseCodeInTx,
  loadCourseDtoInTx,
  notifyAvailableLecturersInTx,
  reconcileCourseSubstitutesAndSplitsInTx,
  resolveCourseLecturerFeeInTx,
  validateAssignedLecturerInTx,
} from './course-rules.dao'
import type { ComputedSchedule, CourseDto } from './course-rules.dao'
import { rejectPendingApplicantsJson } from './cascade-cleanup.dao'
import { ensureLabelsExistInTx } from './labels.dao'

export type { CourseDto } from './course-rules.dao'
export { getCourseById, listCourses } from './course-queries.dao'
export type { CourseFilters } from './course-queries.dao'
export {
  applyForCourse,
  archiveCourse,
  assignSessionSubstitute,
  cancelCourseByLecturer,
  claimCourse,
  cloneCourse,
  completeCourse,
  deleteCourse,
  deleteCoursesBulk,
  enqueueDueAccessReminders,
  enqueueDueCourseReminders,
  rejectLecturerFromCourse,
  resolveCourseApplicant,
  saveCourseAsTemplate,
} from './course-workflow.dao'
export { publishDraftCoursesBulk } from './course-bulk.dao'

function replaceSessionsInTx(
  tx: DbOrTx,
  courseId: string,
  sessions: ComputedSchedule['sortedSessions'],
  clearFirst = false,
): void {
  if (clearFirst) tx.delete(courseSessions).where(eq(courseSessions.courseId, courseId)).run()
  if (sessions.length === 0) return
  tx.insert(courseSessions)
    .values(sessions.map((s) => ({ id: randomUUID(), courseId, ...s })))
    .run()
}

export function createCourseInTx(
  tx: DbOrTx,
  actor: SessionActor,
  input: CreateCourseInput,
  trustedTemplateMeta?: {
    lecturerPayoutMode: CoursePayoutMode
    lecturerPayoutValue: number | null
    seniorLecturerPayoutValue?: number | null
    internalNotes: string
  },
  importMeta?: { archivedAt?: string | null },
): CourseDto {
  if (isLecturerRole(actor.role)) {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot create courses')
  }
  const companyId = actor.role === 'company' ? actor.companyId : input.companyId
  if (!companyId) {
    throw new DaoError(400, 'COMPANY_REQUIRED', 'A company must be specified for the course')
  }
  const company = tx.select().from(companies).where(eq(companies.id, companyId)).get()
  if (!company) throw new DaoError(404, 'COMPANY_NOT_FOUND', 'Company not found')

  const isMgmt = isManagementRole(actor.role)
  const isArchived = isMgmt && Boolean(importMeta?.archivedAt)
  if (!isMgmt && input.status !== 'draft' && input.status !== 'published') {
    throw new DaoError(403, 'FORBIDDEN', 'Companies can only create draft or published courses')
  }
  const sanitizedSessions = isMgmt
    ? input.sessions
    : input.sessions.map((s) => ({ ...s, lecturerId: null }))
  const schedule = computeCourseSchedule(sanitizedSessions)
  const rawLecturerId = isMgmt ? input.lecturerId?.trim() || null : null
  const status: CourseStatus =
    rawLecturerId && input.status === 'published' ? 'assigned' : input.status
  const lecturerId = status === 'cancelled' || status === 'published' ? null : rawLecturerId
  if ((status === 'assigned' || status === 'completed') && !lecturerId) {
    throw new DaoError(
      400,
      'LECTURER_REQUIRED',
      'A lecturer must be specified for assigned or completed courses',
    )
  }
  const normalizedSessions = schedule.sortedSessions.map((s) => ({
    ...s,
    lecturerId:
      !lecturerId || status === 'cancelled' || s.lecturerId === lecturerId ? null : s.lecturerId,
  }))

  if (lecturerId) {
    const primarySessions = normalizedSessions.filter(
      (s) => !s.lecturerId || s.lecturerId === lecturerId,
    )
    validateAssignedLecturerInTx(tx, {
      companyId,
      lecturerId,
      checkBlock: true,
      checkOverlap: status === 'assigned' && !isArchived,
      sessions: primarySessions,
      notFoundMessage: 'Assigned lecturer not found or inactive',
      blockMessage: 'This lecturer is blocked by the selected company',
      exposeConflictDetails: isMgmt,
    })
  }
  if (isMgmt) {
    const subIds = [
      ...new Set(
        normalizedSessions
          .map((s) => s.lecturerId)
          .filter((id): id is string => Boolean(id && id !== lecturerId)),
      ),
    ]
    for (const subId of subIds) {
      validateAssignedLecturerInTx(tx, {
        companyId,
        lecturerId: subId,
        checkBlock: true,
        checkOverlap: status === 'assigned' && !isArchived,
        sessions: normalizedSessions.filter((s) => s.lecturerId === subId),
        notFoundMessage: 'Substitute lecturer not found or inactive',
        blockMessage: 'Substitute lecturer is blocked by the selected company',
        exposeConflictDetails: true,
      })
    }
  }
  const lecturerPayoutMode: CoursePayoutMode = isMgmt
    ? input.lecturerPayoutMode
    : (trustedTemplateMeta?.lecturerPayoutMode ?? 'auto')
  const lecturerPayoutValue = isMgmt
    ? (input.lecturerPayoutValue ?? null)
    : (trustedTemplateMeta?.lecturerPayoutValue ?? null)
  const seniorLecturerPayoutValue = isMgmt
    ? (input.seniorLecturerPayoutValue ?? null)
    : (trustedTemplateMeta?.seniorLecturerPayoutValue ?? null)
  const internalNotes = isMgmt
    ? (input.internalNotes?.trim() ?? '')
    : (trustedTemplateMeta?.internalNotes ?? '')
  const lecturerFeeCents =
    status === 'cancelled'
      ? 0
      : resolveCourseLecturerFeeInTx(tx, {
          companyPriceCents: input.companyPriceCents,
          totalDays: schedule.totalDays,
          lecturerPayoutMode,
          lecturerPayoutValue,
          seniorLecturerPayoutValue,
          company,
          companyId,
          lecturerId,
        })
  const initialSplitsJson =
    lecturerId && normalizedSessions.some((s) => s.lecturerId && s.lecturerId !== lecturerId)
      ? reconcileCourseSubstitutesAndSplitsInTx(tx, {
          courseId: '',
          companyId,
          primaryLecturerId: lecturerId,
          status,
          nextFeeCents: lecturerFeeCents,
          previousFeeCents: 0,
          lecturerChanged: true,
          sessionsReplaced: true,
          checkSubstitutesOverlap: !isArchived,
          previousSplitsJson: '[]',
          sessions: normalizedSessions,
        })
      : '[]'

  const rawCode = input.courseCode?.trim()
  const dup = rawCode
    ? tx.select({ id: courses.id }).from(courses).where(eq(courses.courseCode, rawCode)).get()
    : undefined
  const courseCode = rawCode && !dup ? rawCode : generateCourseCodeInTx(tx)

  const nowIso = nowUtcIso()
  const courseId = randomUUID()
  if (input.freeCancellationUntil && input.freeCancellationUntil > schedule.firstStartDate) {
    throw new DaoError(
      400,
      'INVALID_FREE_CANCELLATION_DATE',
      'Free cancellation deadline cannot be after the course start date',
    )
  }
  if (input.templateId) {
    const tpl = tx
      .select({ id: courseTemplates.id, companyId: courseTemplates.companyId })
      .from(courseTemplates)
      .where(eq(courseTemplates.id, input.templateId))
      .get()
    if (!tpl || tpl.companyId !== companyId) {
      throw new DaoError(
        400,
        'TEMPLATE_COMPANY_MISMATCH',
        'Referenced course template does not exist or belongs to a different company',
      )
    }
  }
  const normalizedLabels = ensureLabelsExistInTx(
    tx,
    input.labels ?? [],
    isMgmt ? null : companyId,
    actor.id,
    nowIso,
  )
  const baseFields = {
    companyId,
    title: input.title.trim(),
    description: (input.description ?? '').trim(),
    className: (input.className ?? '').trim(),
    labelsJson: JSON.stringify(normalizedLabels),
    currency: input.currency ?? 'EUR',
    claimMode: input.claimMode ?? 'instant',
    requiresExam: input.requiresExam ?? false,
    requiresCertification: input.requiresCertification ?? false,
    accessType: input.accessType ?? 'meeting_link',
    credentialsProvided: input.credentialsProvided ?? false,
    meetingLink: input.meetingLink?.trim() || null,
    companyPriceCents: input.companyPriceCents,
    internalNotes,
    createdAt: nowIso,
    updatedAt: nowIso,
  }
  const savedTemplateId = input.saveAsTemplate ? randomUUID() : null
  if (savedTemplateId) {
    tx.insert(courseTemplates)
      .values({
        id: savedTemplateId,
        createdByUserId: actor.id,
        lecturerPayoutOverrideMode: lecturerPayoutMode,
        lecturerPayoutOverrideValue: lecturerPayoutValue,
        seniorLecturerPayoutOverrideValue: seniorLecturerPayoutValue,
        defaultSessionsJson: JSON.stringify(normalizedSessions),
        ...baseFields,
      })
      .run()
  }
  const initialCancellationBilling = isMgmt ? (input.cancellationBilling ?? 'none') : 'none'
  const canBillInitially =
    isMgmt &&
    (status === 'assigned' ||
      status === 'completed' ||
      (status === 'cancelled' && initialCancellationBilling === 'billable'))
  const effectiveBilling = canBillInitially ? (input.clientBillingStatus ?? 'unbilled') : 'unbilled'
  const createdCourse = tx
    .insert(courses)
    .values({
      id: courseId,
      courseCode,
      lecturerId: status === 'cancelled' ? null : lecturerId,
      templateId: input.templateId ?? savedTemplateId ?? null,
      status,
      lecturerPayoutMode,
      lecturerPayoutValue,
      seniorLecturerPayoutValue,
      lecturerFeeCents,
      payoutSplitsJson: status === 'cancelled' ? '[]' : initialSplitsJson,
      clientBillingStatus: effectiveBilling,
      clientInvoicedAt:
        effectiveBilling === 'invoiced' || effectiveBilling === 'paid' ? nowIso : null,
      clientPaidAt: effectiveBilling === 'paid' ? nowIso : null,
      completedAt: status === 'completed' ? nowIso : null,
      archivedAt: isArchived ? importMeta!.archivedAt! : null,
      freeCancellationUntil: resolveFreeCancellationUntil(
        schedule.firstStartDate,
        input.freeCancellationUntil,
      ),
      cancellationBilling: initialCancellationBilling,
      deliveryNote: isMgmt ? (input.deliveryNote?.trim() ?? '') : '',
      firstStartDate: schedule.firstStartDate,
      lastEndDate: schedule.lastEndDate,
      totalDays: schedule.totalDays,
      termsConfirmedAt: status === 'assigned' && lecturerId ? nowIso : null,
      reminderSentAt: null,
      ...baseFields,
    })
    .returning()
    .get()
  if (!createdCourse) throw new DaoError(500, 'COURSE_CREATE_FAILED', 'Failed to create course')

  replaceSessionsInTx(tx, courseId, normalizedSessions)

  insertAuditLogInTx(tx, {
    actor,
    action: 'course.created',
    entityType: 'course',
    entityId: courseId,
    summary: `Created course ${courseCode}: ${createdCourse.title} (${status})`,
    details: {
      companyId,
      lecturerId,
      status,
      currency: createdCourse.currency,
      claimMode: createdCourse.claimMode,
      saveAsTemplate: input.saveAsTemplate,
    },
    nowIso,
  })

  if (!isArchived && (status === 'published' || status === 'assigned')) {
    enqueueEmailsInTx(
      tx,
      [...getActiveManagementEmailsInTx(tx), company.contactEmail],
      `[Luminovia] Kurs ${status === 'published' ? 'veröffentlicht' : 'zugewiesen'}: ${createdCourse.title} (${courseCode})`,
      `Kurs: ${createdCourse.title} (${courseCode})\nUnternehmen: ${company.name}\nStatus: ${status}\nZeitraum: ${createdCourse.firstStartDate} bis ${createdCourse.lastEndDate} (${createdCourse.totalDays} Tage)`,
      undefined,
      nowIso,
    )
    if (status === 'published' && !lecturerId) {
      notifyAvailableLecturersInTx(tx, createdCourse, company, normalizedSessions, nowIso)
    } else if (status === 'assigned' && lecturerId) {
      const lec = tx
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, lecturerId))
        .get()
      if (lec) {
        enqueueEmailInTx(tx, {
          to: lec.email,
          subject: `[Luminovia] Kurs zugewiesen: ${createdCourse.title} (${courseCode})`,
          text: `Ihnen wurde der Kurs "${createdCourse.title}" (${courseCode}) für ${company.name} zugewiesen.\nZeitraum: ${createdCourse.firstStartDate} bis ${createdCourse.lastEndDate}.`,
          nowIso,
        })
      }
    }
  }
  return loadCourseDtoInTx(tx, actor, courseId, createdCourse, company)
}

export function createCourse(
  actor: SessionActor,
  input: CreateCourseInput,
  db: AppDatabase = getDb().db,
): CourseDto {
  return db.transaction((tx) => createCourseInTx(tx, actor, input), { behavior: 'immediate' })
}

export function updateCourse(
  actor: SessionActor,
  courseId: string,
  input: UpdateCourseInput,
  db: AppDatabase = getDb().db,
): CourseDto {
  if (isLecturerRole(actor.role)) {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot edit courses')
  }

  const result = db.transaction(
    (tx) => {
      const existing = tx.select().from(courses).where(eq(courses.id, courseId)).get()
      if (!existing) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
      if (!isManagementRole(actor.role) && existing.archivedAt) {
        throw new DaoError(409, 'COURSE_ARCHIVED', 'Archived courses cannot be edited')
      }
      if (actor.role === 'company' && existing.companyId !== actor.companyId) {
        throw new DaoError(403, 'FORBIDDEN', 'You can only edit your own company courses')
      }

      // Post-publish client lock: companies may only update access provisioning fields on active non-draft courses.
      if (
        actor.role === 'company' &&
        (existing.status === 'completed' || existing.status === 'cancelled')
      ) {
        throw new DaoError(
          409,
          'POST_PUBLISH_LOCKED',
          'Completed or cancelled courses cannot be edited directly; please contact management.',
        )
      }
      if (actor.role === 'company' && existing.status !== 'draft') {
        const accessOnlyKeys = new Set(['credentialsProvided', 'meetingLink', 'accessType'])
        const requestedKeys = Object.entries(input)
          .filter(([, v]) => v !== undefined)
          .map(([k]) => k)
        const hasLockedEdit = requestedKeys.some((k) => !accessOnlyKeys.has(k))
        if (hasLockedEdit) {
          throw new DaoError(
            409,
            'POST_PUBLISH_LOCKED',
            'Published or assigned courses cannot be edited directly; please submit a change request.',
          )
        }
      }

      const isMgmt = isManagementRole(actor.role)
      const nextCompanyId = isMgmt && input.companyId ? input.companyId : existing.companyId
      const company = tx.select().from(companies).where(eq(companies.id, nextCompanyId)).get()
      if (!company) throw new DaoError(404, 'COMPANY_NOT_FOUND', 'Company not found')

      const beforeSessions = tx
        .select()
        .from(courseSessions)
        .where(eq(courseSessions.courseId, courseId))
        .orderBy(asc(courseSessions.sortOrder))
        .all()
      const rawSessions = input.sessions
        ? isMgmt
          ? input.sessions
          : input.sessions.map((s) => ({ ...s, lecturerId: null }))
        : undefined
      const schedule = rawSessions
        ? computeCourseSchedule(rawSessions)
        : {
            firstStartDate: existing.firstStartDate,
            lastEndDate: existing.lastEndDate,
            totalDays: existing.totalDays,
            sortedSessions: beforeSessions.map((s) => ({
              startDate: s.startDate,
              endDate: s.endDate,
              startTime: s.startTime,
              endTime: s.endTime,
              label: s.label,
              lecturerId: s.lecturerId ?? null,
              sortOrder: s.sortOrder,
            })),
          }

      if (!isMgmt && input.status && input.status !== 'draft' && input.status !== 'published') {
        throw new DaoError(403, 'FORBIDDEN', 'Companies can only set draft or published status')
      }
      const rawNextLecturerId = !isMgmt
        ? existing.lecturerId
        : input.lecturerId !== undefined
          ? input.lecturerId?.trim() || null
          : existing.lecturerId
      const companyChanged = nextCompanyId !== existing.companyId
      const previousCompany = companyChanged
        ? tx
            .select({ contactEmail: companies.contactEmail, name: companies.name })
            .from(companies)
            .where(eq(companies.id, existing.companyId))
            .get()
        : undefined
      const requestedStatus: CourseStatus = input.status ?? existing.status
      const rawStatus: CourseStatus =
        rawNextLecturerId && requestedStatus === 'published' ? 'assigned' : requestedStatus
      const nextStatus: CourseStatus =
        !rawNextLecturerId &&
        (rawStatus === 'assigned' ||
          (rawStatus === 'completed' && existing.lecturerId !== null && input.status === undefined))
          ? 'published'
          : rawStatus
      const nextLecturerId = nextStatus === 'cancelled' ? null : rawNextLecturerId
      if (nextStatus === 'completed' && !nextLecturerId && existing.status !== 'completed') {
        throw new DaoError(
          400,
          'LECTURER_REQUIRED',
          'A lecturer must be assigned before marking a course as completed',
        )
      }
      const lecturerChanged = nextLecturerId !== existing.lecturerId
      const transitioningToAssigned = existing.status !== 'assigned' && nextStatus === 'assigned'
      const activatingFromUnassigned =
        existing.status !== 'assigned' &&
        existing.status !== 'completed' &&
        (nextStatus === 'assigned' || nextStatus === 'completed')
      const normalizedUpdateSessions = schedule.sortedSessions.map((s) => ({
        ...s,
        lecturerId:
          !nextLecturerId || nextStatus === 'cancelled' || s.lecturerId === nextLecturerId
            ? null
            : s.lecturerId,
      }))

      if (
        nextLecturerId &&
        (lecturerChanged ||
          companyChanged ||
          transitioningToAssigned ||
          activatingFromUnassigned ||
          (nextStatus === 'assigned' && Boolean(input.sessions)))
      ) {
        const primarySessions = normalizedUpdateSessions.filter(
          (s) => !s.lecturerId || s.lecturerId === nextLecturerId,
        )
        validateAssignedLecturerInTx(tx, {
          companyId: nextCompanyId,
          lecturerId: nextLecturerId,
          checkBlock: Boolean(
            lecturerChanged ||
            companyChanged ||
            transitioningToAssigned ||
            activatingFromUnassigned,
          ),
          checkOverlap:
            nextStatus === 'assigned' &&
            Boolean(lecturerChanged || transitioningToAssigned || input.sessions),
          sessions: primarySessions,
          excludeCourseId: courseId,
          notFoundMessage: 'Lecturer not found or inactive',
          blockMessage: 'This lecturer is blocked by this company',
        })
      }

      const nextPrice = input.companyPriceCents ?? existing.companyPriceCents
      const nextPayoutMode: CoursePayoutMode =
        isMgmt && input.lecturerPayoutMode !== undefined
          ? input.lecturerPayoutMode
          : existing.lecturerPayoutMode
      const nextPayoutValue =
        isMgmt && input.lecturerPayoutValue !== undefined
          ? input.lecturerPayoutValue
          : existing.lecturerPayoutValue
      const nextSeniorPayoutValue =
        isMgmt && input.seniorLecturerPayoutValue !== undefined
          ? input.seniorLecturerPayoutValue
          : existing.seniorLecturerPayoutValue
      const nextNotes =
        isMgmt && input.internalNotes !== undefined
          ? input.internalNotes.trim()
          : existing.internalNotes
      if (
        nextPayoutMode === 'percent' &&
        ((nextPayoutValue ?? 0) > 10000 || (nextSeniorPayoutValue ?? 0) > 10000)
      ) {
        throw new DaoError(
          400,
          'INVALID_PAYOUT_PERCENT',
          'Percentage payout values cannot exceed 100% (10000 bps)',
        )
      }
      const payoutFieldsChanged =
        lecturerChanged ||
        companyChanged ||
        nextPrice !== existing.companyPriceCents ||
        schedule.totalDays !== existing.totalDays ||
        nextPayoutMode !== existing.lecturerPayoutMode ||
        nextPayoutValue !== existing.lecturerPayoutValue ||
        nextSeniorPayoutValue !== existing.seniorLecturerPayoutValue ||
        (existing.status === 'draft' && nextStatus !== 'draft') ||
        (existing.status === 'cancelled' && nextStatus !== 'cancelled')
      let nextFee =
        nextStatus === 'cancelled'
          ? 0
          : !nextLecturerId
            ? existing.status === 'completed' && nextStatus === 'completed'
              ? existing.lecturerFeeCents
              : 0
            : payoutFieldsChanged
              ? resolveCourseLecturerFeeInTx(tx, {
                  companyPriceCents: nextPrice,
                  totalDays: schedule.totalDays,
                  lecturerPayoutMode: nextPayoutMode,
                  lecturerPayoutValue: nextPayoutValue,
                  seniorLecturerPayoutValue: nextSeniorPayoutValue,
                  companyId: nextCompanyId,
                  lecturerId: nextLecturerId,
                })
              : existing.lecturerFeeCents
      const nextSplitsJson =
        nextStatus === 'cancelled'
          ? '[]'
          : reconcileCourseSubstitutesAndSplitsInTx(tx, {
              courseId,
              companyId: nextCompanyId,
              primaryLecturerId: nextLecturerId,
              status: nextStatus,
              nextFeeCents: nextFee,
              previousFeeCents: existing.lecturerFeeCents,
              lecturerChanged,
              sessionsReplaced: Boolean(input.sessions),
              checkSubstitutesOverlap: Boolean(input.sessions || nextStatus !== existing.status),
              checkSubstitutesBlock: Boolean(
                input.sessions || companyChanged || nextStatus !== existing.status,
              ),
              previousSplitsJson: existing.payoutSplitsJson,
              sessions: normalizedUpdateSessions,
            })
      if (
        !payoutFieldsChanged &&
        nextLecturerId &&
        nextStatus !== 'cancelled' &&
        existing.payoutSplitsJson !== '[]' &&
        nextSplitsJson === '[]' &&
        safeJsonParse<Array<{ lecturerId?: string }>>(existing.payoutSplitsJson, []).some(
          (sp) => sp.lecturerId !== nextLecturerId,
        )
      ) {
        nextFee = resolveCourseLecturerFeeInTx(tx, {
          companyPriceCents: nextPrice,
          totalDays: schedule.totalDays,
          lecturerPayoutMode: nextPayoutMode,
          lecturerPayoutValue: nextPayoutValue,
          seniorLecturerPayoutValue: nextSeniorPayoutValue,
          companyId: nextCompanyId,
          lecturerId: nextLecturerId,
        })
      }
      const nextApplicantsJson =
        existing.status !== 'published' && nextStatus === 'published'
          ? '[]'
          : existing.status === 'published' && nextStatus !== 'published'
            ? rejectPendingApplicantsJson(
                existing.applicantsJson,
                nextStatus === 'assigned' ? nextLecturerId : null,
              )
            : existing.applicantsJson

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
      const nextCancellationBilling =
        nextStatus !== 'cancelled' && existing.status === 'cancelled'
          ? 'none'
          : isMgmt && input.cancellationBilling !== undefined
            ? input.cancellationBilling
            : existing.cancellationBilling
      const rawNextBilling =
        isMgmt && input.clientBillingStatus !== undefined
          ? input.clientBillingStatus
          : existing.clientBillingStatus
      const isBillableStatus =
        nextStatus === 'assigned' ||
        nextStatus === 'completed' ||
        (nextStatus === 'cancelled' && nextCancellationBilling === 'billable')
      const nextBilling = isBillableStatus ? rawNextBilling : 'unbilled'
      const firstStartDateChanged = schedule.firstStartDate !== existing.firstStartDate
      const nextFreeCancel =
        input.freeCancellationUntil !== undefined
          ? resolveFreeCancellationUntil(schedule.firstStartDate, input.freeCancellationUntil)
          : input.sessions && firstStartDateChanged
            ? resolveFreeCancellationUntil(schedule.firstStartDate, null)
            : existing.freeCancellationUntil
      if (nextFreeCancel && nextFreeCancel > schedule.firstStartDate) {
        throw new DaoError(
          400,
          'INVALID_FREE_CANCELLATION_DATE',
          'Free cancellation deadline cannot be after the course start date',
        )
      }
      const shouldResetReminders =
        nextStatus === 'cancelled' ||
        lecturerChanged ||
        (firstStartDateChanged && nextStatus === 'assigned')
      const updated = tx
        .update(courses)
        .set({
          companyId: nextCompanyId,
          lecturerId: nextLecturerId,
          title: input.title !== undefined ? input.title.trim() : existing.title,
          description:
            input.description !== undefined ? input.description.trim() : existing.description,
          className: input.className !== undefined ? input.className.trim() : existing.className,
          labelsJson: nextLabelsJson,
          currency: input.currency ?? existing.currency,
          claimMode: input.claimMode ?? existing.claimMode,
          status: nextStatus,
          requiresExam: input.requiresExam ?? existing.requiresExam,
          requiresCertification: input.requiresCertification ?? existing.requiresCertification,
          accessType: input.accessType ?? existing.accessType,
          credentialsProvided: input.credentialsProvided ?? existing.credentialsProvided,
          meetingLink:
            input.meetingLink !== undefined
              ? input.meetingLink?.trim() || null
              : existing.meetingLink,
          companyPriceCents: nextPrice,
          lecturerPayoutMode: nextPayoutMode,
          lecturerPayoutValue: nextPayoutValue,
          seniorLecturerPayoutValue: nextSeniorPayoutValue,
          lecturerFeeCents: nextFee,
          clientBillingStatus: nextBilling,
          clientInvoicedAt:
            nextBilling === 'invoiced' || nextBilling === 'paid'
              ? (existing.clientInvoicedAt ?? nowIso)
              : null,
          clientPaidAt: nextBilling === 'paid' ? (existing.clientPaidAt ?? nowIso) : null,
          freeCancellationUntil: nextFreeCancel,
          cancellationBilling: nextCancellationBilling,
          deliveryNote:
            isMgmt && input.deliveryNote !== undefined
              ? input.deliveryNote.trim()
              : existing.deliveryNote,
          completedAt: nextStatus === 'completed' ? (existing.completedAt ?? nowIso) : null,
          internalNotes: nextNotes,
          firstStartDate: schedule.firstStartDate,
          lastEndDate: schedule.lastEndDate,
          totalDays: schedule.totalDays,
          payoutSplitsJson: nextSplitsJson,
          applicantsJson: nextApplicantsJson,
          termsConfirmedAt:
            !nextLecturerId || nextStatus === 'draft' || nextStatus === 'published'
              ? null
              : lecturerChanged || !existing.termsConfirmedAt
                ? nowIso
                : existing.termsConfirmedAt,
          reminderSentAt: shouldResetReminders ? null : existing.reminderSentAt,
          startNotificationSentAt: shouldResetReminders ? null : existing.startNotificationSentAt,
          updatedAt: nowIso,
        })
        .where(eq(courses.id, courseId))
        .returning()
        .get()
      if (!updated) throw new DaoError(500, 'COURSE_UPDATE_FAILED', 'Failed to update course')

      if (input.sessions) {
        replaceSessionsInTx(tx, courseId, normalizedUpdateSessions, true)
      } else if (nextStatus === 'cancelled' || !nextLecturerId) {
        tx.update(courseSessions)
          .set({ lecturerId: null })
          .where(eq(courseSessions.courseId, courseId))
          .run()
      } else if (lecturerChanged && nextLecturerId) {
        tx.update(courseSessions)
          .set({ lecturerId: null })
          .where(
            and(
              eq(courseSessions.courseId, courseId),
              eq(courseSessions.lecturerId, nextLecturerId),
            ),
          )
          .run()
      }
      const afterSessions = input.sessions ? normalizedUpdateSessions : beforeSessions
      const publicDiffs = computeCoursePublicDiff(existing, beforeSessions, updated, afterSessions)

      insertAuditLogInTx(tx, {
        actor,
        action: 'course.updated',
        entityType: 'course',
        entityId: courseId,
        summary: `Updated course ${updated.courseCode}: ${updated.title}`,
        details: { status: updated.status, fields: Object.keys(input), changes: publicDiffs },
        nowIso,
      })

      dispatchCourseUpdateNotificationsInTx(tx, {
        actorName: actor.name,
        existing,
        updated,
        company,
        previousCompany,
        companyChanged,
        sortedSessions: normalizedUpdateSessions,
        publicDiffs,
        nowIso,
      })
      return {
        dto: loadCourseDtoInTx(tx, actor, courseId, updated, company),
        shouldPurgePendingRequests:
          companyChanged ||
          nextStatus === 'cancelled' ||
          nextStatus === 'completed' ||
          nextStatus === 'draft',
        shouldPurgeRemoveLecturerRequests: lecturerChanged,
        shouldPurgeReminders:
          nextStatus === 'cancelled' ||
          nextStatus === 'completed' ||
          nextStatus === 'draft' ||
          firstStartDateChanged ||
          lecturerChanged,
      }
    },
    { behavior: 'immediate' },
  )
  if (result.shouldPurgePendingRequests) {
    purgeChangeRequestsForScope({ courseId }, db)
  } else if (result.shouldPurgeRemoveLecturerRequests) {
    purgeChangeRequestsForScope({ courseId, requestTypes: ['remove_lecturer'] }, db)
  }
  if (result.shouldPurgeReminders) purgeAccessRemindersForCourses([courseId], db)
  return result.dto
}
