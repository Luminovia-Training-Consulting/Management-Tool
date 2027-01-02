import { and, eq, inArray, isNull, or } from 'drizzle-orm'
import { calendarEvents, courses, courseSessions, lecturerProfiles, users } from '../db/schema'
import type { CompanyRow, CourseRow, CourseSessionRow } from '../db/schema'
import { sessionsOverlap } from '../../shared/utils/dates'
import type { SessionDateRange } from '../../shared/utils/dates'
import {
  enqueueEmailInTx,
  enqueueEmailsInTx,
  escapeHtml,
  getActiveManagementEmailsInTx,
  isLecturerUserSql,
  safeJsonParse,
} from './audit.dao'
import type { DbOrTx } from './audit.dao'
import { getBlockedLecturerIdsForCompany } from './company-blocks.dao'

export interface CourseFieldChange {
  field: string
  before: unknown
  after: unknown
}

export function computeMatchedSkills(
  courseLabels: readonly string[],
  lecturerSkills: readonly string[],
): string[] {
  if (courseLabels.length === 0 || lecturerSkills.length === 0) return []
  const skillSet = new Set(lecturerSkills.map((s) => s.trim().toLowerCase()).filter(Boolean))
  return courseLabels.filter((l) => skillSet.has(l.trim().toLowerCase()))
}

export function notifyAvailableLecturersInTx(
  tx: DbOrTx,
  course: CourseRow,
  company: CompanyRow,
  sessions: SessionDateRange[],
  nowIso: string,
  excludeLecturerId?: string,
): void {
  if (course.archivedAt) return
  const activeLecturers = tx
    .select({
      id: users.id,
      email: users.email,
      skillsJson: lecturerProfiles.skillsJson,
    })
    .from(users)
    .leftJoin(lecturerProfiles, eq(users.id, lecturerProfiles.userId))
    .where(and(eq(users.isActive, true), eq(users.canBookCourses, true), isLecturerUserSql()))
    .all()
  const blockedIds = new Set(getBlockedLecturerIdsForCompany(tx, course.companyId))
  const candidates = activeLecturers.filter(
    (lec) => lec.id !== excludeLecturerId && !blockedIds.has(lec.id),
  )
  if (candidates.length === 0) return

  const candidateIds = candidates.map((c) => c.id)
  const conflictingLecturers = new Set<string>()

  if (sessions.length > 0) {
    const assignedSessions = tx
      .select({
        courseId: courseSessions.courseId,
        sessionLecturerId: courseSessions.lecturerId,
        courseLecturerId: courses.lecturerId,
        startDate: courseSessions.startDate,
        endDate: courseSessions.endDate,
        startTime: courseSessions.startTime,
        endTime: courseSessions.endTime,
      })
      .from(courseSessions)
      .innerJoin(courses, eq(courseSessions.courseId, courses.id))
      .where(
        and(
          eq(courses.status, 'assigned'),
          isNull(courses.archivedAt),
          or(
            inArray(courseSessions.lecturerId, candidateIds),
            inArray(courses.lecturerId, candidateIds),
          ),
        ),
      )
      .all()
    for (const existing of assignedSessions) {
      if (existing.courseId === course.id) continue
      const lecId = existing.sessionLecturerId ?? existing.courseLecturerId
      if (!lecId || conflictingLecturers.has(lecId)) continue
      if (sessions.some((cand) => sessionsOverlap(existing, cand))) {
        conflictingLecturers.add(lecId)
      }
    }

    const blackouts = tx
      .select()
      .from(calendarEvents)
      .where(and(inArray(calendarEvents.userId, candidateIds), eq(calendarEvents.kind, 'blackout')))
      .all()
    for (const b of blackouts) {
      if (conflictingLecturers.has(b.userId)) continue
      if (sessions.some((cand) => sessionsOverlap({ ...b, continuous: true }, cand))) {
        conflictingLecturers.add(b.userId)
      }
    }
  }

  const available = candidates.filter((lec) => !conflictingLecturers.has(lec.id))
  if (available.length === 0) return

  const courseLabels = safeJsonParse<string[]>(course.labelsJson, [])
  const skillMatched =
    courseLabels.length > 0
      ? available.filter(
          (lec) =>
            computeMatchedSkills(courseLabels, safeJsonParse<string[]>(lec.skillsJson ?? '[]', []))
              .length > 0,
        )
      : []

  // When claimMode === 'apply' and qualified skill-matching lecturers exist, target them exclusively.
  const targeted = course.claimMode === 'apply' && skillMatched.length > 0
  const recipients = (targeted ? skillMatched : available).map((lec) => lec.email)
  if (recipients.length === 0) return

  const modeHint =
    course.claimMode === 'apply'
      ? 'Bewerbungsmodus: Sie können sich mit 1 Klick im Portal bewerben; das Management bestätigt die Vergabe.'
      : 'Sie können diesen Kurs direkt im Portal übernehmen, da aktuell keine Terminüberschneidung vorliegt.'
  const skillLine = targeted
    ? `\nThemen-Match: Passend zu Ihrem Profil (${courseLabels.join(', ')}).`
    : ''

  enqueueEmailsInTx(
    tx,
    recipients,
    `[Luminovia] ${targeted ? 'Passende Ausschreibung' : 'Neuer Kurs verfügbar'}: ${course.title} (${course.courseCode})`,
    `Ein neuer Kurs wurde im Job Board veröffentlicht:\n\nKurs: ${course.title} (${course.courseCode})\nUnternehmen: ${company.name}\nZeitraum: ${course.firstStartDate} bis ${course.lastEndDate} (${course.totalDays} Tage)${skillLine}\n\n${modeHint}`,
    undefined,
    nowIso,
    { category: 'tender', link: '/board' },
  )
}

