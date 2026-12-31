import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, or } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import {
  companies,
  companyLecturerBlocks,
  courses,
  courseSessions,
  files,
  lecturerProfiles,
  users,
} from '../db/schema'
import { isManagementRole } from '../../shared/schemas/common'
import type { ClaimCourseInput, RejectLecturerInput } from '../../shared/schemas/courses'
import {
  addBerlinDays,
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
  getActiveManagementEmailsInTx,
  insertAuditLogInTx,
} from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'
import {
  hasLecturerOverlapInTx,
  isLecturerBlockedInTx,
  loadCourseDtoInTx,
  reopenAssignedCourseInTx,
  resolveCourseLecturerFeeInTx,
} from './course-rules.dao'
import type { CourseDto } from './course-rules.dao'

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
  const managementEmails = getActiveManagementEmailsInTx(tx)
  enqueueEmailsInTx(
    tx,
    company ? [company.contactEmail, ...managementEmails] : managementEmails,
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
  if (actor.role !== 'lecturer' && !actor.isLecturer) {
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
      const lecturerUser = tx.select().from(users).where(eq(users.id, actor.id)).get()
      if (
        !lecturerUser ||
        !lecturerUser.isActive ||
        (lecturerUser.role !== 'lecturer' && !lecturerUser.isLecturer)
      ) {
        throw new DaoError(403, 'FORBIDDEN', 'Only active lecturers can claim courses')
      }
      if (!lecturerUser.canBookCourses) {
        throw new DaoError(
          403,
          'BOOKING_NOT_APPROVED',
          'Dein Dozentenkonto muss vor der ersten Kursbuchung vom Management freigeschaltet werden.',
        )
      }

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
        .orderBy(asc(courseSessions.sortOrder), asc(courseSessions.startDate))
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
          startNotificationSentAt: null,
          updatedAt: nowIso,
        })
        .where(eq(courses.id, course.id))
        .run()

      const company = tx.select().from(companies).where(eq(companies.id, course.companyId)).get()
      const profile = tx
        .select()
        .from(lecturerProfiles)
        .where(eq(lecturerProfiles.userId, actor.id))
        .get()
      const latestCv = tx
        .select({ id: files.id, originalName: files.originalName })
        .from(files)
        .where(and(eq(files.ownerUserId, actor.id), eq(files.category, 'cv')))
        .orderBy(desc(files.createdAt))
        .get()

      const sessionSummary = sessions
        .map(
          (s) =>
            `- ${s.startDate}${s.endDate !== s.startDate ? ` bis ${s.endDate}` : ''} (${s.startTime}–${s.endTime})${s.label ? `: ${s.label}` : ''}`,
        )
        .join('\n')
      const lecturerAccessNote =
        course.accessType === 'meeting_link'
          ? `Zugang: ${course.meetingLink ? `Meeting-Link ${course.meetingLink}` : 'Der Meeting-Link wird vom Unternehmen bereitgestellt.'}`
          : course.credentialsProvided
            ? 'Zugang: Die Unternehmens-Zugangsdaten sind hinterlegt / werden bereitgestellt.'
            : 'Zugang: Die Unternehmens-Zugangsdaten werden rechtzeitig vor Kursbeginn übermittelt.'

      // 1. Booking confirmation email to Lecturer
      enqueueEmailInTx(tx, {
        to: lecturerUser.email,
        subject: `[Luminovia] Buchungsbestätigung: ${course.title} (${course.courseCode})`,
        text: `Hallo ${lecturerUser.name},\n\nSie haben den Kurs "${course.title}" (${course.courseCode})${company ? ` für ${company.name}` : ''} verbindlich übernommen.\nZeitraum: ${course.firstStartDate} bis ${course.lastEndDate} (${course.totalDays} Tage)\nVereinbartes Honorar: ${(lockedFee / 100).toFixed(2)} EUR\n${lecturerAccessNote}${sessionSummary ? `\n\nTermine:\n${sessionSummary}` : ''}`,
        nowIso,
        category: 'course',
        link: '/courses',
      })

      // 2. Notification email to Company with Lecturer contact details + CV attachment + access action note
      const claimSubject = `[Luminovia] Kurs übernommen: ${course.title} (${course.courseCode})`
      if (company?.contactEmail) {
        const actionNote =
          course.accessType === 'company_credentials' && !course.credentialsProvided
            ? '\n\nHinweis: Bitte übermitteln Sie dem Dozenten rechtzeitig die Zugangsdaten.'
            : course.accessType === 'meeting_link' && !course.meetingLink
              ? '\n\nHinweis: Bitte hinterlegen Sie noch den Meeting-Link.'
              : ''
        const cvNote = latestCv ? `\nLebenslauf im Anhang: ${latestCv.originalName}` : ''
        const phoneLine = profile?.phone?.trim() ? `\nTelefon: ${profile.phone.trim()}` : ''
        const headlineLine = profile?.headline?.trim()
          ? `\nSchwerpunkt: ${profile.headline.trim()}`
          : ''
        enqueueEmailInTx(tx, {
          to: company.contactEmail,
          subject: claimSubject,
          text: `Dozent ${lecturerUser.name} (${lecturerUser.email}) hat den Kurs "${course.title}" (${course.courseCode}) verbindlich übernommen.\nZeitraum: ${course.firstStartDate} bis ${course.lastEndDate} (${course.totalDays} Tage).\n\nKontaktdaten Dozent:\nName: ${lecturerUser.name}\nE-Mail: ${lecturerUser.email}${phoneLine}${headlineLine}${cvNote}${actionNote}`,
          attachments: latestCv
            ? [{ fileId: latestCv.id, filename: latestCv.originalName }]
            : undefined,
          nowIso,
          category: 'course',
          link: '/courses',
        })
      }

      // 3. Notification email to Management with company price & locked fee
      const managementEmails = getActiveManagementEmailsInTx(tx)
      enqueueEmailsInTx(
        tx,
        managementEmails,
        claimSubject,
        `Dozent ${lecturerUser.name} (${lecturerUser.email}) hat den Kurs "${course.title}" (${course.courseCode})${company ? ` bei ${company.name}` : ''} verbindlich übernommen.\nZeitraum: ${course.firstStartDate} bis ${course.lastEndDate} (${course.totalDays} Tage).\nUnternehmenspreis: ${(course.companyPriceCents / 100).toFixed(2)} EUR\nDozentenhonorar: ${(lockedFee / 100).toFixed(2)} EUR`,
        undefined,
        nowIso,
        { category: 'course', link: '/courses' },
      )

      insertAuditLogInTx(tx, {
        actor,
        action: 'course.claimed',
        entityType: 'course',
        entityId: course.id,
        summary: `Lecturer ${lecturerUser.name} claimed course ${course.courseCode}`,
        details: {
          lockedFeeCents: lockedFee,
          termsConfirmedAt: nowIso,
          cvAttached: Boolean(latestCv),
        },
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
  if (actor.role !== 'lecturer' && !actor.isLecturer) {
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
      const companyRow = tx.select().from(companies).where(eq(companies.id, course.companyId)).get()
      reopenAssignedCourseInTx(tx, course, companyRow, nowIso, actor.id)

      notifyCompanyAndAdminsInTx(
        tx,
        course.companyId,
        `[Luminovia] Dozenten-Absage: ${course.title} (${course.courseCode})`,
        `Dozent ${actor.name} (${actor.email}) hat den Kurs "${course.title}" (${course.courseCode}) abgesagt.\nGrund: ${reason.trim() || 'Nicht angegeben'}\nDer Kurs wurde automatisch wieder im Job Board veröffentlicht.`,
        nowIso,
      )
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
        isManagementRole(actor.role) ||
        (actor.role === 'company' &&
          Boolean(actor.companyId) &&
          actor.companyId === existing.companyId) ||
        ((actor.role === 'lecturer' || Boolean(actor.isLecturer)) &&
          actor.id === existing.lecturerId)
      if (!isAllowed) {
        throw new DaoError(
          403,
          'FORBIDDEN',
          'Only management, the owning company, or the assigned lecturer can mark this course as completed',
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
  if (!isManagementRole(actor.role) && actor.role !== 'company') {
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
      if (actor.role === 'company') {
        const daysUntilStart = daysBetweenBerlinDates(formatBerlinDate(), course.firstStartDate)
        if (daysUntilStart < COMPANY_DELETE_MIN_DAYS_BEFORE) {
          throw new DaoError(
            409,
            'LECTURER_REMOVE_DEADLINE_PASSED',
            'Weniger als 7 Tage vor Kursstart kann der Dozent nur über einen Änderungsantrag an das Management entfernt werden.',
          )
        }
      }

      const rejectedLecturerId = course.lecturerId
      const rejectedLecturer = tx
        .select({ id: users.id, name: users.name, email: users.email })
        .from(users)
        .where(eq(users.id, rejectedLecturerId))
        .get()
      const company = tx.select().from(companies).where(eq(companies.id, course.companyId)).get()
      const nowIso = nowUtcIso()
      const reason = input.reason.trim()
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
      reopenAssignedCourseInTx(tx, course, company, nowIso, rejectedLecturerId)
      enqueueEmailsInTx(
        tx,
        getActiveManagementEmailsInTx(tx),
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
      if (course.status === 'assigned' || course.status === 'published') {
        const assignedLecturer = course.lecturerId
          ? tx
              .select({ email: users.email, name: users.name })
              .from(users)
              .where(eq(users.id, course.lecturerId))
              .get()
          : undefined
        const company = tx
          .select({ name: companies.name, contactEmail: companies.contactEmail })
          .from(companies)
          .where(eq(companies.id, course.companyId))
          .get()
        const recipients: string[] = [...getActiveManagementEmailsInTx(tx)]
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
  const windowEndBerlin = addBerlinDays(todayBerlin, 7)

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
