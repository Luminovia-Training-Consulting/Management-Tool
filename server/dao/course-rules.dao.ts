import { and, asc, eq, inArray, like } from 'drizzle-orm'
import {
  companies,
  companyLecturerBlocks,
  courses,
  courseSessions,
  lecturerProfiles,
  users,
} from '../db/schema'
import type { CompanyRow, CourseRow, CourseSessionRow, LecturerProfileRow } from '../db/schema'
import { isManagementRole } from '../../shared/schemas/common'
import type {
  AccessType,
  CoursePayoutMode,
  CourseStatus,
  LuminoviaTone,
} from '../../shared/schemas/common'
import type { CourseSessionInput } from '../../shared/schemas/courses'
import {
  addBerlinDays,
  classifyCourseTimeline,
  countInclusiveDays,
  formatBerlinDate,
  sessionsOverlap,
} from '../../shared/utils/dates'
import type { SessionDateRange } from '../../shared/utils/dates'
import { computeLecturerFeeCents } from '../../shared/utils/money'
import type { AppDatabase } from '../db/client'
import {
  DaoError,
  enqueueEmailsInTx,
  getActiveManagementEmailsInTx,
  isLecturerUserSql,
  nextSequentialCode,
  safeJsonParse,
} from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'
import { getDefaultPlatformShareBps } from './settings.dao'

export interface ComputedSchedule {
  firstStartDate: string
  lastEndDate: string
  totalDays: number
  sortedSessions: Array<{
    startDate: string
    endDate: string
    startTime: string
    endTime: string
    label: string
    sortOrder: number
  }>
}

interface CourseSessionDto {
  id: string
  courseId: string
  startDate: string
  endDate: string
  startTime: string
  endTime: string
  label: string
  sortOrder: number
}

export interface CourseDto {
  id: string
  courseCode: string
  companyId: string
  companyName: string
  companyCode: string
  companyTone: LuminoviaTone
  companyLogoFileId: string | null
  lecturerId: string | null
  lecturerName: string | null
  lecturerAvatarFileId: string | null
  templateId: string | null
  title: string
  description: string
  className: string
  labels: string[]
  status: CourseStatus
  requiresExam: boolean
  requiresCertification: boolean
  accessType: AccessType
  credentialsProvided: boolean
  meetingLink: string | null
  firstStartDate: string
  lastEndDate: string
  totalDays: number
  termsConfirmedAt: string | null
  reminderSentAt: string | null
  timeline: 'current' | 'upcoming' | 'past'
  sessions: CourseSessionDto[]
  createdAt: string
  updatedAt: string
  companyPriceCents?: number
  lecturerPayoutMode?: CoursePayoutMode
  lecturerPayoutValue?: number | null
  lecturerFeeCents?: number
  marginCents?: number
  platformSharePercent?: number
  internalNotes?: string
  isOpenJob?: boolean
  hasConflict?: boolean
}

export interface LecturerPreviewContext {
  db: DbOrTx
  profile: LecturerProfileRow | undefined
  assignedSessions: CourseSessionRow[]
  defaultPlatformShareBps?: number
}

export function generateCourseCodeInTx(
  tx: DbOrTx,
  year = Number(formatBerlinDate().slice(0, 4)),
): string {
  const prefix = `KRS-${year}-`
  const codes = tx
    .select({ courseCode: courses.courseCode })
    .from(courses)
    .where(like(courses.courseCode, `${prefix}%`))
    .all()
    .map((r) => r.courseCode)
  return nextSequentialCode(codes, prefix)
}

export function computeCourseSchedule(sessions: CourseSessionInput[]): ComputedSchedule {
  if (sessions.length === 0) {
    throw new DaoError(400, 'SESSIONS_REQUIRED', 'At least one course session is required')
  }
  const sorted = [...sessions].sort(
    (a, b) =>
      a.startDate.localeCompare(b.startDate) ||
      a.startTime.localeCompare(b.startTime) ||
      a.endDate.localeCompare(b.endDate),
  )
  let firstStartDate = sorted[0]!.startDate
  let lastEndDate = sorted[0]!.endDate
  const uniqueDates = new Set<string>()
  let fallbackTotal = 0
  let useFallback = false

  for (const s of sorted) {
    if (s.endDate < s.startDate) {
      throw new DaoError(400, 'INVALID_SESSION_RANGE', 'Session endDate must be >= startDate')
    }
    if (s.startDate < firstStartDate) firstStartDate = s.startDate
    if (s.endDate > lastEndDate) lastEndDate = s.endDate
    const days = countInclusiveDays(s.startDate, s.endDate)
    if (days > 366 || useFallback) {
      useFallback = true
      fallbackTotal += days
    } else {
      for (let i = 0; i < days; i++) uniqueDates.add(addBerlinDays(s.startDate, i))
    }
  }
  return {
    firstStartDate,
    lastEndDate,
    totalDays: Math.max(1, useFallback ? fallbackTotal : uniqueDates.size),
    sortedSessions: sorted.map((s, idx) => ({
      startDate: s.startDate,
      endDate: s.endDate,
      startTime: s.startTime || '09:00',
      endTime: s.endTime || '17:00',
      label: s.label?.trim() ?? '',
      sortOrder: idx,
    })),
  }
}

