import { randomUUID } from 'node:crypto'
import { and, asc, eq, inArray, isNotNull, isNull, ne } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, courses, courseSessions, courseTemplates, files, users } from '../db/schema'
import type { CourseRow } from '../db/schema'
import { isLecturerRole, isManagementRole } from '../../shared/schemas/common'
import type { ClientBillingStatus, CourseStatus } from '../../shared/schemas/common'
import type { ArchiveCourseInput, CompleteCourseInput } from '../../shared/schemas/courses'
import {
  formatBerlinDate,
  isWithinFreeCancellationWindow,
  nowUtcIso,
  resolveFreeCancellationUntil,
} from '../../shared/utils/dates'
import { purgeAccessRemindersForCourses } from '../utils/audit-file'
import {
  DaoError,
  enqueueEmailInTx,
  enqueueEmailsInTx,
  getActiveManagementEmailsInTx,
  insertAuditLogInTx,
  requireManagement,
} from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'
import { rejectPendingApplicantsJson } from './cascade-cleanup.dao'
import { purgeChangeRequestsForScope } from './change-requests.dao'
import {
  generateCourseCodeInTx,
  loadCourseDtoInTx,
  validateAssignedLecturerInTx,
} from './course-rules.dao'
import type { CourseDto } from './course-rules.dao'

export { enqueueDueAccessReminders, enqueueDueCourseReminders } from './course-reminders.dao'

export function notifyCompanyAndAdminsInTx(
  tx: DbOrTx,
  companyId: string,
  subject: string,
  text: string,
  nowIso: string,
): void {
  const company = tx
    .select({ contactEmail: companies.contactEmail })
    .from(companies)
    .where(eq(companies.id, companyId))
    .get()
  const managementEmails = getActiveManagementEmailsInTx(tx)
  enqueueEmailsInTx(
    tx,
    company ? [company.contactEmail, ...managementEmails] : managementEmails,
    subject,
    text,
    undefined,
    nowIso,
    { category: 'course', link: '/courses' },
  )
}

