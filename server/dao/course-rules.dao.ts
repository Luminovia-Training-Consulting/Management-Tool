import { and, asc, eq, inArray, isNull, like, or } from 'drizzle-orm'
import {
  calendarEvents,
  companies,
  companyLecturerBlocks,
  courses,
  courseSessions,
  lecturerProfiles,
  users,
} from '../db/schema'
import type { CompanyRow, CourseRow, CourseSessionRow, LecturerProfileRow } from '../db/schema'
import { isLecturerRole, isManagementRole, isSeniorLecturerRole } from '../../shared/schemas/common'
import type {
  AccessType,
  CancellationBillingMode,
  ClaimMode,
  ClientBillingStatus,
  CoursePayoutMode,
  CourseStatus,
  CurrencyCode,
  LuminoviaTone,
  UserRole,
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
import { computeLecturerFeeCents, prorateSplitsBySessionDays } from '../../shared/utils/money'
import type { AppDatabase } from '../db/client'
import { DaoError, isLecturerUserSql, nextSequentialCode, safeJsonParse } from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'
import { computeMatchedSkills } from './course-notifications.dao'
import { getDefaultPlatformShareBps } from './settings.dao'

export {
  computeCoursePublicDiff,
  dispatchCourseUpdateNotificationsInTx,
  notifyAvailableLecturersInTx,
  notifyCourseChangeInTx,
  reopenAssignedCourseInTx,
} from './course-notifications.dao'

interface CourseApplicantRecord {
  lecturerId: string
  appliedAt: string
  note: string
  status: 'pending' | 'rejected'
}

export interface CourseApplicantDto extends CourseApplicantRecord {
  lecturerName: string
  lecturerEmail: string
  lecturerAvatarFileId: string | null
  skills: string[]
}

export interface CoursePayoutSplitRecord {
  lecturerId: string
  amountCents: number
  days?: number
  note?: string
}

export interface CoursePayoutSplitDto extends CoursePayoutSplitRecord {
  lecturerName: string
}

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
    lecturerId: string | null
    sortOrder: number
  }>
}

interface CourseSessionDto {
  id: string
  courseId: string
  lecturerId: string | null
  lecturerName: string | null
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
  currency: CurrencyCode
  claimMode: ClaimMode
  status: CourseStatus
  requiresExam: boolean
  requiresCertification: boolean
  accessType: AccessType
  credentialsProvided: boolean
  meetingLink: string | null
  firstStartDate: string
  lastEndDate: string
  totalDays: number
  freeCancellationUntil: string | null
  termsConfirmedAt: string | null
  reminderSentAt: string | null
  completedAt: string | null
  archivedAt: string | null
  timeline: 'current' | 'upcoming' | 'past'
  sessions: CourseSessionDto[]
  substituteCount: number
  createdAt: string
  updatedAt: string
  companyPriceCents?: number
  lecturerPayoutMode?: CoursePayoutMode
  lecturerPayoutValue?: number | null
  seniorLecturerPayoutValue?: number | null
  lecturerEmail?: string | null
  lecturerFeeCents?: number
  marginCents?: number
  platformSharePercent?: number
  internalNotes?: string
  clientBillingStatus?: ClientBillingStatus
  clientInvoicedAt?: string | null
  clientPaidAt?: string | null
  cancellationBilling?: CancellationBillingMode
  deliveryNote?: string
  applicants?: CourseApplicantDto[]
  applicationCount?: number
  myApplicationStatus?: 'pending' | 'rejected' | null
  payoutSplits?: CoursePayoutSplitDto[]
  myPayoutSplit?: CoursePayoutSplitDto | null
  matchedSkills?: string[]
  isOpenJob?: boolean
  hasConflict?: boolean
  hasBlackoutConflict?: boolean
}

