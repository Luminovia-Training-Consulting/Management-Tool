import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm'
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
import type { CourseRow, CourseSessionRow } from '../db/schema'
import { isLecturerRole, isManagementRole } from '../../shared/schemas/common'
import type {
  ApplyCourseInput,
  ClaimCourseInput,
  RejectLecturerInput,
  ResolveCourseApplicantInput,
  SubstituteSessionsInput,
} from '../../shared/schemas/courses'
import {
  addBerlinDays,
  COMPANY_DELETE_MIN_DAYS_BEFORE,
  countInclusiveDays,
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
  parseApplicants,
  reopenAssignedCourseInTx,
  resolveCourseLecturerFeeInTx,
  validateAssignedLecturerInTx,
} from './course-rules.dao'
import type { CourseDto, CoursePayoutSplitRecord } from './course-rules.dao'
import { notifyCompanyAndAdminsInTx } from './course-lifecycle.dao'

export {
  archiveCourse,
  cloneCourse,
  completeCourse,
  deleteCourse,
  deleteCoursesBulk,
  enqueueDueAccessReminders,
  enqueueDueCourseReminders,
  notifyCompanyAndAdminsInTx,
  saveCourseAsTemplate,
} from './course-lifecycle.dao'

function finalizeCourseAssignmentInTx(
  tx: DbOrTx,
  actor: SessionActor,
  course: CourseRow,
  sessions: CourseSessionRow[],
  targetUser: { id: string; name: string; email: string },
  options: { requireInstantCas: boolean; auditAction: string; nowIso: string },
): CourseDto {
  const lockedFee = resolveCourseLecturerFeeInTx(tx, {
    companyPriceCents: course.companyPriceCents,
    totalDays: course.totalDays,
    lecturerPayoutMode: course.lecturerPayoutMode,
    lecturerPayoutValue: course.lecturerPayoutValue,
    seniorLecturerPayoutValue: course.seniorLecturerPayoutValue,
    companyId: course.companyId,
    lecturerId: targetUser.id,
  })
  const existingApplicants = parseApplicants(course.applicantsJson)
  const nextApplicants = existingApplicants.map((a) =>
    a.lecturerId === targetUser.id ? { ...a, status: 'rejected' as const } : a,
  )
  const updatedApplicantsJson = options.requireInstantCas
    ? course.applicantsJson
    : JSON.stringify(
        nextApplicants
          .filter((a) => a.lecturerId !== targetUser.id)
          .map((a) => ({ ...a, status: 'rejected' as const })),
      )

  // Statement-level CAS prevents concurrent double-claims even beyond BEGIN IMMEDIATE serialization.
  const whereClause = options.requireInstantCas
    ? and(
        eq(courses.id, course.id),
        isNull(courses.lecturerId),
        eq(courses.status, 'published'),
        eq(courses.claimMode, 'instant'),
        isNull(courses.archivedAt),
      )
    : and(
        eq(courses.id, course.id),
        isNull(courses.lecturerId),
        eq(courses.status, 'published'),
        isNull(courses.archivedAt),
      )

  const updated = tx
    .update(courses)
    .set({
      lecturerId: targetUser.id,
      status: 'assigned',
      lecturerFeeCents: lockedFee,
      payoutSplitsJson: '[]',
      applicantsJson: updatedApplicantsJson,
      termsConfirmedAt: options.nowIso,
      reminderSentAt: null,
      startNotificationSentAt: null,
      updatedAt: options.nowIso,
    })
    .where(whereClause)
    .returning()
    .get()

  if (!updated) {
    throw new DaoError(
      409,
      'COURSE_UNAVAILABLE',
      'This course is no longer available on the Job Board',
    )
  }

  const company = tx.select().from(companies).where(eq(companies.id, course.companyId)).get()
  const profile = tx
    .select()
    .from(lecturerProfiles)
    .where(eq(lecturerProfiles.userId, targetUser.id))
    .get()
  const latestCv = tx
    .select({ id: files.id, originalName: files.originalName })
    .from(files)
    .where(and(eq(files.ownerUserId, targetUser.id), eq(files.category, 'cv')))
    .orderBy(desc(files.createdAt))
    .get()

  const sessionSummary = sessions
    .map(
      (s) =>
        `- ${s.startDate}${s.endDate !== s.startDate ? ` bis ${s.endDate}` : ''} (${s.startTime}–${s.endTime})${s.label ? `: ${s.label}` : ''}`,
    )
    .join('\n')
  const accessNote =
    course.accessType === 'meeting_link'
      ? `Zugang: ${course.meetingLink ? `Meeting-Link ${course.meetingLink}` : 'Der Meeting-Link wird vom Unternehmen bereitgestellt.'}`
      : course.credentialsProvided
        ? 'Zugang: Die Unternehmens-Zugangsdaten sind hinterlegt / werden bereitgestellt.'
        : 'Zugang: Die Unternehmens-Zugangsdaten werden rechtzeitig vor Kursbeginn übermittelt.'

  const feeFormatted = `${(lockedFee / 100).toFixed(2)} ${course.currency}`
  const priceFormatted = `${(course.companyPriceCents / 100).toFixed(2)} ${course.currency}`

  enqueueEmailInTx(tx, {
    to: targetUser.email,
    subject: `[Luminovia] Buchungsbestätigung: ${course.title} (${course.courseCode})`,
    text: `Hallo ${targetUser.name},\n\nSie haben den Kurs "${course.title}" (${course.courseCode})${company ? ` für ${company.name}` : ''} verbindlich übernommen.\nZeitraum: ${course.firstStartDate} bis ${course.lastEndDate} (${course.totalDays} Tage)\nVereinbartes Honorar: ${feeFormatted}\n${accessNote}${sessionSummary ? `\n\nTermine:\n${sessionSummary}` : ''}`,
    nowIso: options.nowIso,
    category: 'course',
    link: '/courses',
  })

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
      text: `Dozent ${targetUser.name} (${targetUser.email}) hat den Kurs "${course.title}" (${course.courseCode}) verbindlich übernommen.\nZeitraum: ${course.firstStartDate} bis ${course.lastEndDate} (${course.totalDays} Tage).\n\nKontaktdaten Dozent:\nName: ${targetUser.name}\nE-Mail: ${targetUser.email}${phoneLine}${headlineLine}${cvNote}${actionNote}`,
      attachments: latestCv
        ? [{ fileId: latestCv.id, filename: latestCv.originalName }]
        : undefined,
      nowIso: options.nowIso,
      category: 'course',
      link: '/courses',
    })
  }

  enqueueEmailsInTx(
    tx,
    getActiveManagementEmailsInTx(tx),
    claimSubject,
    `Dozent ${targetUser.name} (${targetUser.email}) hat den Kurs "${course.title}" (${course.courseCode})${company ? ` bei ${company.name}` : ''} verbindlich übernommen.\nZeitraum: ${course.firstStartDate} bis ${course.lastEndDate} (${course.totalDays} Tage).\nUnternehmenspreis: ${priceFormatted}\nDozentenhonorar: ${feeFormatted}`,
    undefined,
    options.nowIso,
    { category: 'course', link: '/courses' },
  )

  insertAuditLogInTx(tx, {
    actor,
    action: options.auditAction,
    entityType: 'course',
    entityId: course.id,
    summary: `Assigned lecturer ${targetUser.name} to course ${course.courseCode}`,
    details: {
      lockedFeeCents: lockedFee,
      currency: course.currency,
      cvAttached: Boolean(latestCv),
    },
    nowIso: options.nowIso,
  })
  return loadCourseDtoInTx(tx, actor, course.id, updated, company)
}