function summarizeSessions(
  sessions: ReadonlyArray<{
    startDate: string
    endDate: string
    startTime: string
    endTime: string
    label?: string
  }>,
): string {
  return sessions
    .map(
      (s) =>
        `${s.startDate}${s.endDate !== s.startDate ? `–${s.endDate}` : ''} ${s.startTime}–${s.endTime}${s.label ? ` (${s.label})` : ''}`,
    )
    .join('; ')
}

type DiffSessionShape = Pick<
  CourseSessionRow,
  'startDate' | 'endDate' | 'startTime' | 'endTime' | 'label'
>

/** Computes role-safe public course field diffs (strictly excludes prices, fees, margins, and internal notes). */
export function computeCoursePublicDiff(
  before: CourseRow,
  beforeSessions: readonly DiffSessionShape[],
  after: CourseRow,
  afterSessions: readonly DiffSessionShape[],
): CourseFieldChange[] {
  const changes: CourseFieldChange[] = []
  const compare = (field: string, prev: unknown, next: unknown) => {
    if (prev !== next) changes.push({ field, before: prev, after: next })
  }
  compare('title', before.title, after.title)
  compare('className', before.className, after.className)
  compare('description', before.description, after.description)
  compare('accessType', before.accessType, after.accessType)
  compare('credentialsProvided', before.credentialsProvided, after.credentialsProvided)
  compare('meetingLink', before.meetingLink ?? null, after.meetingLink ?? null)
  compare('requiresExam', before.requiresExam, after.requiresExam)
  compare('requiresCertification', before.requiresCertification, after.requiresCertification)
  compare('claimMode', before.claimMode, after.claimMode)
  compare('freeCancellationUntil', before.freeCancellationUntil, after.freeCancellationUntil)
  compare('status', before.status, after.status)
  const prevSched = summarizeSessions(beforeSessions)
  const nextSched = summarizeSessions(afterSessions)
  if (prevSched !== nextSched) {
    changes.push({ field: 'sessions', before: prevSched || '—', after: nextSched || '—' })
  }
  return changes
}