export interface LecturerPreviewContext {
  db: DbOrTx
  actorRole?: UserRole
  profile: LecturerProfileRow | undefined
  assignedSessions: SessionDateRange[]
  blackoutEvents: SessionDateRange[]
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
      if (!useFallback) {
        useFallback = true
        fallbackTotal = uniqueDates.size
      }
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
      lecturerId: s.lecturerId ?? null,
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
    seniorLecturerPayoutValue?: number | null
    companyId?: string | null
    company?: Pick<
      CompanyRow,
      'defaultLecturerPayoutMode' | 'defaultLecturerPayoutValue' | 'defaultSeniorPayoutValue'
    > | null
    lecturerId: string | null
    lecturerRole?: UserRole | null
    previewProfile?: LecturerProfileRow | null
    defaultPlatformShareBps?: number
    skipRoleLookup?: boolean
  },
): number {
  let effectiveRole: UserRole | null = params.lecturerRole ?? null
  if (!effectiveRole && params.lecturerId && !params.skipRoleLookup) {
    effectiveRole =
      tx.select({ role: users.role }).from(users).where(eq(users.id, params.lecturerId)).get()
        ?.role ?? null
  }
  const isSenior = isSeniorLecturerRole(effectiveRole)

  // Priority 1: explicit course-level payout override
  if (params.lecturerPayoutMode !== 'auto') {
    const courseVal =
      isSenior && params.seniorLecturerPayoutValue != null
        ? params.seniorLecturerPayoutValue
        : params.lecturerPayoutValue
    if (courseVal !== null && courseVal !== undefined) {
      return computeLecturerFeeCents({
        companyPriceCents: params.companyPriceCents,
        mode: params.lecturerPayoutMode,
        value: courseVal,
        totalDays: params.totalDays,
      })
    }
  }

  let profile: LecturerProfileRow | undefined | null = params.previewProfile
  if (profile === undefined && params.lecturerId) {
    profile = tx
      .select()
      .from(lecturerProfiles)
      .where(eq(lecturerProfiles.userId, params.lecturerId))
      .get()
  }

  // Dual-role management accounts defaulting to 0 € keep 100% platform share even under company flat-rate rules
  if (
    effectiveRole &&
    isManagementRole(effectiveRole) &&
    (!profile || (profile.payoutMode === 'fixed' && profile.payoutValue === 0))
  ) {
    return 0
  }

  // Priority 2: company-level default payout rule ("egal wie" override, e.g. CBW €2,000 standard / €2,500 senior)
  const companyRule =
    params.company !== undefined
      ? params.company
      : params.companyId
        ? tx
            .select({
              defaultLecturerPayoutMode: companies.defaultLecturerPayoutMode,
              defaultLecturerPayoutValue: companies.defaultLecturerPayoutValue,
              defaultSeniorPayoutValue: companies.defaultSeniorPayoutValue,
            })
            .from(companies)
            .where(eq(companies.id, params.companyId))
            .get()
        : null
  if (companyRule && companyRule.defaultLecturerPayoutMode !== 'auto') {
    const companyVal =
      isSenior && companyRule.defaultSeniorPayoutValue != null
        ? companyRule.defaultSeniorPayoutValue
        : companyRule.defaultLecturerPayoutValue
    if (companyVal !== null && companyVal !== undefined) {
      return computeLecturerFeeCents({
        companyPriceCents: params.companyPriceCents,
        mode: companyRule.defaultLecturerPayoutMode,
        value: companyVal,
        totalDays: params.totalDays,
      })
    }
  }

  // Priority 3: lecturer profile or role/platform default
  const shareBps = params.defaultPlatformShareBps ?? getDefaultPlatformShareBps(tx as AppDatabase)
  const fallbackBps = isSenior ? 6250 : Math.max(0, 10000 - shareBps)
  return computeLecturerFeeCents({
    companyPriceCents: params.companyPriceCents,
    mode: profile?.payoutMode ?? 'percent',
    value: profile?.payoutValue ?? fallbackBps,
    totalDays: params.totalDays,
  })
}

export function parseApplicants(rawJson: string): CourseApplicantRecord[] {
  const arr = safeJsonParse<unknown[]>(rawJson, [])
  if (!Array.isArray(arr)) return []
  return arr.filter(
    (x): x is CourseApplicantRecord =>
      Boolean(x) &&
      typeof x === 'object' &&
      typeof (x as CourseApplicantRecord).lecturerId === 'string',
  )
}

export function parsePayoutSplits(rawJson: string): CoursePayoutSplitRecord[] {
  const arr = safeJsonParse<unknown[]>(rawJson, [])
  if (!Array.isArray(arr)) return []
  return arr.filter(
    (x): x is CoursePayoutSplitRecord =>
      Boolean(x) &&
      typeof x === 'object' &&
      typeof (x as CoursePayoutSplitRecord).lecturerId === 'string' &&
      typeof (x as CoursePayoutSplitRecord).amountCents === 'number',
  )
}

