import { randomUUID } from 'node:crypto'
import { and, eq, gte, inArray, isNotNull } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import {
  auditLogs,
  companies,
  companyLecturerBlocks,
  courses,
  courseSessions,
  files,
  users,
} from '../db/schema'
import type { CompanyRow, CourseRow } from '../db/schema'
import type { ClaimCourseInput, RejectLecturerInput } from '../../shared/schemas/courses'
import type { SessionDateRange } from '../../shared/utils/dates'
import {
  COMPANY_DELETE_MIN_DAYS_BEFORE,
  daysBetweenBerlinDates,
  formatBerlinDate,
  LECTURER_CANCEL_MIN_DAYS_BEFORE,
  nowUtcIso,
} from '../../shared/utils/dates'
import {
  DaoError,
  enqueueEmailInTx,
  enqueueEmailsInTx,
  getActiveAdminEmailsInTx,
  insertAuditLogInTx,
  safeJsonParse,
} from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'
import {
  hasLecturerOverlapInTx,
  isLecturerBlockedInTx,
  loadCourseDtoInTx,
  resolveCourseLecturerFeeInTx,
} from './courses.dao'
import type { CourseDto } from './courses.dao'

export function validateAssignedLecturerInTx(
  tx: DbOrTx,
  opts: {
    companyId: string
    lecturerId: string
    checkBlock: boolean
    checkOverlap: boolean
    sessions: SessionDateRange[]
    excludeCourseId?: string
    notFoundMessage: string
    blockMessage: string
  },
): void {
  const lec = tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, opts.lecturerId), eq(users.role, 'lecturer'), eq(users.isActive, true)))
    .get()
  if (!lec) throw new DaoError(404, 'LECTURER_NOT_FOUND', opts.notFoundMessage)
  if (opts.checkBlock && isLecturerBlockedInTx(tx, opts.companyId, opts.lecturerId)) {
    throw new DaoError(409, 'LECTURER_BLOCKED', opts.blockMessage)
  }
  if (opts.checkOverlap) {
    const conflict = hasLecturerOverlapInTx(
      tx,
      opts.lecturerId,
      opts.sessions,
      opts.excludeCourseId,
    )
    if (conflict.overlap) {
      throw new DaoError(
        409,
        'CALENDAR_OVERLAP',
        `Lecturer already has an overlapping course (${conflict.conflictingCourseCode ?? ''})`,
      )
    }
  }
}

export function notifyAvailableLecturersInTx(
  tx: DbOrTx,
  course: CourseRow,
  company: CompanyRow,
  sessions: SessionDateRange[],
  nowIso: string,
  excludeLecturerId?: string,
): void {
  const activeLecturers = tx
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(and(eq(users.role, 'lecturer'), eq(users.isActive, true)))
    .all()
  const blockedIds = new Set(
    tx
      .select({ lecturerId: companyLecturerBlocks.lecturerId })
      .from(companyLecturerBlocks)
      .where(eq(companyLecturerBlocks.companyId, course.companyId))
      .all()
      .map((b) => b.lecturerId),
  )
  const eligibleEmails = activeLecturers
    .filter(
      (lec) =>
        lec.id !== excludeLecturerId &&
        !blockedIds.has(lec.id) &&
        !hasLecturerOverlapInTx(tx, lec.id, sessions, course.id).overlap,
    )
    .map((lec) => lec.email)
  if (eligibleEmails.length === 0) return
  enqueueEmailsInTx(
    tx,
    eligibleEmails,
    `[Luminovia] Neuer Kurs verfügbar: ${course.title} (${course.courseCode})`,
    `Ein neuer Kurs wurde im Job Board veröffentlicht:\n\nKurs: ${course.title} (${course.courseCode})\nUnternehmen: ${company.name}\nZeitraum: ${course.firstStartDate} bis ${course.lastEndDate} (${course.totalDays} Tage)\n\nSie können diesen Kurs direkt im Portal übernehmen, da aktuell keine Terminüberschneidung vorliegt.`,
    undefined,
    nowIso,
    { category: 'tender', link: '/board' },
  )
}

function notifyCompanyAndAdminsInTx(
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
  const adminEmails = getActiveAdminEmailsInTx(tx)
  enqueueEmailsInTx(
    tx,
    company ? [company.contactEmail, ...adminEmails] : adminEmails,
    subject,
    text,
    undefined,
    nowIso,
  )
}