export function notifyCourseChangeInTx(
  tx: DbOrTx,
  course: CourseRow,
  companyEmail: string | undefined,
  actorName: string,
  nowIso: string,
  changes: readonly CourseFieldChange[] = [],
  wasAlreadyCancelled = false,
): void {
  const recipients = [...getActiveManagementEmailsInTx(tx)]
  if (companyEmail) recipients.push(companyEmail)
  const lecIds = new Set<string>()
  if (course.lecturerId) lecIds.add(course.lecturerId)
  for (const s of tx
    .select({ lecturerId: courseSessions.lecturerId })
    .from(courseSessions)
    .where(eq(courseSessions.courseId, course.id))
    .all()) {
    if (s.lecturerId) lecIds.add(s.lecturerId)
  }
  if (lecIds.size > 0) {
    const lecs = tx
      .select({ email: users.email, isActive: users.isActive })
      .from(users)
      .where(inArray(users.id, [...lecIds]))
      .all()
    for (const l of lecs) if (l.isActive) recipients.push(l.email)
  }
  const cancelled = course.status === 'cancelled' && !wasAlreadyCancelled
  const diffLines = changes.map((c) => `- ${c.field}: ${String(c.before)} → ${String(c.after)}`)
  const text = [
    `Der Kurs "${course.title}" (${course.courseCode}) wurde von ${actorName} ${cancelled ? 'storniert' : 'aktualisiert'}. Zeitraum: ${course.firstStartDate} bis ${course.lastEndDate}.`,
    ...(diffLines.length > 0 ? ['', 'Änderungen (Vorher → Nachher):', ...diffLines] : []),
  ].join('\n')
  const html =
    diffLines.length > 0
      ? `<p>Der Kurs <strong>${escapeHtml(course.title)} (${escapeHtml(course.courseCode)})</strong> wurde von ${escapeHtml(actorName)} ${cancelled ? 'storniert' : 'aktualisiert'}.</p>
         <table style="border-collapse:collapse;font-family:sans-serif;font-size:13px">
           <thead><tr><th style="text-align:left;padding:4px 8px;border-bottom:1px solid #ddd">Feld</th><th style="text-align:left;padding:4px 8px;border-bottom:1px solid #ddd">Vorher</th><th style="text-align:left;padding:4px 8px;border-bottom:1px solid #ddd">Nachher</th></tr></thead>
           <tbody>${changes.map((c) => `<tr><td style="padding:4px 8px"><strong>${escapeHtml(c.field)}</strong></td><td style="padding:4px 8px;color:#b91c1c;text-decoration:line-through">${escapeHtml(c.before)}</td><td style="padding:4px 8px;color:#15803d;font-weight:600">${escapeHtml(c.after)}</td></tr>`).join('')}</tbody>
         </table>`
      : undefined

  enqueueEmailsInTx(
    tx,
    recipients,
    `[Luminovia] Kurs ${cancelled ? 'storniert' : 'aktualisiert'}: ${course.title} (${course.courseCode})`,
    text,
    html,
    nowIso,
    { category: 'course', link: '/courses' },
  )
}