export function completeCourse(actor: SessionActor, courseId: string, db?: AppDatabase): CourseDto
export function completeCourse(
  actor: SessionActor,
  courseId: string,
  input: CompleteCourseInput | undefined,
  db?: AppDatabase,
): CourseDto
export function completeCourse(
  actor: SessionActor,
  courseId: string,
  inputOrDb?: CompleteCourseInput | AppDatabase,
  maybeDb?: AppDatabase,
): CourseDto {
  const isDbArg = Boolean(inputOrDb && typeof inputOrDb === 'object' && 'transaction' in inputOrDb)
  const input = isDbArg ? undefined : (inputOrDb as CompleteCourseInput | undefined)
  const db = isDbArg ? (inputOrDb as AppDatabase) : (maybeDb ?? getDb().db)
  const dto = db.transaction(
    (tx) => {
      const existing = tx.select().from(courses).where(eq(courses.id, courseId)).get()
      if (!existing) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')

      const isAllowed =
        isManagementRole(actor.role) ||
        (actor.role === 'company' &&
          Boolean(actor.companyId) &&
          actor.companyId === existing.companyId) ||
        ((isLecturerRole(actor.role) || Boolean(actor.isLecturer)) &&
          actor.id === existing.lecturerId)
      if (!isAllowed) {
        throw new DaoError(
          403,
          'FORBIDDEN',
          'Only management, the owning company, or the assigned lecturer can mark this course as completed',
        )
      }
      if (existing.archivedAt) {
        throw new DaoError(409, 'COURSE_ARCHIVED', 'Archived courses cannot be marked as completed')
      }
      if (existing.status !== 'assigned') {
        throw new DaoError(
          409,
          'INVALID_STATUS',
          'Only assigned courses can be marked as completed',
        )
      }

      const nowIso = nowUtcIso()
      const deliveryNote =
        input?.deliveryNote !== undefined ? input.deliveryNote.trim() : existing.deliveryNote
      const updated = tx
        .update(courses)
        .set({ status: 'completed', completedAt: nowIso, deliveryNote, updatedAt: nowIso })
        .where(eq(courses.id, existing.id))
        .returning()
        .get()

      const noteLine = deliveryNote ? `\nÜbergabevermerk: ${deliveryNote}` : ''
      notifyCompanyAndAdminsInTx(
        tx,
        existing.companyId,
        `[Luminovia] Kurs abgeschlossen: ${existing.title} (${existing.courseCode})`,
        `Der Kurs "${existing.title}" (${existing.courseCode}) wurde von ${actor.name} (${actor.email}) als abgeschlossen markiert.\nZeitraum: ${existing.firstStartDate} bis ${existing.lastEndDate} (${existing.totalDays} Tage).${noteLine}`,
        nowIso,
      )
      const subIds = [
        ...new Set(
          tx
            .select({ lecturerId: courseSessions.lecturerId })
            .from(courseSessions)
            .where(eq(courseSessions.courseId, existing.id))
            .all()
            .map((s) => s.lecturerId)
            .filter((id): id is string => Boolean(id && id !== actor.id)),
        ),
      ]
      const notifyLecIds = [
        ...new Set([
          ...(existing.lecturerId && existing.lecturerId !== actor.id ? [existing.lecturerId] : []),
          ...subIds,
        ]),
      ]
      if (notifyLecIds.length > 0) {
        const lecs = tx
          .select({ email: users.email, isActive: users.isActive })
          .from(users)
          .where(inArray(users.id, notifyLecIds))
          .all()
        enqueueEmailsInTx(
          tx,
          lecs.filter((l) => l.isActive).map((l) => l.email),
          `[Luminovia] Kurs abgeschlossen: ${existing.title} (${existing.courseCode})`,
          `Der Kurs "${existing.title}" (${existing.courseCode}) wurde von ${actor.name} als abgeschlossen markiert.${noteLine}`,
          undefined,
          nowIso,
          { category: 'course', link: '/courses' },
        )
      }
      insertAuditLogInTx(tx, {
        actor,
        action: 'course.completed',
        entityType: 'course',
        entityId: existing.id,
        summary: `Marked course ${existing.courseCode} as completed`,
        details: {
          previousStatus: existing.status,
          nextStatus: 'completed',
          completedBy: actor.role,
          hasDeliveryNote: Boolean(deliveryNote),
        },
        nowIso,
      })
      return loadCourseDtoInTx(tx, actor, existing.id, updated)
    },
    { behavior: 'immediate' },
  )
  purgeChangeRequestsForScope({ courseId }, db)
  purgeAccessRemindersForCourses([courseId], db)
  return dto
}