export function claimCourse(
  actor: SessionActor,
  courseId: string,
  input: ClaimCourseInput,
  db: AppDatabase = getDb().db,
): CourseDto {
  if (!isLecturerRole(actor.role) && !actor.isLecturer) {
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
        (!isLecturerRole(lecturerUser.role) && !lecturerUser.isLecturer)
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
      if (course.archivedAt) {
        throw new DaoError(409, 'COURSE_ARCHIVED', 'Archived courses cannot be claimed')
      }
      if (course.status !== 'published' || course.lecturerId !== null) {
        throw new DaoError(
          409,
          'COURSE_UNAVAILABLE',
          'This course is no longer available on the Job Board',
        )
      }
      if (course.claimMode === 'apply') {
        throw new DaoError(
          409,
          'CLAIM_REQUIRES_APPLICATION',
          'This course uses application mode. Please submit a 1-click application instead.',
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
        if (conflict.reason === 'blackout') {
          throw new DaoError(
            409,
            'BLACKOUT_CONFLICT',
            `This course overlaps with your blackout period (${conflict.conflictingTitle ?? 'Unavailable'})`,
          )
        }
        throw new DaoError(
          409,
          'CALENDAR_OVERLAP',
          `This course overlaps with your existing course ${conflict.conflictingCourseCode ?? ''} (${conflict.conflictingTitle ?? ''})`,
        )
      }

      return finalizeCourseAssignmentInTx(tx, actor, course, sessions, lecturerUser, {
        requireInstantCas: true,
        auditAction: 'course.claimed',
        nowIso: nowUtcIso(),
      })
    },
    { behavior: 'immediate' },
  )
}