export function hasLecturerOverlapInTx(
  tx: DbOrTx,
  lecturerId: string,
  candidateSessions: SessionDateRange[],
  excludeCourseId?: string,
  excludeSessionIds?: readonly string[],
): {
  overlap: boolean
  reason?: 'course' | 'blackout'
  conflictingCourseCode?: string
  conflictingTitle?: string
} {
  if (candidateSessions.length === 0) return { overlap: false }
  const excludedSess = new Set(excludeSessionIds ?? [])

  // Effective assigned sessions respect session-level substitute overrides (session.lecturerId ?? course.lecturerId).
  const activeSessions = tx
    .select({
      sessionId: courseSessions.id,
      courseId: courseSessions.courseId,
      courseCode: courses.courseCode,
      title: courses.title,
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
          eq(courseSessions.lecturerId, lecturerId),
          and(isNull(courseSessions.lecturerId), eq(courses.lecturerId, lecturerId)),
        ),
      ),
    )
    .all()

  for (const existing of activeSessions) {
    if (excludeCourseId && existing.courseId === excludeCourseId) {
      if (excludedSess.size === 0 || excludedSess.has(existing.sessionId)) continue
    } else if (excludedSess.has(existing.sessionId)) {
      continue
    }
    for (const candidate of candidateSessions) {
      if (sessionsOverlap(existing, candidate)) {
        return {
          overlap: true,
          reason: 'course',
          conflictingCourseCode: existing.courseCode,
          conflictingTitle: existing.title,
        }
      }
    }
  }

  const blackouts = tx
    .select()
    .from(calendarEvents)
    .where(and(eq(calendarEvents.userId, lecturerId), eq(calendarEvents.kind, 'blackout')))
    .all()
  for (const b of blackouts) {
    for (const candidate of candidateSessions) {
      if (sessionsOverlap({ ...b, continuous: true }, candidate)) {
        return {
          overlap: true,
          reason: 'blackout',
          conflictingTitle: b.title,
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
    excludeSessionIds?: readonly string[]
    notFoundMessage: string
    blockMessage: string
    exposeConflictDetails?: boolean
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
      opts.excludeSessionIds,
    )
    if (conflict.overlap) {
      if (conflict.reason === 'blackout') {
        throw new DaoError(
          409,
          'BLACKOUT_CONFLICT',
          opts.exposeConflictDetails
            ? `Lecturer has a blackout period (${conflict.conflictingTitle ?? 'Unavailable'})`
            : 'Lecturer has a blackout period',
        )
      }
      throw new DaoError(
        409,
        'CALENDAR_OVERLAP',
        opts.exposeConflictDetails
          ? `Lecturer already has an overlapping course (${conflict.conflictingCourseCode ?? ''})`
          : 'Lecturer already has an overlapping course',
      )
    }
  }
}

export function mapCourseDto(
  actor: SessionActor,
  course: CourseRow,
  company: CompanyRow | undefined,
  lecturer: { name: string; avatarFileId?: string | null } | null,
  sessions: CourseSessionRow[],
  todayBerlin: string,
  lecturerContext?: LecturerPreviewContext,
  userNames?: ReadonlyMap<string, { name: string; email: string; avatarFileId: string | null }>,
  lecturerSkillsMap?: ReadonlyMap<string, string[]>,
): CourseDto {
  const labels = safeJsonParse<string[]>(course.labelsJson, [])
  const rawApplicants = parseApplicants(course.applicantsJson)
  const rawSplits = parsePayoutSplits(course.payoutSplitsJson)
  const substituteIds = new Set(
    sessions
      .map((s) => s.lecturerId)
      .filter((id): id is string => Boolean(id && id !== course.lecturerId)),
  )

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
    labels,
    currency: course.currency,
    claimMode: course.claimMode,
    status: course.status,
    requiresExam: course.requiresExam,
    requiresCertification: course.requiresCertification,
    accessType: course.accessType,
    credentialsProvided: course.credentialsProvided,
    meetingLink: course.meetingLink,
    firstStartDate: course.firstStartDate,
    lastEndDate: course.lastEndDate,
    totalDays: course.totalDays,
    freeCancellationUntil: course.freeCancellationUntil,
    termsConfirmedAt: course.termsConfirmedAt,
    reminderSentAt: course.reminderSentAt,
    completedAt: course.completedAt,
    archivedAt: course.archivedAt,
    timeline: classifyCourseTimeline(course.firstStartDate, course.lastEndDate, todayBerlin),
    sessions: sessions.map((s) => ({
      id: s.id,
      courseId: s.courseId,
      lecturerId: s.lecturerId ?? null,
      lecturerName: s.lecturerId ? (userNames?.get(s.lecturerId)?.name ?? null) : null,
      startDate: s.startDate,
      endDate: s.endDate,
      startTime: s.startTime,
      endTime: s.endTime,
      label: s.label,
      sortOrder: s.sortOrder,
    })),
    substituteCount: substituteIds.size,
    createdAt: course.createdAt,
    updatedAt: course.updatedAt,
  }

  if (isManagementRole(actor.role)) {
    const totalFee =
      rawSplits.length > 0
        ? rawSplits.reduce((sum, s) => sum + s.amountCents, 0)
        : course.lecturerFeeCents
    const marginCents = course.companyPriceCents - totalFee
    base.companyPriceCents = course.companyPriceCents
    base.lecturerPayoutMode = course.lecturerPayoutMode
    base.lecturerPayoutValue = course.lecturerPayoutValue
    base.seniorLecturerPayoutValue = course.seniorLecturerPayoutValue
    base.lecturerEmail = course.lecturerId
      ? (userNames?.get(course.lecturerId)?.email ?? null)
      : null
    base.lecturerFeeCents = totalFee
    base.marginCents = marginCents
    base.platformSharePercent =
      course.companyPriceCents > 0
        ? Math.round((marginCents / course.companyPriceCents) * 1000) / 10
        : 100
    base.internalNotes = course.internalNotes
    base.clientBillingStatus = course.clientBillingStatus
    base.clientInvoicedAt = course.clientInvoicedAt
    base.clientPaidAt = course.clientPaidAt
    base.cancellationBilling = course.cancellationBilling
    base.deliveryNote = course.deliveryNote
    base.applicants = rawApplicants.map((a) => ({
      ...a,
      lecturerName: userNames?.get(a.lecturerId)?.name ?? a.lecturerId,
      lecturerEmail: userNames?.get(a.lecturerId)?.email ?? '',
      lecturerAvatarFileId: userNames?.get(a.lecturerId)?.avatarFileId ?? null,
      skills: lecturerSkillsMap?.get(a.lecturerId) ?? [],
    }))
    base.applicationCount = rawApplicants.filter((a) => a.status === 'pending').length
    base.payoutSplits = rawSplits.map((sp) => ({
      ...sp,
      lecturerName: userNames?.get(sp.lecturerId)?.name ?? sp.lecturerId,
    }))
    if (actor.isLecturer) {
      const isOpenJob =
        course.status === 'published' && course.lecturerId === null && !course.archivedAt
      base.isOpenJob = isOpenJob
      base.myApplicationStatus =
        rawApplicants.find((a) => a.lecturerId === actor.id)?.status ?? null
      const ownSplit = rawSplits.find((sp) => sp.lecturerId === actor.id) ?? null
      base.myPayoutSplit = ownSplit
        ? { ...ownSplit, lecturerName: userNames?.get(ownSplit.lecturerId)?.name ?? actor.name }
        : null
      if (isOpenJob && lecturerContext) {
        const profileSkills = safeJsonParse<string[]>(
          lecturerContext.profile?.skillsJson ?? '[]',
          [],
        )
        base.matchedSkills = computeMatchedSkills(labels, profileSkills)
      }
      base.hasBlackoutConflict = isOpenJob
        ? (lecturerContext?.blackoutEvents ?? []).some((b) =>
            sessions.some((cand) => sessionsOverlap(b, cand)),
          )
        : false
      base.hasConflict = isOpenJob
        ? base.hasBlackoutConflict ||
          (lecturerContext?.assignedSessions ?? []).some((ex) =>
            sessions.some((cand) => sessionsOverlap(ex, cand)),
          )
        : false
    }
    return base
  }

  if (actor.role === 'company') {
    base.companyPriceCents = course.companyPriceCents
    base.clientBillingStatus = course.clientBillingStatus
    base.cancellationBilling = course.cancellationBilling
    return base
  }

  const isOpenJob =
    course.status === 'published' && course.lecturerId === null && !course.archivedAt
  base.isOpenJob = isOpenJob
  base.myApplicationStatus = rawApplicants.find((a) => a.lecturerId === actor.id)?.status ?? null
  if (isOpenJob) {
    base.meetingLink = null
  } else {
    base.deliveryNote = course.deliveryNote
  }
  const ownSplit = rawSplits.find((sp) => sp.lecturerId === actor.id) ?? null
  base.myPayoutSplit = ownSplit
    ? { ...ownSplit, lecturerName: userNames?.get(ownSplit.lecturerId)?.name ?? actor.name }
    : null

  if (isOpenJob && lecturerContext) {
    const profileSkills = safeJsonParse<string[]>(lecturerContext.profile?.skillsJson ?? '[]', [])
    base.matchedSkills = computeMatchedSkills(labels, profileSkills)
    base.lecturerFeeCents = resolveCourseLecturerFeeInTx(lecturerContext.db, {
      companyPriceCents: course.companyPriceCents,
      totalDays: course.totalDays,
      lecturerPayoutMode: course.lecturerPayoutMode,
      lecturerPayoutValue: course.lecturerPayoutValue,
      seniorLecturerPayoutValue: course.seniorLecturerPayoutValue,
      company: company ?? null,
      companyId: course.companyId,
      lecturerId: actor.id,
      lecturerRole: lecturerContext.actorRole ?? actor.role,
      previewProfile: lecturerContext.profile ?? null,
      defaultPlatformShareBps: lecturerContext.defaultPlatformShareBps,
      skipRoleLookup: true,
    })
    base.hasBlackoutConflict = lecturerContext.blackoutEvents.some((b) =>
      sessions.some((cand) => sessionsOverlap(b, cand)),
    )
    base.hasConflict =
      base.hasBlackoutConflict ||
      lecturerContext.assignedSessions.some((existing) =>
        sessions.some((cand) => sessionsOverlap(existing, cand)),
      )
  } else {
    base.lecturerFeeCents = ownSplit
      ? ownSplit.amountCents
      : rawSplits.length > 0
        ? 0
        : course.lecturerId === actor.id
          ? course.lecturerFeeCents
          : 0
    base.hasConflict = false
    base.hasBlackoutConflict = false
  }
  return base
}