export function resolveCourseLecturerFeeInTx(
  tx: DbOrTx,
  params: {
    companyPriceCents: number
    totalDays: number
    lecturerPayoutMode: CoursePayoutMode
    lecturerPayoutValue: number | null | undefined
    lecturerId: string | null
    previewProfile?: LecturerProfileRow | null
    defaultPlatformShareBps?: number
    skipRoleLookup?: boolean
  },
): number {
  if (
    params.lecturerPayoutMode !== 'auto' &&
    params.lecturerPayoutValue !== null &&
    params.lecturerPayoutValue !== undefined
  ) {
    return computeLecturerFeeCents({
      companyPriceCents: params.companyPriceCents,
      mode: params.lecturerPayoutMode,
      value: params.lecturerPayoutValue,
      totalDays: params.totalDays,
    })
  }
  let profile: LecturerProfileRow | undefined | null = params.previewProfile
  if (profile === undefined && params.lecturerId) {
    profile = tx
      .select()
      .from(lecturerProfiles)
      .where(eq(lecturerProfiles.userId, params.lecturerId))
      .get()
  }
  if (!profile && params.lecturerId && !params.skipRoleLookup) {
    const user = tx
      .select({ role: users.role })
      .from(users)
      .where(eq(users.id, params.lecturerId))
      .get()
    if (user && isManagementRole(user.role)) return 0
  }
  const shareBps = params.defaultPlatformShareBps ?? getDefaultPlatformShareBps(tx as AppDatabase)
  const fallbackBps = Math.max(0, 10000 - shareBps)
  return computeLecturerFeeCents({
    companyPriceCents: params.companyPriceCents,
    mode: profile?.payoutMode ?? 'percent',
    value: profile?.payoutValue ?? fallbackBps,
    totalDays: params.totalDays,
  })
}

export function hasLecturerOverlapInTx(
  tx: DbOrTx,
  lecturerId: string,
  candidateSessions: SessionDateRange[],
  excludeCourseId?: string,
): { overlap: boolean; conflictingCourseCode?: string; conflictingTitle?: string } {
  const assignedCourses = tx
    .select({ id: courses.id, courseCode: courses.courseCode, title: courses.title })
    .from(courses)
    .where(and(eq(courses.lecturerId, lecturerId), eq(courses.status, 'assigned')))
    .all()
    .filter((c) => c.id !== excludeCourseId)
  if (assignedCourses.length === 0) return { overlap: false }

  const courseById = new Map(assignedCourses.map((c) => [c.id, c]))
  const existingSessions = tx
    .select()
    .from(courseSessions)
    .where(
      inArray(
        courseSessions.courseId,
        assignedCourses.map((c) => c.id),
      ),
    )
    .all()

  for (const existing of existingSessions) {
    for (const candidate of candidateSessions) {
      if (sessionsOverlap(existing, candidate)) {
        const conflict = courseById.get(existing.courseId)
        return {
          overlap: true,
          conflictingCourseCode: conflict?.courseCode,
          conflictingTitle: conflict?.title,
        }
      }
    }
  }
  return { overlap: false }
}