export function applyForCourse(
  actor: SessionActor,
  courseId: string,
  input: ApplyCourseInput,
  db: AppDatabase = getDb().db,
): CourseDto {
  if (!isLecturerRole(actor.role) && !actor.isLecturer) {
    throw new DaoError(403, 'FORBIDDEN', 'Only lecturers can apply for courses')
  }
  return db.transaction(
    (tx) => {
      const lecturerUser = tx.select().from(users).where(eq(users.id, actor.id)).get()
      if (
        !lecturerUser ||
        !lecturerUser.isActive ||
        (!isLecturerRole(lecturerUser.role) && !lecturerUser.isLecturer)
      ) {
        throw new DaoError(403, 'FORBIDDEN', 'Only active lecturers can apply for courses')
      }
      const course = tx.select().from(courses).where(eq(courses.id, courseId)).get()
      if (!course) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
      if (course.archivedAt || course.status !== 'published' || course.lecturerId !== null) {
        throw new DaoError(409, 'APPLICATION_CLOSED', 'Course is not accepting applications')
      }
      if (isLecturerBlockedInTx(tx, course.companyId, actor.id)) {
        throw new DaoError(403, 'LECTURER_BLOCKED', 'You are not eligible to apply for this course')
      }
      const applicants = parseApplicants(course.applicantsJson)
      const nowIso = nowUtcIso()

      if (input.withdraw) {
        const next = applicants.filter((a) => a.lecturerId !== actor.id)
        if (next.length === applicants.length) {
          return loadCourseDtoInTx(tx, actor, course.id, course)
        }
        const updated = tx
          .update(courses)
          .set({ applicantsJson: JSON.stringify(next), updatedAt: nowIso })
          .where(eq(courses.id, course.id))
          .returning()
          .get()
        insertAuditLogInTx(tx, {
          actor,
          action: 'course.application_withdrawn',
          entityType: 'course',
          entityId: course.id,
          summary: `Lecturer ${lecturerUser.name} withdrew application for ${course.courseCode}`,
          nowIso,
        })
        return loadCourseDtoInTx(tx, actor, course.id, updated)
      }

      if (!lecturerUser.canBookCourses) {
        throw new DaoError(
          403,
          'BOOKING_NOT_APPROVED',
          'Dein Dozentenkonto muss vor der ersten Bewerbung vom Management freigeschaltet werden.',
        )
      }
      if (applicants.some((a) => a.lecturerId === actor.id && a.status === 'pending')) {
        throw new DaoError(
          409,
          'APPLICATION_ALREADY_EXISTS',
          'You have already applied for this course',
        )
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
          conflict.reason === 'blackout' ? 'BLACKOUT_CONFLICT' : 'CALENDAR_OVERLAP',
          conflict.reason === 'blackout'
            ? `This course overlaps with your blackout period (${conflict.conflictingTitle ?? ''})`
            : `This course overlaps with your existing course ${conflict.conflictingCourseCode ?? ''}`,
        )
      }

      const next = [
        ...applicants.filter((a) => a.lecturerId !== actor.id),
        {
          lecturerId: actor.id,
          appliedAt: nowIso,
          note: input.note?.trim() ?? '',
          status: 'pending' as const,
        },
      ]
      const updated = tx
        .update(courses)
        .set({ applicantsJson: JSON.stringify(next), updatedAt: nowIso })
        .where(eq(courses.id, course.id))
        .returning()
        .get()

      enqueueEmailsInTx(
        tx,
        getActiveManagementEmailsInTx(tx),
        `[Luminovia] Neue Kurs-Bewerbung: ${course.title} (${course.courseCode})`,
        `Dozent ${lecturerUser.name} (${lecturerUser.email}) hat sich auf "${course.title}" (${course.courseCode}) beworben.${input.note?.trim() ? `\nHinweis: ${input.note.trim()}` : ''}`,
        undefined,
        nowIso,
        { category: 'course', link: '/courses' },
      )
      insertAuditLogInTx(tx, {
        actor,
        action: 'course.application_submitted',
        entityType: 'course',
        entityId: course.id,
        summary: `Lecturer ${lecturerUser.name} applied for ${course.courseCode}`,
        details: { note: input.note?.trim() ?? '' },
        nowIso,
      })
      return loadCourseDtoInTx(tx, actor, course.id, updated)
    },
    { behavior: 'immediate' },
  )
}