export function claimCourse(
  actor: SessionActor,
  courseId: string,
  input: ClaimCourseInput,
  db: AppDatabase = getDb().db,
): CourseDto {
  if (actor.role !== 'lecturer') {
    throw new DaoError(403, 'FORBIDDEN', 'Only lecturers can claim courses from the Job Board')
  }
  if (!input.confirmTerms) {
    throw new DaoError(
      400,
      'TERMS_REQUIRED',
      'You must confirm the course conditions before claiming this course',
    )
  }

  return db.transaction(
    (tx) => {
      const course = tx.select().from(courses).where(eq(courses.id, courseId)).get()
      if (!course) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
      if (course.status !== 'published' || course.lecturerId !== null) {
        throw new DaoError(
          409,
          'COURSE_UNAVAILABLE',
          'This course is no longer available on the Job Board',
        )
      }
      if (isLecturerBlockedInTx(tx, course.companyId, actor.id)) {
        throw new DaoError(403, 'LECTURER_BLOCKED', 'You are not eligible to claim this course')
      }

      const sessions = tx
        .select()
        .from(courseSessions)
        .where(eq(courseSessions.courseId, course.id))
        .all()
      const conflict = hasLecturerOverlapInTx(tx, actor.id, sessions, course.id)
      if (conflict.overlap) {
        throw new DaoError(
          409,
          'CALENDAR_OVERLAP',
          `This course overlaps with your existing course ${conflict.conflictingCourseCode ?? ''} (${conflict.conflictingTitle ?? ''})`,
        )
      }

      const lockedFee = resolveCourseLecturerFeeInTx(tx, {
        companyPriceCents: course.companyPriceCents,
        totalDays: course.totalDays,
        lecturerPayoutMode: course.lecturerPayoutMode,
        lecturerPayoutValue: course.lecturerPayoutValue,
        lecturerId: actor.id,
      })

      const nowIso = nowUtcIso()
      tx.update(courses)
        .set({
          lecturerId: actor.id,
          status: 'assigned',
          lecturerFeeCents: lockedFee,
          termsConfirmedAt: nowIso,
          reminderSentAt: null,
          updatedAt: nowIso,
        })
        .where(eq(courses.id, course.id))
        .run()

      notifyCompanyAndAdminsInTx(
        tx,
        course.companyId,
        `[Luminovia] Kurs übernommen: ${course.title} (${course.courseCode})`,
        `Dozent ${actor.name} (${actor.email}) hat den Kurs "${course.title}" (${course.courseCode}) verbindlich übernommen.\nZeitraum: ${course.firstStartDate} bis ${course.lastEndDate} (${course.totalDays} Tage).`,
        nowIso,
      )
      insertAuditLogInTx(tx, {
        actor,
        action: 'course.claimed',
        entityType: 'course',
        entityId: course.id,
        summary: `Lecturer ${actor.name} claimed course ${course.courseCode}`,
        details: { lockedFeeCents: lockedFee, termsConfirmedAt: nowIso },
        nowIso,
      })
      return loadCourseDtoInTx(tx, actor, course.id)
    },
    { behavior: 'immediate' },
  )
}

export function cancelCourseByLecturer(
  actor: SessionActor,
  courseId: string,
  reason = '',
  db: AppDatabase = getDb().db,
): CourseDto {
  if (actor.role !== 'lecturer') {
    throw new DaoError(403, 'FORBIDDEN', 'Only assigned lecturers can cancel their assignment')
  }

  return db.transaction(
    (tx) => {
      const course = tx.select().from(courses).where(eq(courses.id, courseId)).get()
      if (!course) {
        throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
      }
      if (course.lecturerId !== actor.id) {
        throw new DaoError(403, 'FORBIDDEN', 'You are not assigned to this course')
      }
      if (course.status !== 'assigned') {
        throw new DaoError(409, 'INVALID_STATUS', 'Only assigned courses can be cancelled')
      }

      const daysUntilStart = daysBetweenBerlinDates(formatBerlinDate(), course.firstStartDate)
      if (daysUntilStart < LECTURER_CANCEL_MIN_DAYS_BEFORE) {
        throw new DaoError(
          409,
          'CANCEL_DEADLINE_PASSED',
          `Courses can only be cancelled at least ${LECTURER_CANCEL_MIN_DAYS_BEFORE} days before start (${daysUntilStart} days remaining)`,
        )
      }

      const nowIso = nowUtcIso()
      tx.update(courses)
        .set({
          lecturerId: null,
          status: 'published',
          termsConfirmedAt: null,
          reminderSentAt: null,
          updatedAt: nowIso,
        })
        .where(eq(courses.id, course.id))
        .run()

      notifyCompanyAndAdminsInTx(
        tx,
        course.companyId,
        `[Luminovia] Dozenten-Absage: ${course.title} (${course.courseCode})`,
        `Dozent ${actor.name} (${actor.email}) hat den Kurs "${course.title}" (${course.courseCode}) abgesagt.\nGrund: ${reason.trim() || 'Nicht angegeben'}\nDer Kurs wurde automatisch wieder im Job Board veröffentlicht.`,
        nowIso,
      )
      const companyRow = tx.select().from(companies).where(eq(companies.id, course.companyId)).get()
      if (companyRow) {
        const sessionRows = tx
          .select({
            startDate: courseSessions.startDate,
            endDate: courseSessions.endDate,
            startTime: courseSessions.startTime,
            endTime: courseSessions.endTime,
          })
          .from(courseSessions)
          .where(eq(courseSessions.courseId, course.id))
          .all()
        notifyAvailableLecturersInTx(
          tx,
          { ...course, status: 'published', lecturerId: null },
          companyRow,
          sessionRows,
          nowIso,
          actor.id,
        )
      }
      insertAuditLogInTx(tx, {
        actor,
        action: 'course.cancelled_by_lecturer',
        entityType: 'course',
        entityId: course.id,
        summary: `Lecturer ${actor.name} cancelled course ${course.courseCode}`,
        details: { reason: reason.trim(), daysUntilStart },
        nowIso,
      })
      return loadCourseDtoInTx(tx, actor, course.id)
    },
    { behavior: 'immediate' },
  )
}