export function loadCourseDtoInTx(
  tx: DbOrTx,
  actor: SessionActor,
  courseId: string,
  preloadedCourse?: CourseRow,
  preloadedCompany?: CompanyRow,
): CourseDto {
  const course = preloadedCourse ?? tx.select().from(courses).where(eq(courses.id, courseId)).get()
  if (!course) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
  const company =
    preloadedCompany ?? tx.select().from(companies).where(eq(companies.id, course.companyId)).get()
  const sessions = tx
    .select()
    .from(courseSessions)
    .where(eq(courseSessions.courseId, course.id))
    .orderBy(asc(courseSessions.sortOrder), asc(courseSessions.startDate))
    .all()

  const applicants = parseApplicants(course.applicantsJson)
  const splits = parsePayoutSplits(course.payoutSplitsJson)
  const userIds = new Set<string>()
  if (course.lecturerId) userIds.add(course.lecturerId)
  for (const s of sessions) if (s.lecturerId) userIds.add(s.lecturerId)
  if (isManagementRole(actor.role)) {
    for (const a of applicants) userIds.add(a.lecturerId)
    for (const sp of splits) userIds.add(sp.lecturerId)
  } else if (isLecturerRole(actor.role)) {
    if (splits.some((sp) => sp.lecturerId === actor.id)) userIds.add(actor.id)
  }

  const userRows =
    userIds.size > 0
      ? tx
          .select({
            id: users.id,
            name: users.name,
            email: users.email,
            avatarFileId: users.avatarFileId,
          })
          .from(users)
          .where(inArray(users.id, [...userIds]))
          .all()
      : []
  const userNames = new Map(
    userRows.map((u) => [u.id, { name: u.name, email: u.email, avatarFileId: u.avatarFileId }]),
  )
  const lecturer = course.lecturerId ? (userNames.get(course.lecturerId) ?? null) : null

  const skillsMap = new Map<string, string[]>()
  if (isManagementRole(actor.role) && applicants.length > 0) {
    const profRows = tx
      .select({ userId: lecturerProfiles.userId, skillsJson: lecturerProfiles.skillsJson })
      .from(lecturerProfiles)
      .where(
        inArray(
          lecturerProfiles.userId,
          applicants.map((a) => a.lecturerId),
        ),
      )
      .all()
    for (const p of profRows) {
      skillsMap.set(p.userId, safeJsonParse<string[]>(p.skillsJson, []))
    }
  }

  const isOpenJob =
    course.status === 'published' && course.lecturerId === null && !course.archivedAt
  let lecturerContext: LecturerPreviewContext | undefined
  if ((isLecturerRole(actor.role) || actor.isLecturer) && isOpenJob) {
    const profile = tx
      .select()
      .from(lecturerProfiles)
      .where(eq(lecturerProfiles.userId, actor.id))
      .get()
    const assignedSessions = tx
      .select({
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
            eq(courseSessions.lecturerId, actor.id),
            and(isNull(courseSessions.lecturerId), eq(courses.lecturerId, actor.id)),
          ),
        ),
      )
      .all()
    const blackoutEvents = tx
      .select({
        startDate: calendarEvents.startDate,
        endDate: calendarEvents.endDate,
        startTime: calendarEvents.startTime,
        endTime: calendarEvents.endTime,
      })
      .from(calendarEvents)
      .where(and(eq(calendarEvents.userId, actor.id), eq(calendarEvents.kind, 'blackout')))
      .all()
      .map((b) => ({ ...b, continuous: true }))
    lecturerContext = {
      db: tx,
      actorRole: actor.role,
      profile,
      assignedSessions,
      blackoutEvents,
      defaultPlatformShareBps: isLecturerRole(actor.role)
        ? getDefaultPlatformShareBps(tx as AppDatabase)
        : undefined,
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
    userNames,
    skillsMap,
  )
}