export function reopenAssignedCourseInTx(
  tx: DbOrTx,
  course: CourseRow,
  company: CompanyRow | undefined,
  nowIso: string,
  excludedLecturerId?: string,
): void {
  const removedSubIds = [
    ...new Set(
      tx
        .select({ lecturerId: courseSessions.lecturerId })
        .from(courseSessions)
        .where(eq(courseSessions.courseId, course.id))
        .all()
        .map((s) => s.lecturerId)
        .filter((id): id is string =>
          Boolean(id && id !== course.lecturerId && id !== excludedLecturerId),
        ),
    ),
  ]
  if (removedSubIds.length > 0) {
    const subs = tx
      .select({ email: users.email, isActive: users.isActive })
      .from(users)
      .where(inArray(users.id, removedSubIds))
      .all()
    enqueueEmailsInTx(
      tx,
      subs.filter((s) => s.isActive).map((s) => s.email),
      `[Luminovia] Vertretung aufgehoben: ${course.title} (${course.courseCode})`,
      `Der Kurs "${course.title}" (${course.courseCode}) wurde wieder zur Neuvergabe geöffnet; Ihre Einzeltermin-Vertretung wurde entsprechend aufgehoben.`,
      undefined,
      nowIso,
      { category: 'course', link: '/courses' },
    )
  }
  tx.update(courseSessions)
    .set({ lecturerId: null })
    .where(eq(courseSessions.courseId, course.id))
    .run()
  const reopened = tx
    .update(courses)
    .set({
      status: 'published',
      lecturerId: null,
      lecturerFeeCents: 0,
      payoutSplitsJson: '[]',
      applicantsJson: '[]',
      clientBillingStatus: 'unbilled',
      clientInvoicedAt: null,
      clientPaidAt: null,
      termsConfirmedAt: null,
      reminderSentAt: null,
      startNotificationSentAt: null,
      updatedAt: nowIso,
    })
    .where(eq(courses.id, course.id))
    .returning()
    .get()
  if (!company) return
  const sessions = tx
    .select()
    .from(courseSessions)
    .where(eq(courseSessions.courseId, course.id))
    .all()
  notifyAvailableLecturersInTx(
    tx,
    reopened ?? course,
    company,
    sessions,
    nowIso,
    excludedLecturerId,
  )
}