export function archiveCourse(
  actor: SessionActor,
  courseId: string,
  input: ArchiveCourseInput,
  db: AppDatabase = getDb().db,
): CourseDto {
  if (!isManagementRole(actor.role)) {
    throw new DaoError(403, 'FORBIDDEN', 'Only management can archive or cancel courses')
  }
  const result = db.transaction(
    (tx) => {
      const existing = tx.select().from(courses).where(eq(courses.id, courseId)).get()
      if (!existing) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')

      const nowIso = nowUtcIso()
      const todayBerlin = formatBerlinDate(new Date(nowIso))
      let nextStatus: CourseStatus = existing.status
      let nextCancellationBilling = existing.cancellationBilling
      let nextArchivedAt = existing.archivedAt

      if (input.stornoMode) {
        if (existing.status === 'completed') {
          throw new DaoError(
            409,
            'INVALID_STATUS',
            'Completed courses cannot be cancelled via storno',
          )
        }
        nextStatus = 'cancelled'
        nextCancellationBilling = input.stornoMode
      }
      if (input.archived === true) {
        nextArchivedAt = existing.archivedAt ?? nowIso
      } else if (input.archived === false) {
        nextArchivedAt = null
        if (existing.archivedAt && nextStatus === 'assigned' && existing.lecturerId) {
          const curSessions = tx
            .select()
            .from(courseSessions)
            .where(eq(courseSessions.courseId, existing.id))
            .all()
          const primarySessions = curSessions.filter(
            (s) => !s.lecturerId || s.lecturerId === existing.lecturerId,
          )
          validateAssignedLecturerInTx(tx, {
            companyId: existing.companyId,
            lecturerId: existing.lecturerId,
            checkBlock: true,
            checkOverlap: true,
            sessions: primarySessions,
            excludeCourseId: existing.id,
            notFoundMessage: 'Assigned lecturer not found or inactive',
            blockMessage: 'Assigned lecturer is blocked by this company',
          })
          const subIds = [
            ...new Set(
              curSessions
                .map((s) => s.lecturerId)
                .filter((id): id is string => Boolean(id && id !== existing.lecturerId)),
            ),
          ]
          for (const subId of subIds) {
            validateAssignedLecturerInTx(tx, {
              companyId: existing.companyId,
              lecturerId: subId,
              checkBlock: true,
              checkOverlap: true,
              sessions: curSessions.filter((s) => s.lecturerId === subId),
              excludeCourseId: existing.id,
              notFoundMessage: 'Substitute lecturer not found or inactive',
              blockMessage: 'Substitute lecturer is blocked by this company',
            })
          }
        }
      }

      const cancellingNow = nextStatus === 'cancelled' && existing.status !== 'cancelled'
      const prevSubIds = cancellingNow
        ? tx
            .select({ lecturerId: courseSessions.lecturerId })
            .from(courseSessions)
            .where(eq(courseSessions.courseId, existing.id))
            .all()
            .map((s) => s.lecturerId)
            .filter((id): id is string => Boolean(id))
        : []
      const prevAffectedLecIds = cancellingNow
        ? [...new Set([...(existing.lecturerId ? [existing.lecturerId] : []), ...prevSubIds])]
        : []

      const updated = tx
        .update(courses)
        .set({
          status: nextStatus,
          cancellationBilling: nextCancellationBilling,
          archivedAt: nextArchivedAt,
          ...(cancellingNow
            ? {
                lecturerId: null,
                lecturerFeeCents: 0,
                payoutSplitsJson: '[]',
                applicantsJson: rejectPendingApplicantsJson(existing.applicantsJson, null),
                termsConfirmedAt: null,
                reminderSentAt: null,
                startNotificationSentAt: null,
              }
            : {}),
          ...(input.stornoMode === 'no_fee'
            ? {
                clientBillingStatus: 'unbilled',
                clientInvoicedAt: null,
                clientPaidAt: null,
              }
            : {}),
          updatedAt: nowIso,
        })
        .where(eq(courses.id, existing.id))
        .returning()
        .get()

      if (cancellingNow) {
        tx.update(courseSessions)
          .set({ lecturerId: null })
          .where(eq(courseSessions.courseId, existing.id))
          .run()
        const billLabel = input.stornoMode === 'billable' ? 'abrechenbar' : 'kostenfrei'
        const withinWindow = isWithinFreeCancellationWindow(
          existing.firstStartDate,
          existing.freeCancellationUntil,
          todayBerlin,
        )
        const cancelMsg = `Der Kurs "${existing.title}" (${existing.courseCode}) wurde von ${actor.name} als storniert (${billLabel}) markiert.${input.reason ? `\nGrund: ${input.reason}` : ''}\nStornofrist eingehalten: ${withinWindow ? 'Ja' : 'Nein'}.`
        notifyCompanyAndAdminsInTx(
          tx,
          existing.companyId,
          `[Luminovia] Kurs storniert (${billLabel}): ${existing.title} (${existing.courseCode})`,
          cancelMsg,
          nowIso,
        )
        if (prevAffectedLecIds.length > 0) {
          const lecs = tx
            .select({ email: users.email, isActive: users.isActive })
            .from(users)
            .where(inArray(users.id, prevAffectedLecIds))
            .all()
          enqueueEmailsInTx(
            tx,
            lecs.filter((l) => l.isActive).map((l) => l.email),
            `[Luminovia] Kurs storniert: ${existing.title} (${existing.courseCode})`,
            cancelMsg,
            undefined,
            nowIso,
            { category: 'course', link: '/courses' },
          )
        }
      }

      insertAuditLogInTx(tx, {
        actor,
        action: input.stornoMode
          ? 'course.storno'
          : input.archived === false
            ? 'course.restored'
            : 'course.archived',
        entityType: 'course',
        entityId: existing.id,
        summary: input.stornoMode
          ? `Cancelled course ${existing.courseCode} (${input.stornoMode})`
          : input.archived === false
            ? `Restored archived course ${existing.courseCode}`
            : `Archived course ${existing.courseCode}`,
        details: {
          previousStatus: existing.status,
          nextStatus,
          cancellationBilling: nextCancellationBilling,
          archivedAt: nextArchivedAt,
          reason: input.reason || '',
        },
        nowIso,
      })

      return {
        dto: loadCourseDtoInTx(tx, actor, existing.id, updated),
        shouldPurge: cancellingNow || Boolean(input.archived),
      }
    },
    { behavior: 'immediate' },
  )
  if (result.shouldPurge) {
    purgeChangeRequestsForScope({ courseId: courseId }, db)
    purgeAccessRemindersForCourses([courseId], db)
  }
  return result.dto
}