export function resolveCourseApplicant(
  actor: SessionActor,
  courseId: string,
  input: ResolveCourseApplicantInput,
  db: AppDatabase = getDb().db,
): CourseDto {
  if (!isManagementRole(actor.role)) {
    throw new DaoError(403, 'FORBIDDEN', 'Only management can review course applicants')
  }
  return db.transaction(
    (tx) => {
      const course = tx.select().from(courses).where(eq(courses.id, courseId)).get()
      if (!course) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
      const applicants = parseApplicants(course.applicantsJson)
      const entry = applicants.find((a) => a.lecturerId === input.lecturerId)
      if (!entry) throw new DaoError(404, 'APPLICATION_NOT_FOUND', 'Application not found')

      const targetUser = tx
        .select({ id: users.id, name: users.name, email: users.email, isActive: users.isActive })
        .from(users)
        .where(eq(users.id, input.lecturerId))
        .get()
      if (!targetUser || !targetUser.isActive) {
        throw new DaoError(404, 'LECTURER_NOT_FOUND', 'Lecturer not found or inactive')
      }
      const nowIso = nowUtcIso()

      if (input.decision === 'reject') {
        const next = applicants.map((a) =>
          a.lecturerId === input.lecturerId ? { ...a, status: 'rejected' as const } : a,
        )
        const updated = tx
          .update(courses)
          .set({ applicantsJson: JSON.stringify(next), updatedAt: nowIso })
          .where(eq(courses.id, course.id))
          .returning()
          .get()
        enqueueEmailInTx(tx, {
          to: targetUser.email,
          subject: `[Luminovia] Bewerbung abgelehnt: ${course.title} (${course.courseCode})`,
          text: `Ihre Bewerbung für "${course.title}" (${course.courseCode}) wurde diesmal nicht berücksichtigt.${input.note ? `\nHinweis: ${input.note}` : ''}`,
          nowIso,
          category: 'course',
          link: '/board',
        })
        insertAuditLogInTx(tx, {
          actor,
          action: 'course.application_rejected',
          entityType: 'course',
          entityId: course.id,
          summary: `Rejected applicant ${targetUser.name} on ${course.courseCode}`,
          details: { lecturerId: input.lecturerId, note: input.note ?? '' },
          nowIso,
        })
        return loadCourseDtoInTx(tx, actor, course.id, updated)
      }

      if (course.status !== 'published' || course.lecturerId !== null || course.archivedAt) {
        throw new DaoError(409, 'COURSE_UNAVAILABLE', 'Course is no longer open for assignment')
      }
      const sessions = tx
        .select()
        .from(courseSessions)
        .where(eq(courseSessions.courseId, course.id))
        .orderBy(asc(courseSessions.sortOrder), asc(courseSessions.startDate))
        .all()
      validateAssignedLecturerInTx(tx, {
        companyId: course.companyId,
        lecturerId: targetUser.id,
        checkBlock: true,
        checkOverlap: true,
        sessions,
        excludeCourseId: course.id,
        notFoundMessage: 'Applicant lecturer not found',
        blockMessage: 'Applicant lecturer is blocked by this company',
      })

      // Notify competing pending applicants that another trainer was selected.
      const rejectedIds = applicants
        .filter((a) => a.lecturerId !== targetUser.id && a.status === 'pending')
        .map((a) => a.lecturerId)
      if (rejectedIds.length > 0) {
        const others = tx
          .select({ email: users.email, isActive: users.isActive })
          .from(users)
          .where(inArray(users.id, rejectedIds))
          .all()
        enqueueEmailsInTx(
          tx,
          others.filter((o) => o.isActive).map((o) => o.email),
          `[Luminovia] Kurs vergeben: ${course.title} (${course.courseCode})`,
          `Vielen Dank für Ihre Bewerbung auf "${course.title}" (${course.courseCode}). Der Kurs wurde mittlerweile an einen anderen Dozenten vergeben.`,
          undefined,
          nowIso,
          { category: 'course', link: '/board' },
        )
      }

      return finalizeCourseAssignmentInTx(tx, actor, course, sessions, targetUser, {
        requireInstantCas: false,
        auditAction: 'course.application_approved',
        nowIso,
      })
    },
    { behavior: 'immediate' },
  )
}