export function isLecturerBlockedInTx(tx: DbOrTx, companyId: string, lecturerId: string): boolean {
  return Boolean(
    tx
      .select({ id: companyLecturerBlocks.id })
      .from(companyLecturerBlocks)
      .where(
        and(
          eq(companyLecturerBlocks.companyId, companyId),
          eq(companyLecturerBlocks.lecturerId, lecturerId),
        ),
      )
      .get(),
  )
}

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
    .where(and(eq(users.id, opts.lecturerId), isLecturerUserSql(), eq(users.isActive, true)))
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
    .where(and(eq(users.isActive, true), eq(users.canBookCourses, true), isLecturerUserSql()))
    .all()
  const blockedIds = new Set(
    tx
      .select({ lecturerId: companyLecturerBlocks.lecturerId })
      .from(companyLecturerBlocks)
      .where(eq(companyLecturerBlocks.companyId, course.companyId))
      .all()
      .map((b) => b.lecturerId),
  )
  const candidates = activeLecturers.filter(
    (lec) => lec.id !== excludeLecturerId && !blockedIds.has(lec.id),
  )
  if (candidates.length === 0) return

  // Batch-load assigned courses & sessions for all candidates in 2 queries (zero N+1).
  const candidateIds = candidates.map((c) => c.id)
  const assignedCourses = tx
    .select({ id: courses.id, lecturerId: courses.lecturerId })
    .from(courses)
    .where(and(inArray(courses.lecturerId, candidateIds), eq(courses.status, 'assigned')))
    .all()
    .filter((c) => c.id !== course.id && c.lecturerId !== null)

  const courseToLecturer = new Map(assignedCourses.map((c) => [c.id, c.lecturerId!]))
  const conflictingLecturers = new Set<string>()
  if (assignedCourses.length > 0 && sessions.length > 0) {
    const existingSessions = tx
      .select({
        courseId: courseSessions.courseId,
        startDate: courseSessions.startDate,
        endDate: courseSessions.endDate,
        startTime: courseSessions.startTime,
        endTime: courseSessions.endTime,
      })
      .from(courseSessions)
      .where(
        inArray(
          courseSessions.courseId,
          assignedCourses.map((c) => c.id),
        ),
      )
      .all()
    for (const existing of existingSessions) {
      const lecId = courseToLecturer.get(existing.courseId)
      if (!lecId || conflictingLecturers.has(lecId)) continue
      if (sessions.some((cand) => sessionsOverlap(existing, cand))) {
        conflictingLecturers.add(lecId)
      }
    }
  }

  const eligibleEmails = candidates
    .filter((lec) => !conflictingLecturers.has(lec.id))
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