export function dispatchCourseUpdateNotificationsInTx(
  tx: DbOrTx,
  params: {
    actorName: string
    existing: CourseRow
    updated: CourseRow
    company: CompanyRow
    previousCompany: Pick<CompanyRow, 'name' | 'contactEmail'> | undefined
    companyChanged: boolean
    sortedSessions: SessionDateRange[]
    publicDiffs: CourseFieldChange[]
    nowIso: string
  },
): void {
  const {
    actorName,
    existing,
    updated,
    company,
    previousCompany,
    companyChanged,
    sortedSessions,
    publicDiffs,
    nowIso,
  } = params
  if (companyChanged && previousCompany?.contactEmail && existing.status !== 'draft') {
    enqueueEmailInTx(tx, {
      to: previousCompany.contactEmail,
      subject: `[Luminovia] Kurszuordnung geändert: ${updated.title} (${updated.courseCode})`,
      text: `Der Kurs "${updated.title}" (${updated.courseCode}) wurde von ${actorName} aus Ihrem Unternehmenskonto (${previousCompany.name}) entfernt.`,
      nowIso,
      category: 'course',
      link: '/courses',
    })
  }
  let notified = false
  if (existing.status === 'draft' && updated.status === 'published' && !updated.lecturerId) {
    enqueueEmailsInTx(
      tx,
      [...getActiveManagementEmailsInTx(tx), company.contactEmail],
      `[Luminovia] Kurs veröffentlicht: ${updated.title} (${updated.courseCode})`,
      `Der Kurs "${updated.title}" (${updated.courseCode}) wurde im Job Board veröffentlicht.`,
      undefined,
      nowIso,
    )
    notifyAvailableLecturersInTx(tx, updated, company, sortedSessions, nowIso)
    notified = true
  } else if (
    (updated.status === 'assigned' || updated.status === 'completed') &&
    updated.lecturerId &&
    (existing.lecturerId !== updated.lecturerId ||
      (existing.status !== 'assigned' && existing.status !== 'completed'))
  ) {
    const assignedLecturer = tx
      .select({ email: users.email, name: users.name })
      .from(users)
      .where(eq(users.id, updated.lecturerId))
      .get()
    if (assignedLecturer) {
      enqueueEmailInTx(tx, {
        to: assignedLecturer.email,
        subject: `[Luminovia] Kurs zugewiesen: ${updated.title} (${updated.courseCode})`,
        text: `Hallo ${assignedLecturer.name},\n\nIhnen wurde der Kurs "${updated.title}" (${updated.courseCode}) bei ${company.name} verbindlich zugewiesen.\nZeitraum: ${updated.firstStartDate} bis ${updated.lastEndDate} (${updated.totalDays} Tage).`,
        nowIso,
      })
    }
    if (existing.status === 'draft') {
      enqueueEmailsInTx(
        tx,
        [...getActiveManagementEmailsInTx(tx), company.contactEmail],
        `[Luminovia] Kurs angelegt & zugewiesen: ${updated.title} (${updated.courseCode})`,
        `Der Kurs "${updated.title}" (${updated.courseCode}) wurde für ${company.name} angelegt und direkt an ${assignedLecturer?.name ?? updated.lecturerId} zugewiesen.`,
        undefined,
        nowIso,
      )
    } else if (existing.lecturerId !== updated.lecturerId) {
      enqueueEmailInTx(tx, {
        to: company.contactEmail,
        subject: `[Luminovia] Dozent zugewiesen: ${updated.title} (${updated.courseCode})`,
        text: `Für den Kurs "${updated.title}" (${updated.courseCode}) wurde ${assignedLecturer?.name ?? updated.lecturerId} von ${actorName} als Dozent zugewiesen.`,
        nowIso,
        category: 'course',
        link: '/courses',
      })
    }
    if (existing.lecturerId && existing.lecturerId !== updated.lecturerId) {
      const prev = tx
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, existing.lecturerId))
        .get()
      if (prev) {
        enqueueEmailInTx(tx, {
          to: prev.email,
          subject: `[Luminovia] Kurszuweisung aufgehoben: ${updated.title} (${updated.courseCode})`,
          text: `Ihre Zuweisung für den Kurs "${updated.title}" (${updated.courseCode}) wurde aufgehoben.`,
          nowIso,
        })
      }
    }
    notified = true
  } else if (existing.lecturerId && !updated.lecturerId) {
    const prev = tx
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, existing.lecturerId))
      .get()
    if (prev) {
      enqueueEmailInTx(tx, {
        to: prev.email,
        subject: `[Luminovia] Kurszuweisung aufgehoben: ${updated.title} (${updated.courseCode})`,
        text: `Ihre Zuweisung für den Kurs "${updated.title}" (${updated.courseCode}) wurde aufgehoben.`,
        nowIso,
      })
    }
    notifyCourseChangeInTx(
      tx,
      updated,
      company.contactEmail,
      actorName,
      nowIso,
      publicDiffs,
      existing.status === 'cancelled',
    )
    if (updated.status === 'published') {
      notifyAvailableLecturersInTx(
        tx,
        updated,
        company,
        sortedSessions,
        nowIso,
        existing.lecturerId,
      )
    }
    notified = true
  }
  if (!notified && existing.status !== 'draft' && publicDiffs.length > 0) {
    notifyCourseChangeInTx(
      tx,
      updated,
      company.contactEmail,
      actorName,
      nowIso,
      publicDiffs,
      existing.status === 'cancelled',
    )
  }
}

export function notifyCourseAssignmentInTx(
  tx: DbOrTx,
  params: {
    course: CourseRow
    company: CompanyRow | undefined
    sessions: readonly CourseSessionRow[]
    targetUser: { id: string; name: string; email: string }
    lockedFee: number
    profile: { phone?: string | null; headline?: string | null } | undefined
    latestCv: { id: string; originalName: string } | undefined
    nowIso: string
  },
): void {
  const { course, company, sessions, targetUser, lockedFee, profile, latestCv, nowIso } = params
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
    nowIso,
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
      nowIso,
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
    nowIso,
    { category: 'course', link: '/courses' },
  )
}