export function completeCourse(
  actor: SessionActor,
  courseId: string,
  db: AppDatabase = getDb().db,
): CourseDto {
  return db.transaction(
    (tx) => {
      const existing = tx.select().from(courses).where(eq(courses.id, courseId)).get()
      if (!existing) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')

      const isAllowed =
        actor.role === 'admin' ||
        (actor.role === 'company' &&
          Boolean(actor.companyId) &&
          actor.companyId === existing.companyId) ||
        (actor.role === 'lecturer' && actor.id === existing.lecturerId)
      if (!isAllowed) {
        throw new DaoError(
          403,
          'FORBIDDEN',
          'Only admins, the owning company, or the assigned lecturer can mark this course as completed',
        )
      }
      if (existing.status !== 'assigned') {
        throw new DaoError(
          409,
          'INVALID_STATUS',
          'Only assigned courses can be marked as completed',
        )
      }

      const nowIso = nowUtcIso()
      tx.update(courses)
        .set({ status: 'completed', updatedAt: nowIso })
        .where(eq(courses.id, existing.id))
        .run()

      notifyCompanyAndAdminsInTx(
        tx,
        existing.companyId,
        `[Luminovia] Kurs abgeschlossen: ${existing.title} (${existing.courseCode})`,
        `Der Kurs "${existing.title}" (${existing.courseCode}) wurde von ${actor.name} (${actor.email}) als abgeschlossen markiert.\nZeitraum: ${existing.firstStartDate} bis ${existing.lastEndDate} (${existing.totalDays} Tage).`,
        nowIso,
      )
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
        },
        nowIso,
      })
      return loadCourseDtoInTx(tx, actor, existing.id)
    },
    { behavior: 'immediate' },
  )
}