export function cloneCourse(
  actor: SessionActor,
  courseId: string,
  db: AppDatabase = getDb().db,
): CourseDto {
  if (isLecturerRole(actor.role)) {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot clone courses')
  }
  return db.transaction(
    (tx) => {
      const source = tx.select().from(courses).where(eq(courses.id, courseId)).get()
      if (!source) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
      if (actor.role === 'company' && source.companyId !== actor.companyId) {
        throw new DaoError(403, 'FORBIDDEN', 'You can only clone your own company courses')
      }

      const sourceSessions = tx
        .select()
        .from(courseSessions)
        .where(eq(courseSessions.courseId, source.id))
        .orderBy(asc(courseSessions.sortOrder), asc(courseSessions.startDate))
        .all()

      const nowIso = nowUtcIso()
      const newId = randomUUID()
      const courseCode = generateCourseCodeInTx(tx)
      const cloned = tx
        .insert(courses)
        .values({
          id: newId,
          courseCode,
          companyId: source.companyId,
          lecturerId: null,
          templateId: source.templateId,
          title: `${source.title} (Kopie)`.slice(0, 200),
          description: source.description,
          className: source.className,
          labelsJson: source.labelsJson,
          currency: source.currency,
          claimMode: source.claimMode,
          applicantsJson: '[]',
          status: 'draft',
          requiresExam: source.requiresExam,
          requiresCertification: source.requiresCertification,
          accessType: source.accessType,
          credentialsProvided: false,
          meetingLink: source.meetingLink,
          companyPriceCents: source.companyPriceCents,
          lecturerPayoutMode: source.lecturerPayoutMode,
          lecturerPayoutValue: source.lecturerPayoutValue,
          seniorLecturerPayoutValue: source.seniorLecturerPayoutValue,
          lecturerFeeCents: 0,
          payoutSplitsJson: '[]',
          clientBillingStatus: 'unbilled',
          clientInvoicedAt: null,
          clientPaidAt: null,
          freeCancellationUntil: resolveFreeCancellationUntil(
            source.firstStartDate,
            source.freeCancellationUntil && source.freeCancellationUntil <= source.firstStartDate
              ? source.freeCancellationUntil
              : null,
          ),
          cancellationBilling: 'none',
          deliveryNote: '',
          completedAt: null,
          archivedAt: null,
          internalNotes: isManagementRole(actor.role) ? source.internalNotes : '',
          firstStartDate: source.firstStartDate,
          lastEndDate: source.lastEndDate,
          totalDays: source.totalDays,
          termsConfirmedAt: null,
          reminderSentAt: null,
          startNotificationSentAt: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .returning()
        .get()

      if (sourceSessions.length > 0) {
        tx.insert(courseSessions)
          .values(
            sourceSessions.map((s, idx) => ({
              id: randomUUID(),
              courseId: newId,
              lecturerId: null,
              startDate: s.startDate,
              endDate: s.endDate,
              startTime: s.startTime,
              endTime: s.endTime,
              label: s.label,
              sortOrder: idx,
            })),
          )
          .run()
      }

      insertAuditLogInTx(tx, {
        actor,
        action: 'course.cloned',
        entityType: 'course',
        entityId: newId,
        summary: `Cloned ${source.courseCode} as draft ${courseCode}`,
        details: { sourceCourseId: source.id, sourceCourseCode: source.courseCode },
        nowIso,
      })

      return loadCourseDtoInTx(tx, actor, newId, cloned)
    },
    { behavior: 'immediate' },
  )
}

export function saveCourseAsTemplate(
  actor: SessionActor,
  courseId: string,
  db: AppDatabase = getDb().db,
): { id: string; title: string } {
  if (isLecturerRole(actor.role)) {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot save course templates')
  }
  return db.transaction(
    (tx) => {
      const course = tx.select().from(courses).where(eq(courses.id, courseId)).get()
      if (!course) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
      if (actor.role === 'company' && course.companyId !== actor.companyId) {
        throw new DaoError(403, 'FORBIDDEN', 'You can only save templates for your own courses')
      }
      const sessions = tx
        .select()
        .from(courseSessions)
        .where(eq(courseSessions.courseId, course.id))
        .orderBy(asc(courseSessions.sortOrder), asc(courseSessions.startDate))
        .all()
      const nowIso = nowUtcIso()
      const id = randomUUID()
      // Preserve management-only payout overrides & internalNotes directly from DB even when invoked by company.
      tx.insert(courseTemplates)
        .values({
          id,
          companyId: course.companyId,
          createdByUserId: actor.id,
          title: course.title,
          description: course.description,
          className: course.className,
          labelsJson: course.labelsJson,
          currency: course.currency,
          claimMode: course.claimMode,
          requiresExam: course.requiresExam,
          requiresCertification: course.requiresCertification,
          accessType: course.accessType,
          credentialsProvided: course.credentialsProvided,
          meetingLink: course.meetingLink,
          companyPriceCents: course.companyPriceCents,
          lecturerPayoutOverrideMode: course.lecturerPayoutMode,
          lecturerPayoutOverrideValue: course.lecturerPayoutValue,
          seniorLecturerPayoutOverrideValue: course.seniorLecturerPayoutValue,
          defaultSessionsJson: JSON.stringify(
            sessions.map((s) => ({
              startDate: s.startDate,
              endDate: s.endDate,
              startTime: s.startTime,
              endTime: s.endTime,
              label: s.label,
            })),
          ),
          internalNotes: course.internalNotes,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run()
      if (!course.templateId) {
        tx.update(courses)
          .set({ templateId: id, updatedAt: nowIso })
          .where(eq(courses.id, course.id))
          .run()
      }

      insertAuditLogInTx(tx, {
        actor,
        action: 'template.created_from_course',
        entityType: 'template',
        entityId: id,
        summary: `Saved course ${course.courseCode} as template "${course.title}"`,
        details: { sourceCourseId: course.id },
        nowIso,
      })
      return { id, title: course.title }
    },
    { behavior: 'immediate' },
  )
}

function assertCanDeleteCourse(actor: SessionActor, course: CourseRow): void {
  if (actor.role === 'manager' && course.status !== 'draft') {
    throw new DaoError(
      403,
      'FORBIDDEN',
      'Bereits veröffentlichte Kurse dürfen nur von Administratoren gelöscht werden.',
    )
  }
  if (actor.role === 'company') {
    if (course.companyId !== actor.companyId) {
      throw new DaoError(403, 'FORBIDDEN', 'You can only delete your own company courses')
    }
    if (course.status !== 'draft') {
      throw new DaoError(
        409,
        'POST_PUBLISH_LOCKED',
        'Published or assigned courses cannot be deleted directly; please submit a cancellation change request.',
      )
    }
  }
}

function deleteCourseRecordsInTx(
  tx: DbOrTx,
  actor: SessionActor,
  courseList: CourseRow[],
  nowIso: string,
): string[] {
  const courseIds = courseList.map((c) => c.id)
  if (courseIds.length === 0) return []

  const companyIds = [...new Set(courseList.map((c) => c.companyId))]
  const companyMap = new Map(
    tx
      .select({ id: companies.id, name: companies.name, contactEmail: companies.contactEmail })
      .from(companies)
      .where(inArray(companies.id, companyIds))
      .all()
      .map((c) => [c.id, c]),
  )
  const subRows = tx
    .select({ courseId: courseSessions.courseId, lecturerId: courseSessions.lecturerId })
    .from(courseSessions)
    .where(inArray(courseSessions.courseId, courseIds))
    .all()
  const subsByCourse = new Map<string, Set<string>>()
  const lecturerIdSet = new Set<string>(
    courseList.map((c) => c.lecturerId).filter((id): id is string => Boolean(id)),
  )
  for (const s of subRows) {
    if (!s.lecturerId) continue
    lecturerIdSet.add(s.lecturerId)
    const set = subsByCourse.get(s.courseId) ?? new Set<string>()
    set.add(s.lecturerId)
    subsByCourse.set(s.courseId, set)
  }
  const lecturerIds = [...lecturerIdSet]
  const lecturerMap = new Map(
    lecturerIds.length > 0
      ? tx
          .select({ id: users.id, email: users.email, name: users.name, isActive: users.isActive })
          .from(users)
          .where(inArray(users.id, lecturerIds))
          .all()
          .map((u) => [u.id, u])
      : [],
  )
  const managementEmails = getActiveManagementEmailsInTx(tx)

  for (const course of courseList) {
    if (course.status === 'assigned' || course.status === 'published') {
      const company = companyMap.get(course.companyId)
      const recipientSet = new Set<string>(managementEmails)
      if (company?.contactEmail) recipientSet.add(company.contactEmail)
      const courseLecIds = new Set<string>([
        ...(course.lecturerId ? [course.lecturerId] : []),
        ...(subsByCourse.get(course.id) ?? []),
      ])
      for (const lid of courseLecIds) {
        const u = lecturerMap.get(lid)
        if (u?.isActive) recipientSet.add(u.email)
      }
      if (recipientSet.size > 0) {
        enqueueEmailsInTx(
          tx,
          [...recipientSet],
          `[Luminovia] Kurs gelöscht: ${course.title} (${course.courseCode})`,
          `Der Kurs "${course.title}" (${course.courseCode}) bei ${company?.name ?? course.companyId} (${course.firstStartDate} bis ${course.lastEndDate}) wurde von ${actor.name} (${actor.email}) gelöscht.`,
          undefined,
          nowIso,
          { category: 'course', link: '/courses' },
        )
      }
    }
  }

  tx.update(files)
    .set({ courseId: null, companyId: null })
    .where(and(inArray(files.courseId, courseIds), ne(files.category, 'material')))
    .run()
  tx.update(files)
    .set({ courseId: null })
    .where(
      and(
        inArray(files.courseId, courseIds),
        eq(files.category, 'material'),
        isNotNull(files.templateId),
      ),
    )
    .run()

  const exclusiveMats = tx
    .select({ id: files.id, storedName: files.storedName })
    .from(files)
    .where(
      and(
        inArray(files.courseId, courseIds),
        eq(files.category, 'material'),
        isNull(files.templateId),
      ),
    )
    .all()
  const storedFileNames = exclusiveMats.map((f) => f.storedName)
  if (exclusiveMats.length > 0) {
    tx.delete(files)
      .where(
        inArray(
          files.id,
          exclusiveMats.map((f) => f.id),
        ),
      )
      .run()
  }
  tx.delete(courses).where(inArray(courses.id, courseIds)).run()

  for (const course of courseList) {
    insertAuditLogInTx(tx, {
      actor,
      action: 'course.deleted',
      entityType: 'course',
      entityId: course.id,
      summary: `Deleted course ${course.courseCode}: ${course.title}`,
      details: {
        status: course.status,
        companyId: course.companyId,
        bulk: courseList.length > 1,
      },
      nowIso,
    })
  }
  return storedFileNames
}

export function deleteCourse(
  actor: SessionActor,
  courseId: string,
  db: AppDatabase = getDb().db,
): { deleted: true; id: string; storedFileNames: string[] } {
  if (isLecturerRole(actor.role)) {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot delete courses')
  }

  const storedFileNames = db.transaction(
    (tx) => {
      const course = tx.select().from(courses).where(eq(courses.id, courseId)).get()
      if (!course) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
      assertCanDeleteCourse(actor, course)
      return deleteCourseRecordsInTx(tx, actor, [course], nowUtcIso())
    },
    { behavior: 'immediate' },
  )
  purgeChangeRequestsForScope({ courseId }, db)
  purgeAccessRemindersForCourses([courseId], db)
  return { deleted: true as const, id: courseId, storedFileNames }
}

export function deleteCoursesBulk(
  actor: SessionActor,
  ids: readonly string[],
  db: AppDatabase = getDb().db,
): { deleted: true; count: number; ids: string[]; storedFileNames: string[] } {
  if (isLecturerRole(actor.role)) {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot delete courses')
  }
  const uniqueIds = [...new Set(ids.map((id) => id.trim()).filter(Boolean))]
  if (uniqueIds.length === 0) {
    throw new DaoError(400, 'EMPTY_SELECTION', 'At least one course id is required')
  }

  const result = db.transaction(
    (tx) => {
      const rows = tx.select().from(courses).where(inArray(courses.id, uniqueIds)).all()
      if (rows.length !== uniqueIds.length) {
        throw new DaoError(404, 'COURSE_NOT_FOUND', 'One or more selected courses were not found')
      }
      for (const course of rows) assertCanDeleteCourse(actor, course)
      const storedFileNames = deleteCourseRecordsInTx(tx, actor, rows, nowUtcIso())
      return { ids: rows.map((r) => r.id), storedFileNames }
    },
    { behavior: 'immediate' },
  )
  purgeChangeRequestsForScope({ courseIds: result.ids }, db)
  purgeAccessRemindersForCourses(result.ids, db)
  return {
    deleted: true as const,
    count: result.ids.length,
    ids: result.ids,
    storedFileNames: result.storedFileNames,
  }
}

/** 1-click Client AR Billing toggle (unbilled -> invoiced -> paid). Strictly management-only. */
export function updateCourseBillingStatus(
  actor: SessionActor,
  courseId: string,
  status: ClientBillingStatus,
  db: AppDatabase = getDb().db,
): {
  id: string
  courseCode: string
  clientBillingStatus: ClientBillingStatus
  clientInvoicedAt: string | null
  clientPaidAt: string | null
} {
  requireManagement(actor)

  return db.transaction(
    (tx) => {
      const existing = tx.select().from(courses).where(eq(courses.id, courseId)).get()
      if (!existing) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
      const nonBillable =
        existing.status === 'draft' ||
        (existing.status === 'published' && !existing.lecturerId) ||
        (existing.status === 'cancelled' && existing.cancellationBilling !== 'billable')
      if (nonBillable && status !== 'unbilled') {
        throw new DaoError(
          409,
          'NON_BILLABLE_COURSE',
          'Nicht abrechenbare Kurse (Entwurf, unbesetzt oder storniert ohne Berechnung) können nicht als in Rechnung gestellt oder bezahlt markiert werden',
        )
      }
      const nowIso = nowUtcIso()
      const clientInvoicedAt = status === 'unbilled' ? null : (existing.clientInvoicedAt ?? nowIso)
      const clientPaidAt = status === 'paid' ? (existing.clientPaidAt ?? nowIso) : null

      const updated = tx
        .update(courses)
        .set({
          clientBillingStatus: status,
          clientInvoicedAt,
          clientPaidAt,
          updatedAt: nowIso,
        })
        .where(eq(courses.id, courseId))
        .returning()
        .get()
      if (!updated) {
        throw new DaoError(500, 'COURSE_UPDATE_FAILED', 'Failed to update billing status')
      }

      insertAuditLogInTx(tx, {
        actor,
        action: 'course.updated',
        entityType: 'course',
        entityId: courseId,
        summary: `Set client billing status of ${existing.courseCode} to ${status}`,
        details: {
          before: existing.clientBillingStatus,
          after: status,
          clientInvoicedAt,
          clientPaidAt,
        },
        nowIso,
      })

      if (status !== existing.clientBillingStatus) {
        const company = tx
          .select({ name: companies.name, contactEmail: companies.contactEmail })
          .from(companies)
          .where(eq(companies.id, existing.companyId))
          .get()
        if (company) {
          enqueueEmailInTx(tx, {
            to: company.contactEmail,
            subject: `[Luminovia] Abrechnungsstatus: ${existing.courseCode} (${status})`,
            text: `Hallo ${company.name},\n\nder Abrechnungsstatus für den Kurs "${existing.title}" (${existing.courseCode}) wurde auf "${status}" gesetzt.`,
            nowIso,
            category: 'finance',
            link: '/finance',
          })
        }
      }

      return {
        id: updated.id,
        courseCode: updated.courseCode,
        clientBillingStatus: updated.clientBillingStatus,
        clientInvoicedAt: updated.clientInvoicedAt,
        clientPaidAt: updated.clientPaidAt,
      }
    },
    { behavior: 'immediate' },
  )
}
