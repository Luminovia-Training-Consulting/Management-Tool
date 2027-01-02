import { randomUUID } from 'node:crypto'
import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, or } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, courses, courseSessions, courseTemplates, files, users } from '../db/schema'
import type { CourseRow } from '../db/schema'
import { isLecturerRole, isManagementRole } from '../../shared/schemas/common'
import type { CourseStatus } from '../../shared/schemas/common'
import type { ArchiveCourseInput, CompleteCourseInput } from '../../shared/schemas/courses'
import {
  addBerlinDays,
  daysBetweenBerlinDates,
  formatBerlinDate,
  isWithinFreeCancellationWindow,
  nowUtcIso,
} from '../../shared/utils/dates'
import {
  purgeAccessRemindersForCourses,
  readAccessRemindersMap,
  writeAccessRemindersMap,
} from '../utils/audit-file'
import {
  DaoError,
  enqueueEmailInTx,
  enqueueEmailsInTx,
  getActiveManagementEmailsInTx,
  insertAuditLogInTx,
} from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'
import { purgeChangeRequestsForScope } from './change-requests.dao'
import { generateCourseCodeInTx, loadCourseDtoInTx } from './course-rules.dao'
import type { CourseDto } from './course-rules.dao'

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
  return db.transaction(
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
      if (existing.lecturerId && actor.id !== existing.lecturerId) {
        const lec = tx
          .select({ email: users.email, isActive: users.isActive })
          .from(users)
          .where(eq(users.id, existing.lecturerId))
          .get()
        if (lec?.isActive) {
          enqueueEmailInTx(tx, {
            to: lec.email,
            subject: `[Luminovia] Kurs abgeschlossen: ${existing.title} (${existing.courseCode})`,
            text: `Der Kurs "${existing.title}" (${existing.courseCode}) wurde von ${actor.name} als abgeschlossen markiert.${noteLine}`,
            nowIso,
            category: 'course',
            link: '/courses',
          })
        }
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
  return db.transaction(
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
      }

      const updated = tx
        .update(courses)
        .set({
          status: nextStatus,
          cancellationBilling: nextCancellationBilling,
          archivedAt: nextArchivedAt,
          ...(nextStatus === 'cancelled' && existing.status !== 'cancelled'
            ? {
                lecturerId: null,
                lecturerFeeCents: 0,
                payoutSplitsJson: '[]',
                termsConfirmedAt: null,
              }
            : {}),
          updatedAt: nowIso,
        })
        .where(eq(courses.id, existing.id))
        .returning()
        .get()

      if (nextStatus === 'cancelled' && existing.status !== 'cancelled') {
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
        notifyCompanyAndAdminsInTx(
          tx,
          existing.companyId,
          `[Luminovia] Kurs storniert (${billLabel}): ${existing.title} (${existing.courseCode})`,
          `Der Kurs "${existing.title}" (${existing.courseCode}) wurde von ${actor.name} als storniert (${billLabel}) markiert.${input.reason ? `\nGrund: ${input.reason}` : ''}\nStornofrist eingehalten: ${withinWindow ? 'Ja' : 'Nein'}.`,
          nowIso,
        )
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

      return loadCourseDtoInTx(tx, actor, existing.id, updated)
    },
    { behavior: 'immediate' },
  )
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
          freeCancellationUntil: source.freeCancellationUntil,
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
  const lecturerIds = [
    ...new Set(courseList.map((c) => c.lecturerId).filter((id): id is string => Boolean(id))),
  ]
  const lecturerMap = new Map(
    lecturerIds.length > 0
      ? tx
          .select({ id: users.id, email: users.email, name: users.name })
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
      const assignedLecturer = course.lecturerId ? lecturerMap.get(course.lecturerId) : undefined
      const recipients: string[] = [...managementEmails]
      if (company?.contactEmail) recipients.push(company.contactEmail)
      if (assignedLecturer) recipients.push(assignedLecturer.email)
      if (recipients.length > 0) {
        enqueueEmailsInTx(
          tx,
          recipients,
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
    .set({ courseId: null })
    .where(and(inArray(files.courseId, courseIds), isNotNull(files.templateId)))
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

export function enqueueDueCourseReminders(
  nowIso = nowUtcIso(),
  db: AppDatabase = getDb().db,
): { enqueued: number; courseIds: string[] } {
  const todayBerlin = formatBerlinDate(new Date(nowIso))
  const windowEndBerlin = addBerlinDays(todayBerlin, 7)

  return db.transaction(
    (tx) => {
      const candidates = tx
        .select()
        .from(courses)
        .where(
          and(
            eq(courses.status, 'assigned'),
            isNull(courses.archivedAt),
            isNotNull(courses.lecturerId),
            gte(courses.firstStartDate, todayBerlin),
            lte(courses.firstStartDate, windowEndBerlin),
            or(
              isNull(courses.reminderSentAt),
              and(eq(courses.firstStartDate, todayBerlin), isNull(courses.startNotificationSentAt)),
            ),
          ),
        )
        .all()
      if (candidates.length === 0) return { enqueued: 0, courseIds: [] }

      const lecturerIds = [
        ...new Set(candidates.map((c) => c.lecturerId).filter((id): id is string => Boolean(id))),
      ]
      const lecturersById = new Map(
        tx
          .select({ id: users.id, email: users.email, name: users.name, isActive: users.isActive })
          .from(users)
          .where(inArray(users.id, lecturerIds))
          .all()
          .map((u) => [u.id, u]),
      )

      const enqueuedCourseIds: string[] = []
      for (const course of candidates) {
        const daysUntil = daysBetweenBerlinDates(todayBerlin, course.firstStartDate)
        if (daysUntil < 0 || daysUntil > 7 || !course.lecturerId) continue
        const lecturer = lecturersById.get(course.lecturerId)
        if (!lecturer || !lecturer.isActive) continue

        const accessInfo =
          course.accessType === 'meeting_link'
            ? `Meeting-Link: ${course.meetingLink ?? 'Noch nicht hinterlegt'}`
            : course.credentialsProvided
              ? 'Zugangsdaten werden durch das Unternehmen bereitgestellt.'
              : 'Zugangsdaten sind noch offen — bitte rechtzeitig prüfen.'

        if (daysUntil >= 1 && daysUntil <= 7 && !course.reminderSentAt) {
          enqueueEmailInTx(tx, {
            to: lecturer.email,
            subject: `[Luminovia] Erinnerung: Kurs startet in ${daysUntil} Tag(en) – ${course.title} (${course.courseCode})`,
            text: `Hallo ${lecturer.name},\n\ndies ist Ihre Erinnerung für den bevorstehenden Kurs:\n\nKurs: ${course.title} (${course.courseCode})\nZeitraum: ${course.firstStartDate} bis ${course.lastEndDate} (${course.totalDays} Tage)\nZugang: ${accessInfo}\n\nBitte prüfen Sie, ob alle Kursunterlagen und Materialien vorbereitet sind. Fertige Skripte und Unterlagen können Sie direkt auf der Plattform unter /materials oder in der Kursansicht hochladen.\n\nVielen Dank und viel Erfolg!`,
            nowIso,
            category: 'course',
            link: '/materials',
          })
          tx.update(courses)
            .set({ reminderSentAt: nowIso, updatedAt: nowIso })
            .where(eq(courses.id, course.id))
            .run()
          insertAuditLogInTx(tx, {
            actor: { id: null, email: 'scheduler@luminovia.system', role: 'system' },
            action: 'course.reminder_enqueued',
            entityType: 'course',
            entityId: course.id,
            summary: `Queued 7-day reminder for ${course.courseCode} to ${lecturer.email}`,
            details: { daysUntil, recipient: lecturer.email },
            nowIso,
          })
          enqueuedCourseIds.push(course.id)
        } else if (daysUntil === 0 && !course.startNotificationSentAt) {
          enqueueEmailInTx(tx, {
            to: lecturer.email,
            subject: `[Luminovia] Kursstart heute: ${course.title} (${course.courseCode})`,
            text: `Hallo ${lecturer.name},\n\nIhr Kurs startet heute:\n\nKurs: ${course.title} (${course.courseCode})\nZeitraum: ${course.firstStartDate} bis ${course.lastEndDate} (${course.totalDays} Tage)\nZugang: ${accessInfo}\n\nViel Erfolg bei der Durchführung!`,
            nowIso,
            category: 'course',
            link: '/courses',
          })
          tx.update(courses)
            .set({
              reminderSentAt: course.reminderSentAt ?? nowIso,
              startNotificationSentAt: nowIso,
              updatedAt: nowIso,
            })
            .where(eq(courses.id, course.id))
            .run()
          insertAuditLogInTx(tx, {
            actor: { id: null, email: 'scheduler@luminovia.system', role: 'system' },
            action: 'course.start_notification_enqueued',
            entityType: 'course',
            entityId: course.id,
            summary: `Queued start-day email for ${course.courseCode} to ${lecturer.email}`,
            details: {
              lecturerId: course.lecturerId,
              firstStartDate: course.firstStartDate,
              recipient: lecturer.email,
            },
            nowIso,
          })
          enqueuedCourseIds.push(course.id)
        }
      }
      return { enqueued: enqueuedCourseIds.length, courseIds: enqueuedCourseIds }
    },
    { behavior: 'immediate' },
  )
}

export function enqueueDueAccessReminders(
  nowIso = nowUtcIso(),
  db: AppDatabase = getDb().db,
): { enqueued: number; courseIds: string[] } {
  const todayBerlin = formatBerlinDate(new Date(nowIso))
  const windowEndBerlin = addBerlinDays(todayBerlin, 3)
  const ramMap = readAccessRemindersMap(db)
  let mapDirty = false

  for (const [courseId, record] of ramMap.entries()) {
    if (record.firstStartDate < todayBerlin) {
      ramMap.delete(courseId)
      mapDirty = true
    }
  }

  const windowCourses = db
    .select({
      id: courses.id,
      courseCode: courses.courseCode,
      title: courses.title,
      companyId: courses.companyId,
      lecturerId: courses.lecturerId,
      accessType: courses.accessType,
      credentialsProvided: courses.credentialsProvided,
      meetingLink: courses.meetingLink,
      firstStartDate: courses.firstStartDate,
      lastEndDate: courses.lastEndDate,
    })
    .from(courses)
    .where(
      and(
        eq(courses.status, 'assigned'),
        isNull(courses.archivedAt),
        gte(courses.firstStartDate, todayBerlin),
        lte(courses.firstStartDate, windowEndBerlin),
      ),
    )
    .all()

  const windowIds = new Set(windowCourses.map((c) => c.id))
  const missingByCourseId = new Map<string, (typeof windowCourses)[number]>()
  for (const c of windowCourses) {
    const missing =
      (c.accessType === 'company_credentials' && !c.credentialsProvided) ||
      (c.accessType === 'meeting_link' && !c.meetingLink?.trim())
    if (missing) {
      missingByCourseId.set(c.id, c)
    } else if (ramMap.delete(c.id)) {
      mapDirty = true
    }
  }

  for (const [courseId, record] of ramMap.entries()) {
    if (record.firstStartDate <= windowEndBerlin && !windowIds.has(courseId)) {
      ramMap.delete(courseId)
      mapDirty = true
    }
  }

  const due = [...missingByCourseId.values()].filter(
    (c) => ramMap.get(c.id)?.firstStartDate !== c.firstStartDate,
  )
  if (due.length === 0) {
    if (mapDirty) writeAccessRemindersMap(db, ramMap)
    return { enqueued: 0, courseIds: [] }
  }

  const enqueuedCourseIds = db.transaction(
    (tx) => {
      const compIds = [...new Set(due.map((c) => c.companyId))]
      const compMap = new Map(
        tx
          .select({ id: companies.id, name: companies.name, contactEmail: companies.contactEmail })
          .from(companies)
          .where(inArray(companies.id, compIds))
          .all()
          .map((c) => [c.id, c]),
      )
      const lecIds = [
        ...new Set(due.map((c) => c.lecturerId).filter((id): id is string => Boolean(id))),
      ]
      const lecMap = new Map(
        lecIds.length > 0
          ? tx
              .select({ id: users.id, name: users.name, email: users.email })
              .from(users)
              .where(inArray(users.id, lecIds))
              .all()
              .map((u) => [u.id, u])
          : [],
      )
      const managementEmails = getActiveManagementEmailsInTx(tx)
      const ids: string[] = []

      for (const c of due) {
        const company = compMap.get(c.companyId)
        const lecturer = c.lecturerId ? lecMap.get(c.lecturerId) : undefined
        const daysUntil = daysBetweenBerlinDates(todayBerlin, c.firstStartDate)
        const missingLabel =
          c.accessType === 'meeting_link'
            ? 'Meeting-Link fehlt noch'
            : 'Unternehmens-Zugangsdaten fehlen noch'
        const recipients = company?.contactEmail
          ? [company.contactEmail, ...managementEmails]
          : managementEmails
        if (recipients.length > 0) {
          enqueueEmailsInTx(
            tx,
            recipients,
            `[Luminovia] Zugangsdaten fehlen (Start in ${daysUntil} Tag(en)): ${c.title} (${c.courseCode})`,
            `Für den bevorstehenden Kurs "${c.title}" (${c.courseCode}) fehlen noch Zugangsdaten:\n\nStatus: ${missingLabel}\nUnternehmen: ${company?.name ?? c.companyId}\nDozent: ${lecturer?.name ?? 'Zugewiesen'}\nZeitraum: ${c.firstStartDate} bis ${c.lastEndDate}\n\nBitte hinterlegen Sie den Meeting-Link bzw. bestätigen Sie die Übermittlung der Unternehmens-Zugangsdaten direkt in der Kursansicht.`,
            undefined,
            nowIso,
            { category: 'course', link: '/courses' },
          )
        }
        insertAuditLogInTx(tx, {
          actor: { id: null, email: 'scheduler@luminovia.system', role: 'system' },
          action: 'course.access_reminder_enqueued',
          entityType: 'course',
          entityId: c.id,
          summary: `Queued T-${daysUntil} missing-access reminder for ${c.courseCode} (${missingLabel})`,
          details: { daysUntil, accessType: c.accessType, firstStartDate: c.firstStartDate },
          nowIso,
        })
        ids.push(c.id)
      }
      return ids
    },
    { behavior: 'immediate' },
  )

  for (const id of enqueuedCourseIds) {
    const c = missingByCourseId.get(id)!
    ramMap.set(id, {
      courseId: id,
      firstStartDate: c.firstStartDate,
      accessType: c.accessType,
      sentAt: nowIso,
    })
    mapDirty = true
  }
  if (mapDirty) writeAccessRemindersMap(db, ramMap)
  return { enqueued: enqueuedCourseIds.length, courseIds: enqueuedCourseIds }
}