export function rejectLecturerFromCourse(
  actor: SessionActor,
  courseId: string,
  input: RejectLecturerInput,
  db: AppDatabase = getDb().db,
): CourseDto {
  if (actor.role === 'lecturer') {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot reject other lecturers')
  }

  return db.transaction(
    (tx) => {
      const course = tx.select().from(courses).where(eq(courses.id, courseId)).get()
      if (!course) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
      if (actor.role === 'company' && course.companyId !== actor.companyId) {
        throw new DaoError(403, 'FORBIDDEN', 'You can only manage lecturers on your own courses')
      }
      if (!course.lecturerId) {
        throw new DaoError(409, 'NO_LECTURER_ASSIGNED', 'No lecturer is assigned to this course')
      }

      const rejectedLecturerId = course.lecturerId
      const rejectedLecturer = tx
        .select({ id: users.id, name: users.name, email: users.email })
        .from(users)
        .where(eq(users.id, rejectedLecturerId))
        .get()
      const company = tx
        .select({ name: companies.name })
        .from(companies)
        .where(eq(companies.id, course.companyId))
        .get()
      const nowIso = nowUtcIso()
      const reason = input.reason.trim()
      tx.update(courses)
        .set({
          lecturerId: null,
          status: 'published',
          termsConfirmedAt: null,
          reminderSentAt: null,
          updatedAt: nowIso,
        })
        .where(eq(courses.id, course.id))
        .run()
      let newlyBlocked = false
      if (input.blockLecturer && !isLecturerBlockedInTx(tx, course.companyId, rejectedLecturerId)) {
        tx.insert(companyLecturerBlocks)
          .values({
            id: randomUUID(),
            companyId: course.companyId,
            lecturerId: rejectedLecturerId,
            reason,
            createdByUserId: actor.id,
            createdAt: nowIso,
          })
          .onConflictDoNothing()
          .run()
        newlyBlocked = true
      }
      enqueueEmailsInTx(
        tx,
        getActiveAdminEmailsInTx(tx),
        newlyBlocked
          ? `[Luminovia] Dozent abgelehnt & gesperrt: ${rejectedLecturer?.name ?? rejectedLecturerId}`
          : `[Luminovia] Dozent abgelehnt: ${rejectedLecturer?.name ?? rejectedLecturerId}`,
        `Unternehmen: ${company?.name ?? course.companyId}\nKurs: ${course.title} (${course.courseCode})\nDozent: ${rejectedLecturer?.name ?? rejectedLecturerId} (${rejectedLecturer?.email ?? ''})\nGrund: ${reason || 'Nicht angegeben'}${newlyBlocked ? '\n\nDer Dozent wurde für dieses Unternehmen dauerhaft gesperrt.' : ''}`,
        undefined,
        nowIso,
      )
      if (rejectedLecturer) {
        enqueueEmailInTx(tx, {
          to: rejectedLecturer.email,
          subject: `[Luminovia] Kurszuweisung aufgehoben: ${course.title} (${course.courseCode})`,
          text: `Ihre Zuweisung für den Kurs "${course.title}" (${course.courseCode}) wurde aufgehoben.${reason ? `\nBegründung: ${reason}` : ''}`,
          nowIso,
        })
      }

      const companyFull = tx
        .select()
        .from(companies)
        .where(eq(companies.id, course.companyId))
        .get()
      if (companyFull) {
        const sessionRows = tx
          .select({
            startDate: courseSessions.startDate,
            endDate: courseSessions.endDate,
            startTime: courseSessions.startTime,
            endTime: courseSessions.endTime,
          })
          .from(courseSessions)
          .where(eq(courseSessions.courseId, course.id))
          .all()
        notifyAvailableLecturersInTx(
          tx,
          { ...course, status: 'published', lecturerId: null },
          companyFull,
          sessionRows,
          nowIso,
          rejectedLecturerId,
        )
      }

      insertAuditLogInTx(tx, {
        actor,
        action: 'course.lecturer_rejected',
        entityType: 'course',
        entityId: course.id,
        summary: `Rejected lecturer ${rejectedLecturer?.name ?? rejectedLecturerId} from ${course.courseCode}${input.blockLecturer ? ' (blocked)' : ''}`,
        details: { rejectedLecturerId, blockLecturer: input.blockLecturer, newlyBlocked, reason },
        nowIso,
      })

      return loadCourseDtoInTx(tx, actor, course.id)
    },
    { behavior: 'immediate' },
  )
}