export function notifyCourseChangeInTx(
  tx: DbOrTx,
  course: CourseRow,
  companyEmail: string | undefined,
  actorName: string,
  nowIso: string,
): void {
  const recipients = [...getActiveManagementEmailsInTx(tx)]
  if (companyEmail) recipients.push(companyEmail)
  if (course.lecturerId) {
    const lec = tx
      .select({ email: users.email, isActive: users.isActive })
      .from(users)
      .where(eq(users.id, course.lecturerId))
      .get()
    if (lec?.isActive) recipients.push(lec.email)
  }
  const cancelled = course.status === 'cancelled'
  enqueueEmailsInTx(
    tx,
    recipients,
    `[Luminovia] Kurs ${cancelled ? 'storniert' : 'aktualisiert'}: ${course.title} (${course.courseCode})`,
    `Der Kurs "${course.title}" (${course.courseCode}) wurde von ${actorName} ${cancelled ? 'storniert' : 'aktualisiert'}. Zeitraum: ${course.firstStartDate} bis ${course.lastEndDate}.`,
    undefined,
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
  tx.update(courses)
    .set({
      status: 'published',
      lecturerId: null,
      lecturerFeeCents: 0,
      termsConfirmedAt: null,
      reminderSentAt: null,
      startNotificationSentAt: null,
      updatedAt: nowIso,
    })
    .where(eq(courses.id, course.id))
    .run()
  if (!company) return
  const sessions = tx
    .select()
    .from(courseSessions)
    .where(eq(courseSessions.courseId, course.id))
    .all()
  notifyAvailableLecturersInTx(tx, course, company, sessions, nowIso, excludedLecturerId)
}

export function mapCourseDto(
  actor: SessionActor,
  course: CourseRow,
  company: CompanyRow | undefined,
  lecturer: { name: string; avatarFileId?: string | null } | null,
  sessions: CourseSessionRow[],
  todayBerlin: string,
  lecturerContext?: LecturerPreviewContext,
): CourseDto {
  const base: CourseDto = {
    id: course.id,
    courseCode: course.courseCode,
    companyId: course.companyId,
    companyName: company?.name ?? 'Unknown',
    companyCode: company?.code ?? 'UNK',
    companyTone: company?.labelTone ?? 'slate',
    companyLogoFileId: company?.logoFileId ?? null,
    lecturerId: course.lecturerId,
    lecturerName: lecturer?.name ?? null,
    lecturerAvatarFileId: lecturer?.avatarFileId ?? null,
    templateId: course.templateId,
    title: course.title,
    description: course.description,
    className: course.className,
    labels: safeJsonParse<string[]>(course.labelsJson, []),
    status: course.status,
    requiresExam: course.requiresExam,
    requiresCertification: course.requiresCertification,
    accessType: course.accessType,
    credentialsProvided: course.credentialsProvided,
    meetingLink: course.meetingLink,
    firstStartDate: course.firstStartDate,
    lastEndDate: course.lastEndDate,
    totalDays: course.totalDays,
    termsConfirmedAt: course.termsConfirmedAt,
    reminderSentAt: course.reminderSentAt,
    timeline: classifyCourseTimeline(course.firstStartDate, course.lastEndDate, todayBerlin),
    sessions: sessions.map((s) => ({
      id: s.id,
      courseId: s.courseId,
      startDate: s.startDate,
      endDate: s.endDate,
      startTime: s.startTime,
      endTime: s.endTime,
      label: s.label,
      sortOrder: s.sortOrder,
    })),
    createdAt: course.createdAt,
    updatedAt: course.updatedAt,
  }

  if (isManagementRole(actor.role)) {
    const marginCents = course.companyPriceCents - course.lecturerFeeCents
    base.companyPriceCents = course.companyPriceCents
    base.lecturerPayoutMode = course.lecturerPayoutMode
    base.lecturerPayoutValue = course.lecturerPayoutValue
    base.lecturerFeeCents = course.lecturerFeeCents
    base.marginCents = marginCents
    base.platformSharePercent =
      course.companyPriceCents > 0
        ? Math.round((marginCents / course.companyPriceCents) * 1000) / 10
        : 100
    base.internalNotes = course.internalNotes
    if (actor.isLecturer) {
      const isOpenJob = course.status === 'published' && course.lecturerId === null
      base.isOpenJob = isOpenJob
      base.hasConflict = isOpenJob
        ? (lecturerContext?.assignedSessions ?? []).some((ex) =>
            sessions.some((cand) => sessionsOverlap(ex, cand)),
          )
        : false
    }
    return base
  }
  if (actor.role === 'company') {
    base.companyPriceCents = course.companyPriceCents
    return base
  }

  const isOpenJob = course.status === 'published' && course.lecturerId === null
  base.isOpenJob = isOpenJob
  if (isOpenJob) {
    base.meetingLink = null
  }
  if (isOpenJob && lecturerContext) {
    base.lecturerFeeCents = resolveCourseLecturerFeeInTx(lecturerContext.db, {
      companyPriceCents: course.companyPriceCents,
      totalDays: course.totalDays,
      lecturerPayoutMode: course.lecturerPayoutMode,
      lecturerPayoutValue: course.lecturerPayoutValue,
      lecturerId: actor.id,
      previewProfile: lecturerContext.profile ?? null,
      defaultPlatformShareBps: lecturerContext.defaultPlatformShareBps,
      skipRoleLookup: true,
    })
    base.hasConflict = lecturerContext.assignedSessions.some((existing) =>
      sessions.some((cand) => sessionsOverlap(existing, cand)),
    )
  } else {
    base.lecturerFeeCents = course.lecturerFeeCents
    base.hasConflict = false
  }
  return base
}

export function loadCourseDtoInTx(tx: DbOrTx, actor: SessionActor, courseId: string): CourseDto {
  const course = tx.select().from(courses).where(eq(courses.id, courseId)).get()
  if (!course) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
  const company = tx.select().from(companies).where(eq(companies.id, course.companyId)).get()
  const lecturer = course.lecturerId
    ? (tx
        .select({ name: users.name, avatarFileId: users.avatarFileId })
        .from(users)
        .where(eq(users.id, course.lecturerId))
        .get() ?? null)
    : null
  const sessions = tx
    .select()
    .from(courseSessions)
    .where(eq(courseSessions.courseId, course.id))
    .orderBy(asc(courseSessions.sortOrder), asc(courseSessions.startDate))
    .all()

  let lecturerContext: LecturerPreviewContext | undefined
  if (actor.role === 'lecturer' || actor.isLecturer) {
    const profile = tx
      .select()
      .from(lecturerProfiles)
      .where(eq(lecturerProfiles.userId, actor.id))
      .get()
    const assignedIds = tx
      .select({ id: courses.id })
      .from(courses)
      .where(and(eq(courses.lecturerId, actor.id), eq(courses.status, 'assigned')))
      .all()
      .filter((c) => c.id !== course.id)
      .map((c) => c.id)
    const assignedSessions =
      assignedIds.length > 0
        ? tx
            .select()
            .from(courseSessions)
            .where(inArray(courseSessions.courseId, assignedIds))
            .all()
        : []
    lecturerContext = {
      db: tx,
      profile,
      assignedSessions,
      defaultPlatformShareBps:
        actor.role === 'lecturer' ? getDefaultPlatformShareBps(tx as AppDatabase) : undefined,
    }
  }
  return mapCourseDto(
    actor,
    course,
    company,
    lecturer,
    sessions,
    formatBerlinDate(),
    lecturerContext,
  )
}