function countUniqueSessionDays(
  sessions: ReadonlyArray<{ startDate: string; endDate: string }>,
): number {
  const unique = new Set<string>()
  for (const s of sessions) {
    const days = countInclusiveDays(s.startDate, s.endDate)
    for (let i = 0; i < Math.min(days, 366); i++) unique.add(addBerlinDays(s.startDate, i))
  }
  return Math.max(1, unique.size)
}

export function assignSessionSubstitute(
  actor: SessionActor,
  courseId: string,
  input: SubstituteSessionsInput,
  db: AppDatabase = getDb().db,
): CourseDto {
  if (!isManagementRole(actor.role)) {
    throw new DaoError(403, 'FORBIDDEN', 'Only management can assign session substitutes')
  }
  return db.transaction(
    (tx) => {
      const course = tx.select().from(courses).where(eq(courses.id, courseId)).get()
      if (!course) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
      if (course.status !== 'assigned' && course.status !== 'completed') {
        throw new DaoError(
          409,
          'INVALID_STATUS',
          'Substitutes require an assigned or completed course',
        )
      }
      const allSessions = tx
        .select()
        .from(courseSessions)
        .where(eq(courseSessions.courseId, course.id))
        .orderBy(asc(courseSessions.sortOrder), asc(courseSessions.startDate))
        .all()
      const selectedIdSet = new Set(input.sessionIds)
      const targetSessions = allSessions.filter((s) => selectedIdSet.has(s.id))
      if (targetSessions.length === 0) {
        throw new DaoError(400, 'EMPTY_SELECTION', 'No matching sessions found for this course')
      }

      if (input.substituteLecturerId) {
        validateAssignedLecturerInTx(tx, {
          companyId: course.companyId,
          lecturerId: input.substituteLecturerId,
          checkBlock: true,
          checkOverlap: true,
          sessions: targetSessions,
          excludeCourseId: course.id,
          excludeSessionIds: input.sessionIds,
          notFoundMessage: 'Substitute lecturer not found',
          blockMessage: 'Substitute lecturer is blocked by this company',
        })
      }

      const nextSubId =
        input.substituteLecturerId === course.lecturerId ? null : input.substituteLecturerId
      tx.update(courseSessions)
        .set({ lecturerId: nextSubId })
        .where(
          and(eq(courseSessions.courseId, course.id), inArray(courseSessions.id, input.sessionIds)),
        )
        .run()

      const updatedSessions = tx
        .select()
        .from(courseSessions)
        .where(eq(courseSessions.courseId, course.id))
        .orderBy(asc(courseSessions.sortOrder), asc(courseSessions.startDate))
        .all()

      // Compute prorated split payouts across effective lecturers per session (or accept explicit splits).
      const byLecturer = new Map<string, CourseSessionRow[]>()
      for (const s of updatedSessions) {
        const effId = s.lecturerId ?? course.lecturerId
        if (!effId) continue
        const list = byLecturer.get(effId) ?? []
        list.push(s)
        byLecturer.set(effId, list)
      }

      let splits: CoursePayoutSplitRecord[] = []
      let nextTotalFee = course.lecturerFeeCents
      if (input.splits && input.splits.length > 0) {
        splits = input.splits.map((sp) => ({
          lecturerId: sp.lecturerId,
          amountCents: sp.amountCents,
          days: sp.days ?? countUniqueSessionDays(byLecturer.get(sp.lecturerId) ?? []),
          note: sp.note ?? '',
        }))
        nextTotalFee = splits.reduce((sum, sp) => sum + sp.amountCents, 0)
      } else if (byLecturer.size > 1) {
        const entries = [...byLecturer.entries()].map(([lecId, list]) => ({
          lecturerId: lecId,
          days: countUniqueSessionDays(list),
        }))
        const totalWeightedDays = entries.reduce((sum, e) => sum + e.days, 0) || 1
        let assignedSum = 0
        splits = entries.map((e, idx) => {
          const share =
            idx === entries.length - 1
              ? Math.max(0, course.lecturerFeeCents - assignedSum)
              : Math.round((course.lecturerFeeCents * e.days) / totalWeightedDays)
          assignedSum += share
          return { lecturerId: e.lecturerId, amountCents: share, days: e.days, note: '' }
        })
      }

      const nowIso = nowUtcIso()
      const updated = tx
        .update(courses)
        .set({
          payoutSplitsJson: JSON.stringify(splits),
          lecturerFeeCents: nextTotalFee,
          updatedAt: nowIso,
        })
        .where(eq(courses.id, course.id))
        .returning()
        .get()

      const involvedIds = [
        ...new Set([...byLecturer.keys(), ...(course.lecturerId ? [course.lecturerId] : [])]),
      ]
      if (involvedIds.length > 0) {
        const lecs = tx
          .select({ email: users.email, isActive: users.isActive })
          .from(users)
          .where(inArray(users.id, involvedIds))
          .all()
        enqueueEmailsInTx(
          tx,
          lecs.filter((l) => l.isActive).map((l) => l.email),
          `[Luminovia] Vertretung eingetragen: ${course.title} (${course.courseCode})`,
          `Für ${targetSessions.length} Termin(e) im Kurs "${course.title}" (${course.courseCode}) wurde eine Vertretung aktualisiert. Details und Ihr anteiliges Honorar finden Sie im Portal.`,
          undefined,
          nowIso,
          { category: 'course', link: '/courses' },
        )
      }
      insertAuditLogInTx(tx, {
        actor,
        action: 'course.substitute_assigned',
        entityType: 'course',
        entityId: course.id,
        summary: `Updated substitute lecturer on ${targetSessions.length} session(s) of ${course.courseCode}`,
        details: {
          sessionIds: input.sessionIds,
          substituteLecturerId: nextSubId,
          splitsCount: splits.length,
        },
        nowIso,
      })
      return loadCourseDtoInTx(tx, actor, course.id, updated)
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
  if (!isLecturerRole(actor.role) && !actor.isLecturer) {
    throw new DaoError(403, 'FORBIDDEN', 'Only assigned lecturers can cancel their assignment')
  }

  return db.transaction(
    (tx) => {
      const course = tx.select().from(courses).where(eq(courses.id, courseId)).get()
      if (!course) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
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
      if (course.status !== 'assigned') {
        throw new DaoError(
          409,
          'INVALID_STATUS',
          'Lecturers can only be removed from assigned courses',
        )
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
        const todayBerlin = formatBerlinDate()
        const otherAssigned = tx
          .select()
          .from(courses)
          .where(
            and(
              eq(courses.companyId, course.companyId),
              eq(courses.lecturerId, rejectedLecturerId),
              eq(courses.status, 'assigned'),
            ),
          )
          .all()
          .filter((c) => c.id !== course.id && c.lastEndDate >= todayBerlin)
        if (
          actor.role === 'company' &&
          otherAssigned.some(
            (c) =>
              daysBetweenBerlinDates(todayBerlin, c.firstStartDate) <
              COMPANY_DELETE_MIN_DAYS_BEFORE,
          )
        ) {
          throw new DaoError(
            409,
            'LOCK_WINDOW_ACTIVE',
            'Dieser Dozent unterrichtet einen weiteren Kurs Ihres Unternehmens in weniger als 7 Tagen. Bitte stellen Sie einen Änderungsantrag an das Management.',
          )
        }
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
        for (const other of otherAssigned) {
          reopenAssignedCourseInTx(tx, other, company, nowIso, rejectedLecturerId)
        }
        const compAssignedIds = tx
          .select({ id: courses.id })
          .from(courses)
          .where(and(eq(courses.companyId, course.companyId), eq(courses.status, 'assigned')))
          .all()
          .map((c) => c.id)
        if (compAssignedIds.length > 0) {
          tx.update(courseSessions)
            .set({ lecturerId: null })
            .where(
              and(
                inArray(courseSessions.courseId, compAssignedIds),
                eq(courseSessions.lecturerId, rejectedLecturerId),
              ),
            )
            .run()
        }
      }
      reopenAssignedCourseInTx(tx, course, company, nowIso, rejectedLecturerId)
      const mgmtRecipients = getActiveManagementEmailsInTx(tx)
      const notifyRecipients =
        isManagementRole(actor.role) && company?.contactEmail
          ? [company.contactEmail, ...mgmtRecipients]
          : mgmtRecipients
      enqueueEmailsInTx(
        tx,
        notifyRecipients,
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