export function deleteCourse(
  actor: SessionActor,
  courseId: string,
  db: AppDatabase = getDb().db,
): { deleted: true; id: string; storedFileNames: string[] } {
  if (actor.role === 'lecturer') {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot delete courses')
  }

  return db.transaction(
    (tx) => {
      const course = tx.select().from(courses).where(eq(courses.id, courseId)).get()
      if (!course) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')

      if (actor.role === 'company') {
        if (course.companyId !== actor.companyId) {
          throw new DaoError(403, 'FORBIDDEN', 'You can only delete your own company courses')
        }
        const daysUntilStart = daysBetweenBerlinDates(formatBerlinDate(), course.firstStartDate)
        if (course.status !== 'draft' && daysUntilStart < COMPANY_DELETE_MIN_DAYS_BEFORE) {
          throw new DaoError(
            409,
            'DELETE_DEADLINE_PASSED',
            `Non-draft courses can only be deleted at least ${COMPANY_DELETE_MIN_DAYS_BEFORE} days before start (${daysUntilStart} days remaining)`,
          )
        }
      }

      const nowIso = nowUtcIso()
      if (course.lecturerId && course.status === 'assigned') {
        const assignedLecturer = tx
          .select({ email: users.email, name: users.name })
          .from(users)
          .where(eq(users.id, course.lecturerId))
          .get()
        const company = tx
          .select({ name: companies.name })
          .from(companies)
          .where(eq(companies.id, course.companyId))
          .get()
        const recipients: string[] = []
        if (assignedLecturer) recipients.push(assignedLecturer.email)
        if (actor.role === 'company') recipients.push(...getActiveAdminEmailsInTx(tx))
        if (recipients.length > 0) {
          enqueueEmailsInTx(
            tx,
            recipients,
            `[Luminovia] Kurs gelöscht: ${course.title} (${course.courseCode})`,
            `Der zugewiesene Kurs "${course.title}" (${course.courseCode}) bei ${company?.name ?? course.companyId} (${course.firstStartDate} bis ${course.lastEndDate}) wurde von ${actor.name} (${actor.email}) gelöscht.`,
            undefined,
            nowIso,
          )
        }
      }

      const mats = tx
        .select({ id: files.id, storedName: files.storedName })
        .from(files)
        .where(and(eq(files.courseId, courseId), eq(files.category, 'material')))
        .all()
      const storedFileNames = mats.map((f) => f.storedName)
      if (mats.length > 0) {
        tx.delete(files)
          .where(
            inArray(
              files.id,
              mats.map((f) => f.id),
            ),
          )
          .run()
      }
      tx.delete(courses).where(eq(courses.id, courseId)).run()

      insertAuditLogInTx(tx, {
        actor,
        action: 'course.deleted',
        entityType: 'course',
        entityId: courseId,
        summary: `Deleted course ${course.courseCode}: ${course.title}`,
        details: {
          status: course.status,
          companyId: course.companyId,
          deletedMaterials: mats.length,
        },
        nowIso,
      })

      return { deleted: true as const, id: courseId, storedFileNames }
    },
    { behavior: 'immediate' },
  )
}

export function enqueueDueCourseReminders(
  nowIso = nowUtcIso(),
  db: AppDatabase = getDb().db,
): { enqueued: number; courseIds: string[] } {
  const todayBerlin = formatBerlinDate(new Date(nowIso))

  return db.transaction(
    (tx) => {
      const candidates = tx
        .select()
        .from(courses)
        .where(
          and(
            eq(courses.status, 'assigned'),
            isNotNull(courses.lecturerId),
            gte(courses.firstStartDate, todayBerlin),
          ),
        )
        .all()

      const enqueuedCourseIds: string[] = []
      for (const course of candidates) {
        const daysUntil = daysBetweenBerlinDates(todayBerlin, course.firstStartDate)
        if (daysUntil < 0 || daysUntil > 7 || !course.lecturerId) continue

        const lecturer = tx
          .select({ id: users.id, email: users.email, name: users.name, isActive: users.isActive })
          .from(users)
          .where(eq(users.id, course.lecturerId))
          .get()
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
            text: `Hallo ${lecturer.name},\n\ndies ist Ihre Erinnerung für den bevorstehenden Kurs:\n\nKurs: ${course.title} (${course.courseCode})\nZeitraum: ${course.firstStartDate} bis ${course.lastEndDate} (${course.totalDays} Tage)\nZugang: ${accessInfo}\n\nBitte prüfen Sie, ob alle Kursunterlagen und Materialien vorbereitet sind.\n\nVielen Dank und viel Erfolg!`,
            nowIso,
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
        } else if (daysUntil === 0) {
          const priorStartLogs = tx
            .select({ detailsJson: auditLogs.detailsJson })
            .from(auditLogs)
            .where(
              and(
                eq(auditLogs.entityType, 'course'),
                eq(auditLogs.entityId, course.id),
                eq(auditLogs.action, 'course.start_notification_enqueued'),
              ),
            )
            .all()
          const alreadySent = priorStartLogs.some((row) => {
            const d = safeJsonParse<{ lecturerId?: string; firstStartDate?: string }>(
              row.detailsJson,
              {},
            )
            return d.lecturerId === course.lecturerId && d.firstStartDate === course.firstStartDate
          })
          if (alreadySent) continue

          enqueueEmailInTx(tx, {
            to: lecturer.email,
            subject: `[Luminovia] Kursstart heute: ${course.title} (${course.courseCode})`,
            text: `Hallo ${lecturer.name},\n\nIhr Kurs startet heute:\n\nKurs: ${course.title} (${course.courseCode})\nZeitraum: ${course.firstStartDate} bis ${course.lastEndDate} (${course.totalDays} Tage)\nZugang: ${accessInfo}\n\nViel Erfolg bei der Durchführung!`,
            nowIso,
          })
          if (!course.reminderSentAt) {
            tx.update(courses)
              .set({ reminderSentAt: nowIso, updatedAt: nowIso })
              .where(eq(courses.id, course.id))
              .run()
          }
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