export function reconcileCourseSubstitutesAndSplitsInTx(
  tx: DbOrTx,
  params: {
    courseId: string
    companyId: string
    primaryLecturerId: string | null
    status: CourseStatus
    nextFeeCents: number
    previousFeeCents: number
    lecturerChanged: boolean
    sessionsReplaced: boolean
    checkSubstitutesOverlap?: boolean
    checkSubstitutesBlock?: boolean
    previousSplitsJson: string
    sessions: ReadonlyArray<{
      startDate: string
      endDate: string
      startTime: string
      endTime: string
      lecturerId?: string | null
    }>
  },
): string {
  if (!params.primaryLecturerId || params.status === 'cancelled') return '[]'
  const subsByLecturer = new Map<string, SessionDateRange[]>()
  for (const s of params.sessions) {
    if (s.lecturerId && s.lecturerId !== params.primaryLecturerId) {
      const list = subsByLecturer.get(s.lecturerId) ?? []
      list.push({
        startDate: s.startDate,
        endDate: s.endDate,
        startTime: s.startTime,
        endTime: s.endTime,
      })
      subsByLecturer.set(s.lecturerId, list)
    }
  }
  if (
    params.sessionsReplaced ||
    params.checkSubstitutesBlock ||
    (params.status === 'assigned' && params.checkSubstitutesOverlap !== false)
  ) {
    for (const [subId, subSessions] of subsByLecturer) {
      validateAssignedLecturerInTx(tx, {
        companyId: params.companyId,
        lecturerId: subId,
        checkBlock: true,
        checkOverlap: params.status === 'assigned' && params.checkSubstitutesOverlap !== false,
        sessions: subSessions,
        excludeCourseId: params.courseId,
        notFoundMessage: 'Substitute lecturer not found or inactive',
        blockMessage: 'Substitute lecturer is blocked by this company',
      })
    }
  }
  if (subsByLecturer.size === 0) {
    if (params.lecturerChanged || params.sessionsReplaced) return '[]'
    const existing = parsePayoutSplits(params.previousSplitsJson)
    if (existing.length === 1 && existing[0]?.lecturerId === params.primaryLecturerId) return '[]'
    return params.previousSplitsJson
  }
  const existingSplits = parsePayoutSplits(params.previousSplitsJson)
  if (
    params.lecturerChanged ||
    params.sessionsReplaced ||
    params.nextFeeCents !== params.previousFeeCents ||
    existingSplits.length === 0
  ) {
    const normalized = params.sessions.map((s) => ({
      startDate: s.startDate,
      endDate: s.endDate,
      lecturerId: s.lecturerId ?? null,
    }))
    return JSON.stringify(
      prorateSplitsBySessionDays(params.nextFeeCents, params.primaryLecturerId, normalized),
    )
  }
  return params.previousSplitsJson
}
