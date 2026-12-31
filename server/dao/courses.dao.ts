import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, gte, inArray, isNotNull, like } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import {
  auditLogs,
  companies,
  companyLecturerBlocks,
  courses,
  courseSessions,
  courseTemplates,
  files,
  lecturerProfiles,
  users,
} from '../db/schema'
import type { CompanyRow, CourseRow, CourseSessionRow, LecturerProfileRow } from '../db/schema'
import type {
  ClaimCourseInput,
  CourseSessionInput,
  CreateCourseInput,
  RejectLecturerInput,
  UpdateCourseInput,
} from '../../shared/schemas/courses'
import type {
  AccessType,
  CoursePayoutMode,
  CourseStatus,
  LuminoviaTone,
} from '../../shared/schemas/common'
import {
  addBerlinDays,
  classifyCourseTimeline,
  COMPANY_DELETE_MIN_DAYS_BEFORE,
  countInclusiveDays,
  daysBetweenBerlinDates,
  formatBerlinDate,
  LECTURER_CANCEL_MIN_DAYS_BEFORE,
  nowUtcIso,
  sessionsOverlap,
} from '../../shared/utils/dates'
import type { SessionDateRange } from '../../shared/utils/dates'
import { computeLecturerFeeCents } from '../../shared/utils/money'
import {
  DaoError,
  enqueueEmailInTx,
  enqueueEmailsInTx,
  getActiveAdminEmailsInTx,
  insertAuditLogInTx,
  safeJsonParse,
} from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'

export interface CourseSessionDto {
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
  lecturerId: string | null
  lecturerName: string | null
  templateId: string | null
  title: string
  description: string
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
  // Admin-only fields (never present for company; companyPriceCents/marginCents/internalNotes never present for lecturer)
  companyPriceCents?: number
  lecturerPayoutMode?: CoursePayoutMode
  lecturerPayoutValue?: number | null
  lecturerFeeCents?: number
  marginCents?: number
  internalNotes?: string
  // Lecturer helper flags
  isOpenJob?: boolean
  hasConflict?: boolean
}

export interface CourseFilters {
  status?: CourseStatus
  companyId?: string
  lecturerId?: string
  timeline?: 'current' | 'upcoming' | 'past'
  scope?: 'all' | 'job_board' | 'mine'
  search?: string
  fromDate?: string
  toDate?: string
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
    sortOrder: number
  }>
}

export function computeCourseSchedule(sessions: CourseSessionInput[]): ComputedSchedule {
  if (sessions.length === 0) {
    throw new DaoError(400, 'SESSIONS_REQUIRED', 'At least one course session is required')
  }

  const sorted = [...sessions].sort((a, b) => {
    if (a.startDate !== b.startDate) return a.startDate.localeCompare(b.startDate)
    if (a.startTime !== b.startTime) return a.startTime.localeCompare(b.startTime)
    return a.endDate.localeCompare(b.endDate)
  })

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
      for (let i = 0; i < days; i++) {
        uniqueDates.add(addBerlinDays(s.startDate, i))
      }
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

export function generateCourseCodeInTx(tx: DbOrTx, year = 2027): string {
  const prefix = `KRS-${year}-`
  const existingCodes = tx
    .select({ courseCode: courses.courseCode })
    .from(courses)
    .where(like(courses.courseCode, `${prefix}%`))
    .all()
    .map((r) => r.courseCode)

  let maxNum = 0
  const taken = new Set(existingCodes)
  for (const code of existingCodes) {
    const suffix = code.slice(prefix.length)
    const num = Number.parseInt(suffix, 10)
    if (Number.isFinite(num) && num > maxNum) {
      maxNum = num
    }
  }

  let next = maxNum + 1
  let candidate = `${prefix}${String(next).padStart(4, '0')}`
  while (taken.has(candidate)) {
    next += 1
    candidate = `${prefix}${String(next).padStart(4, '0')}`
  }
  return candidate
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

  if (!profile && !params.lecturerId) {
    return 0
  }

  return computeLecturerFeeCents({
    companyPriceCents: params.companyPriceCents,
    mode: profile?.payoutMode ?? 'percent',
    value: profile?.payoutValue ?? 5000,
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
    .select({
      id: courses.id,
      courseCode: courses.courseCode,
      title: courses.title,
    })
    .from(courses)
    .where(and(eq(courses.lecturerId, lecturerId), eq(courses.status, 'assigned')))
    .all()
    .filter((c) => c.id !== excludeCourseId)

  if (assignedCourses.length === 0) {
    return { overlap: false }
  }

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

function getBlockedCompanyIdsForLecturer(db: DbOrTx, lecturerId: string): Set<string> {
  return new Set(
    db
      .select({ companyId: companyLecturerBlocks.companyId })
      .from(companyLecturerBlocks)
      .where(eq(companyLecturerBlocks.lecturerId, lecturerId))
      .all()
      .map((r) => r.companyId),
  )
}

function mapCourseDto(
  actor: SessionActor,
  course: CourseRow,
  company: CompanyRow | undefined,
  lecturerName: string | null,
  sessions: CourseSessionRow[],
  todayBerlin: string,
  lecturerContext?: {
    profile: LecturerProfileRow | undefined
    assignedSessions: CourseSessionRow[]
  },
): CourseDto {
  const base: CourseDto = {
    id: course.id,
    courseCode: course.courseCode,
    companyId: course.companyId,
    companyName: company?.name ?? 'Unknown',
    companyCode: company?.code ?? 'UNK',
    companyTone: company?.labelTone ?? 'slate',
    lecturerId: course.lecturerId,
    lecturerName,
    templateId: course.templateId,
    title: course.title,
    description: course.description,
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

  if (actor.role === 'admin') {
    base.companyPriceCents = course.companyPriceCents
    base.lecturerPayoutMode = course.lecturerPayoutMode
    base.lecturerPayoutValue = course.lecturerPayoutValue
    base.lecturerFeeCents = course.lecturerFeeCents
    base.marginCents = course.companyPriceCents - course.lecturerFeeCents
    base.internalNotes = course.internalNotes
    return base
  }

  if (actor.role === 'company') {
    // Strictly omit lecturerFeeCents, marginCents, lecturerPayoutMode, lecturerPayoutValue, internalNotes
    base.companyPriceCents = course.companyPriceCents
    return base
  }

  // Lecturer role: strictly omit companyPriceCents, marginCents, internalNotes, payoutMode/value
  const isOpenJob = course.status === 'published' && course.lecturerId === null
  base.isOpenJob = isOpenJob

  if (isOpenJob) {
    // Dynamic fee preview using viewing lecturer's rule if course mode is 'auto'
    if (
      course.lecturerPayoutMode !== 'auto' &&
      course.lecturerPayoutValue !== null &&
      course.lecturerPayoutValue !== undefined
    ) {
      base.lecturerFeeCents = computeLecturerFeeCents({
        companyPriceCents: course.companyPriceCents,
        mode: course.lecturerPayoutMode,
        value: course.lecturerPayoutValue,
        totalDays: course.totalDays,
      })
    } else {
      const profile = lecturerContext?.profile
      base.lecturerFeeCents = computeLecturerFeeCents({
        companyPriceCents: course.companyPriceCents,
        mode: profile?.payoutMode ?? 'percent',
        value: profile?.payoutValue ?? 5000,
        totalDays: course.totalDays,
      })
    }

    const assignedSessions = lecturerContext?.assignedSessions ?? []
    base.hasConflict = assignedSessions.some((existing) =>
      sessions.some((cand) => sessionsOverlap(existing, cand)),
    )
  } else {
    base.lecturerFeeCents = course.lecturerFeeCents
    base.hasConflict = false
  }

  return base
}

function loadCourseDtoInTx(tx: DbOrTx, actor: SessionActor, courseId: string): CourseDto {
  const course = tx.select().from(courses).where(eq(courses.id, courseId)).get()
  if (!course) {
    throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
  }
  const company = tx.select().from(companies).where(eq(companies.id, course.companyId)).get()
  const lecturer = course.lecturerId
    ? tx.select({ name: users.name }).from(users).where(eq(users.id, course.lecturerId)).get()
    : undefined
  const sessions = tx
    .select()
    .from(courseSessions)
    .where(eq(courseSessions.courseId, course.id))
    .orderBy(asc(courseSessions.sortOrder), asc(courseSessions.startDate))
    .all()

  let lecturerContext:
    | { profile: LecturerProfileRow | undefined; assignedSessions: CourseSessionRow[] }
    | undefined
  if (actor.role === 'lecturer') {
    const profile = tx
      .select()
      .from(lecturerProfiles)
      .where(eq(lecturerProfiles.userId, actor.id))
      .get()
    const assignedCourseIds = tx
      .select({ id: courses.id })
      .from(courses)
      .where(and(eq(courses.lecturerId, actor.id), eq(courses.status, 'assigned')))
      .all()
      .filter((c) => c.id !== course.id)
      .map((c) => c.id)
    const assignedSessions =
      assignedCourseIds.length > 0
        ? tx
            .select()
            .from(courseSessions)
            .where(inArray(courseSessions.courseId, assignedCourseIds))
            .all()
        : []
    lecturerContext = { profile, assignedSessions }
  }

  return mapCourseDto(
    actor,
    course,
    company,
    lecturer?.name ?? null,
    sessions,
    formatBerlinDate(),
    lecturerContext,
  )
}

function notifyAvailableLecturersInTx(
  tx: DbOrTx,
  course: CourseRow,
  company: CompanyRow,
  sessions: SessionDateRange[],
  nowIso: string,
): void {
  const activeLecturers = tx
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(and(eq(users.role, 'lecturer'), eq(users.isActive, true)))
    .all()

  const blockedLecturerIds = new Set(
    tx
      .select({ lecturerId: companyLecturerBlocks.lecturerId })
      .from(companyLecturerBlocks)
      .where(eq(companyLecturerBlocks.companyId, course.companyId))
      .all()
      .map((b) => b.lecturerId),
  )

  const eligibleEmails: string[] = []
  for (const lec of activeLecturers) {
    if (blockedLecturerIds.has(lec.id)) continue
    const conflict = hasLecturerOverlapInTx(tx, lec.id, sessions, course.id)
    if (!conflict.overlap) {
      eligibleEmails.push(lec.email)
    }
  }

  if (eligibleEmails.length > 0) {
    enqueueEmailsInTx(
      tx,
      eligibleEmails,
      `[Luminovia] Neuer Kurs verfügbar: ${course.title} (${course.courseCode})`,
      `Ein neuer Kurs wurde im Job Board veröffentlicht:\n\nKurs: ${course.title} (${course.courseCode})\nUnternehmen: ${company.name}\nZeitraum: ${course.firstStartDate} bis ${course.lastEndDate} (${course.totalDays} Tage)\n\nSie können diesen Kurs direkt im Portal übernehmen, da aktuell keine Terminüberschneidung vorliegt.`,
      undefined,
      nowIso,
    )
  }
}

export function listCourses(
  actor: SessionActor,
  filters?: CourseFilters,
  db: AppDatabase = getDb().db,
): CourseDto[] {
  const allRows = db.query.courses
    .findMany({
      orderBy: [desc(courses.firstStartDate), desc(courses.createdAt)],
      with: {
        company: true,
        lecturer: {
          columns: { id: true, name: true },
        },
        sessions: {
          orderBy: [asc(courseSessions.sortOrder), asc(courseSessions.startDate)],
        },
      },
    })
    .sync()

  if (allRows.length === 0) return []

  let blockedCompanyIds = new Set<string>()
  let lecturerProfile: LecturerProfileRow | undefined
  let lecturerAssignedSessions: CourseSessionRow[] = []

  if (actor.role === 'lecturer') {
    blockedCompanyIds = getBlockedCompanyIdsForLecturer(db, actor.id)
    lecturerProfile = db.query.lecturerProfiles
      .findFirst({ where: eq(lecturerProfiles.userId, actor.id) })
      .sync()
    for (const c of allRows) {
      if (c.lecturerId === actor.id && c.status === 'assigned') {
        lecturerAssignedSessions.push(...c.sessions)
      }
    }
  }

  const todayBerlin = formatBerlinDate()
  const searchLower = filters?.search?.trim().toLowerCase() ?? ''

  return allRows
    .filter((c) => {
      // Role-based row visibility
      if (actor.role === 'company') {
        if (!actor.companyId || c.companyId !== actor.companyId) return false
      } else if (actor.role === 'lecturer') {
        const isMine = c.lecturerId === actor.id
        const isOpenVisible =
          c.status === 'published' && c.lecturerId === null && !blockedCompanyIds.has(c.companyId)
        if (!isMine && !isOpenVisible) return false
        if (filters?.scope === 'job_board' && !isOpenVisible) return false
        if (filters?.scope === 'mine' && !isMine) return false
      }

      if (filters?.status && c.status !== filters.status) return false
      if (filters?.companyId && c.companyId !== filters.companyId) return false
      if (filters?.lecturerId && c.lecturerId !== filters.lecturerId) return false
      if (filters?.fromDate && c.lastEndDate < filters.fromDate) return false
      if (filters?.toDate && c.firstStartDate > filters.toDate) return false
      if (filters?.timeline) {
        const tl = classifyCourseTimeline(c.firstStartDate, c.lastEndDate, todayBerlin)
        if (tl !== filters.timeline) return false
      }
      if (searchLower) {
        const companyName = c.company?.name.toLowerCase() ?? ''
        const lecName = c.lecturer?.name.toLowerCase() ?? ''
        const hit =
          c.title.toLowerCase().includes(searchLower) ||
          c.courseCode.toLowerCase().includes(searchLower) ||
          c.description.toLowerCase().includes(searchLower) ||
          companyName.includes(searchLower) ||
          lecName.includes(searchLower)
        if (!hit) return false
      }

      return true
    })
    .map((c) =>
      mapCourseDto(
        actor,
        c,
        c.company ?? undefined,
        c.lecturer?.name ?? null,
        c.sessions,
        todayBerlin,
        actor.role === 'lecturer'
          ? { profile: lecturerProfile, assignedSessions: lecturerAssignedSessions }
          : undefined,
      ),
    )
}

export function getCourseById(
  actor: SessionActor,
  courseId: string,
  db: AppDatabase = getDb().db,
): CourseDto {
  const course = db.select().from(courses).where(eq(courses.id, courseId)).get()
  if (!course) {
    throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
  }

  if (actor.role === 'company' && course.companyId !== actor.companyId) {
    throw new DaoError(403, 'FORBIDDEN', 'You can only view your own company courses')
  }

  if (actor.role === 'lecturer') {
    const isMine = course.lecturerId === actor.id
    if (!isMine) {
      if (course.status !== 'published' || course.lecturerId !== null) {
        throw new DaoError(403, 'FORBIDDEN', 'You do not have access to this course')
      }
      const blocked = getBlockedCompanyIdsForLecturer(db, actor.id)
      if (blocked.has(course.companyId)) {
        throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
      }
    }
  }

  return loadCourseDtoInTx(db, actor, courseId)
}

export function createCourseInTx(
  tx: DbOrTx,
  actor: SessionActor,
  input: CreateCourseInput,
  trustedTemplateMeta?: {
    lecturerPayoutMode: CoursePayoutMode
    lecturerPayoutValue: number | null
    internalNotes: string
  },
): CourseDto {
  if (actor.role === 'lecturer') {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot create courses')
  }

  const companyId = actor.role === 'company' ? actor.companyId : input.companyId
  if (!companyId) {
    throw new DaoError(400, 'COMPANY_REQUIRED', 'A company must be specified for the course')
  }

  const company = tx.select().from(companies).where(eq(companies.id, companyId)).get()
  if (!company) {
    throw new DaoError(404, 'COMPANY_NOT_FOUND', 'Company not found')
  }

  const schedule = computeCourseSchedule(input.sessions)
  const lecturerId = input.lecturerId?.trim() || null
  let status: CourseStatus = input.status
  if (lecturerId && status === 'published') {
    status = 'assigned'
  }

  if (lecturerId) {
    const lec = tx
      .select()
      .from(users)
      .where(and(eq(users.id, lecturerId), eq(users.role, 'lecturer'), eq(users.isActive, true)))
      .get()
    if (!lec) {
      throw new DaoError(404, 'LECTURER_NOT_FOUND', 'Assigned lecturer not found or inactive')
    }

    const blocked = tx
      .select({ id: companyLecturerBlocks.id })
      .from(companyLecturerBlocks)
      .where(
        and(
          eq(companyLecturerBlocks.companyId, companyId),
          eq(companyLecturerBlocks.lecturerId, lecturerId),
        ),
      )
      .get()
    if (blocked) {
      throw new DaoError(
        409,
        'LECTURER_BLOCKED',
        'This lecturer is blocked by the selected company',
      )
    }

    if (status === 'assigned') {
      const conflict = hasLecturerOverlapInTx(tx, lecturerId, schedule.sortedSessions)
      if (conflict.overlap) {
        throw new DaoError(
          409,
          'CALENDAR_OVERLAP',
          `Lecturer already has an overlapping course (${conflict.conflictingCourseCode ?? ''})`,
        )
      }
    }
  }

  const lecturerPayoutMode: CoursePayoutMode =
    actor.role === 'admin'
      ? input.lecturerPayoutMode
      : (trustedTemplateMeta?.lecturerPayoutMode ?? 'auto')
  const lecturerPayoutValue =
    actor.role === 'admin'
      ? (input.lecturerPayoutValue ?? null)
      : (trustedTemplateMeta?.lecturerPayoutValue ?? null)
  const internalNotes =
    actor.role === 'admin' ? input.internalNotes.trim() : (trustedTemplateMeta?.internalNotes ?? '')

  const lecturerFeeCents = resolveCourseLecturerFeeInTx(tx, {
    companyPriceCents: input.companyPriceCents,
    totalDays: schedule.totalDays,
    lecturerPayoutMode,
    lecturerPayoutValue,
    lecturerId,
  })

  const rawCode = input.courseCode?.trim()
  let courseCode = rawCode || generateCourseCodeInTx(tx)
  if (rawCode) {
    const dup = tx
      .select({ id: courses.id })
      .from(courses)
      .where(eq(courses.courseCode, rawCode))
      .get()
    if (dup) {
      courseCode = generateCourseCodeInTx(tx)
    }
  }

  const nowIso = nowUtcIso()
  const courseId = randomUUID()
  const createdCourse = tx
    .insert(courses)
    .values({
      id: courseId,
      courseCode,
      companyId,
      lecturerId,
      templateId: input.templateId ?? null,
      title: input.title.trim(),
      description: input.description.trim(),
      status,
      requiresExam: input.requiresExam,
      requiresCertification: input.requiresCertification,
      accessType: input.accessType,
      credentialsProvided: input.credentialsProvided,
      meetingLink: input.meetingLink?.trim() || null,
      companyPriceCents: input.companyPriceCents,
      lecturerPayoutMode,
      lecturerPayoutValue,
      lecturerFeeCents,
      internalNotes,
      firstStartDate: schedule.firstStartDate,
      lastEndDate: schedule.lastEndDate,
      totalDays: schedule.totalDays,
      termsConfirmedAt: status === 'assigned' && lecturerId ? nowIso : null,
      reminderSentAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    .returning()
    .get()

  if (!createdCourse) {
    throw new DaoError(500, 'COURSE_CREATE_FAILED', 'Failed to create course')
  }

  for (const s of schedule.sortedSessions) {
    tx.insert(courseSessions)
      .values({
        id: randomUUID(),
        courseId,
        startDate: s.startDate,
        endDate: s.endDate,
        startTime: s.startTime,
        endTime: s.endTime,
        label: s.label,
        sortOrder: s.sortOrder,
      })
      .run()
  }

  if (input.saveAsTemplate) {
    tx.insert(courseTemplates)
      .values({
        id: randomUUID(),
        companyId,
        createdByUserId: actor.id,
        title: input.title.trim(),
        description: input.description.trim(),
        requiresExam: input.requiresExam,
        requiresCertification: input.requiresCertification,
        accessType: input.accessType,
        credentialsProvided: input.credentialsProvided,
        meetingLink: input.meetingLink?.trim() || null,
        companyPriceCents: input.companyPriceCents,
        lecturerPayoutOverrideMode: lecturerPayoutMode,
        lecturerPayoutOverrideValue: lecturerPayoutValue,
        defaultSessionsJson: JSON.stringify(schedule.sortedSessions),
        internalNotes,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run()
  }

  insertAuditLogInTx(tx, {
    actor,
    action: 'course.created',
    entityType: 'course',
    entityId: courseId,
    summary: `Created course ${courseCode}: ${createdCourse.title} (${status})`,
    details: { companyId, lecturerId, status, saveAsTemplate: input.saveAsTemplate },
    nowIso,
  })

  if (status === 'published' || status === 'assigned') {
    const adminEmails = getActiveAdminEmailsInTx(tx)
    enqueueEmailsInTx(
      tx,
      [...adminEmails, company.contactEmail],
      `[Luminovia] Kurs ${status === 'published' ? 'veröffentlicht' : 'zugewiesen'}: ${createdCourse.title} (${courseCode})`,
      `Kurs: ${createdCourse.title} (${courseCode})\nUnternehmen: ${company.name}\nStatus: ${status}\nZeitraum: ${createdCourse.firstStartDate} bis ${createdCourse.lastEndDate} (${createdCourse.totalDays} Tage)`,
      undefined,
      nowIso,
    )

    if (status === 'published' && !lecturerId) {
      notifyAvailableLecturersInTx(tx, createdCourse, company, schedule.sortedSessions, nowIso)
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

  return loadCourseDtoInTx(tx, actor, courseId)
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
  if (actor.role === 'lecturer') {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot edit courses')
  }

  return db.transaction(
    (tx) => {
      const existing = tx.select().from(courses).where(eq(courses.id, courseId)).get()
      if (!existing) {
        throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
      }
      if (actor.role === 'company' && existing.companyId !== actor.companyId) {
        throw new DaoError(403, 'FORBIDDEN', 'You can only edit your own company courses')
      }

      const nextCompanyId =
        actor.role === 'admin' && input.companyId ? input.companyId : existing.companyId
      const company = tx.select().from(companies).where(eq(companies.id, nextCompanyId)).get()
      if (!company) {
        throw new DaoError(404, 'COMPANY_NOT_FOUND', 'Company not found')
      }

      const existingSessions = tx
        .select()
        .from(courseSessions)
        .where(eq(courseSessions.courseId, courseId))
        .orderBy(asc(courseSessions.sortOrder))
        .all()

      const schedule = input.sessions
        ? computeCourseSchedule(input.sessions)
        : {
            firstStartDate: existing.firstStartDate,
            lastEndDate: existing.lastEndDate,
            totalDays: existing.totalDays,
            sortedSessions: existingSessions.map((s) => ({
              startDate: s.startDate,
              endDate: s.endDate,
              startTime: s.startTime,
              endTime: s.endTime,
              label: s.label,
              sortOrder: s.sortOrder,
            })),
          }

      const nextLecturerId =
        input.lecturerId !== undefined ? input.lecturerId?.trim() || null : existing.lecturerId
      let nextStatus: CourseStatus = input.status ?? existing.status
      if (nextLecturerId && input.status === 'published') {
        nextStatus = 'assigned'
      }

      if (
        actor.role === 'company' &&
        existing.status !== 'draft' &&
        nextStatus === 'cancelled' &&
        existing.status !== 'cancelled'
      ) {
        const todayBerlin = formatBerlinDate()
        const daysUntilStart = daysBetweenBerlinDates(todayBerlin, existing.firstStartDate)
        if (daysUntilStart < COMPANY_DELETE_MIN_DAYS_BEFORE) {
          throw new DaoError(
            409,
            'DELETE_DEADLINE_PASSED',
            `Non-draft courses can only be cancelled at least ${COMPANY_DELETE_MIN_DAYS_BEFORE} days before start (${daysUntilStart} days remaining)`,
          )
        }
      }

      const lecturerChanged = nextLecturerId !== existing.lecturerId
      if (nextLecturerId && (lecturerChanged || nextStatus === 'assigned')) {
        const lec = tx
          .select()
          .from(users)
          .where(
            and(eq(users.id, nextLecturerId), eq(users.role, 'lecturer'), eq(users.isActive, true)),
          )
          .get()
        if (!lec) {
          throw new DaoError(404, 'LECTURER_NOT_FOUND', 'Lecturer not found or inactive')
        }
        const blocked = tx
          .select({ id: companyLecturerBlocks.id })
          .from(companyLecturerBlocks)
          .where(
            and(
              eq(companyLecturerBlocks.companyId, nextCompanyId),
              eq(companyLecturerBlocks.lecturerId, nextLecturerId),
            ),
          )
          .get()
        if (blocked && lecturerChanged) {
          throw new DaoError(409, 'LECTURER_BLOCKED', 'This lecturer is blocked by this company')
        }
        if (nextStatus === 'assigned' && (lecturerChanged || input.sessions || input.status)) {
          const conflict = hasLecturerOverlapInTx(
            tx,
            nextLecturerId,
            schedule.sortedSessions,
            courseId,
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

      const nextPrice =
        input.companyPriceCents !== undefined ? input.companyPriceCents : existing.companyPriceCents
      const nextPayoutMode: CoursePayoutMode =
        actor.role === 'admin' && input.lecturerPayoutMode !== undefined
          ? input.lecturerPayoutMode
          : existing.lecturerPayoutMode
      const nextPayoutValue =
        actor.role === 'admin' && input.lecturerPayoutValue !== undefined
          ? input.lecturerPayoutValue
          : existing.lecturerPayoutValue
      const nextNotes =
        actor.role === 'admin' && input.internalNotes !== undefined
          ? input.internalNotes.trim()
          : existing.internalNotes

      const nextFee = resolveCourseLecturerFeeInTx(tx, {
        companyPriceCents: nextPrice,
        totalDays: schedule.totalDays,
        lecturerPayoutMode: nextPayoutMode,
        lecturerPayoutValue: nextPayoutValue,
        lecturerId: nextLecturerId,
      })

      const nowIso = nowUtcIso()
      const updated = tx
        .update(courses)
        .set({
          companyId: nextCompanyId,
          lecturerId: nextLecturerId,
          title: input.title !== undefined ? input.title.trim() : existing.title,
          description:
            input.description !== undefined ? input.description.trim() : existing.description,
          status: nextStatus,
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
          companyPriceCents: nextPrice,
          lecturerPayoutMode: nextPayoutMode,
          lecturerPayoutValue: nextPayoutValue,
          lecturerFeeCents: nextFee,
          internalNotes: nextNotes,
          firstStartDate: schedule.firstStartDate,
          lastEndDate: schedule.lastEndDate,
          totalDays: schedule.totalDays,
          reminderSentAt:
            lecturerChanged || (input.sessions && nextStatus === 'assigned')
              ? null
              : existing.reminderSentAt,
          updatedAt: nowIso,
        })
        .where(eq(courses.id, courseId))
        .returning()
        .get()

      if (!updated) {
        throw new DaoError(500, 'COURSE_UPDATE_FAILED', 'Failed to update course')
      }

      if (input.sessions) {
        tx.delete(courseSessions).where(eq(courseSessions.courseId, courseId)).run()
        for (const s of schedule.sortedSessions) {
          tx.insert(courseSessions)
            .values({
              id: randomUUID(),
              courseId,
              startDate: s.startDate,
              endDate: s.endDate,
              startTime: s.startTime,
              endTime: s.endTime,
              label: s.label,
              sortOrder: s.sortOrder,
            })
            .run()
        }
      }

      insertAuditLogInTx(tx, {
        actor,
        action: 'course.updated',
        entityType: 'course',
        entityId: courseId,
        summary: `Updated course ${updated.courseCode}: ${updated.title}`,
        details: { status: updated.status, fields: Object.keys(input) },
        nowIso,
      })

      if (existing.status === 'draft' && updated.status === 'published' && !updated.lecturerId) {
        const adminEmails = getActiveAdminEmailsInTx(tx)
        enqueueEmailsInTx(
          tx,
          [...adminEmails, company.contactEmail],
          `[Luminovia] Kurs veröffentlicht: ${updated.title} (${updated.courseCode})`,
          `Der Kurs "${updated.title}" (${updated.courseCode}) wurde im Job Board veröffentlicht.`,
          undefined,
          nowIso,
        )
        notifyAvailableLecturersInTx(tx, updated, company, schedule.sortedSessions, nowIso)
      }

      if (
        updated.status === 'assigned' &&
        updated.lecturerId &&
        (existing.lecturerId !== updated.lecturerId || existing.status !== 'assigned')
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
          const adminEmails = getActiveAdminEmailsInTx(tx)
          enqueueEmailsInTx(
            tx,
            [...adminEmails, company.contactEmail],
            `[Luminovia] Kurs angelegt & zugewiesen: ${updated.title} (${updated.courseCode})`,
            `Der Kurs "${updated.title}" (${updated.courseCode}) wurde für ${company.name} angelegt und direkt an ${assignedLecturer?.name ?? updated.lecturerId} zugewiesen.`,
            undefined,
            nowIso,
          )
        }
        if (existing.lecturerId && existing.lecturerId !== updated.lecturerId) {
          const previousLecturer = tx
            .select({ email: users.email })
            .from(users)
            .where(eq(users.id, existing.lecturerId))
            .get()
          if (previousLecturer) {
            enqueueEmailInTx(tx, {
              to: previousLecturer.email,
              subject: `[Luminovia] Kurszuweisung aufgehoben: ${updated.title} (${updated.courseCode})`,
              text: `Ihre Zuweisung für den Kurs "${updated.title}" (${updated.courseCode}) wurde aufgehoben.`,
              nowIso,
            })
          }
        }
      }

      return loadCourseDtoInTx(tx, actor, courseId)
    },
    { behavior: 'immediate' },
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
      if (!course) {
        throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
      }
      if (course.status !== 'published' || course.lecturerId !== null) {
        throw new DaoError(
          409,
          'COURSE_UNAVAILABLE',
          'This course is no longer available on the Job Board',
        )
      }

      const blocked = tx
        .select({ id: companyLecturerBlocks.id })
        .from(companyLecturerBlocks)
        .where(
          and(
            eq(companyLecturerBlocks.companyId, course.companyId),
            eq(companyLecturerBlocks.lecturerId, actor.id),
          ),
        )
        .get()
      if (blocked) {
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

      const company = tx.select().from(companies).where(eq(companies.id, course.companyId)).get()
      const adminEmails = getActiveAdminEmailsInTx(tx)
      const recipients = company ? [company.contactEmail, ...adminEmails] : adminEmails

      enqueueEmailsInTx(
        tx,
        recipients,
        `[Luminovia] Kurs übernommen: ${course.title} (${course.courseCode})`,
        `Dozent ${actor.name} (${actor.email}) hat den Kurs "${course.title}" (${course.courseCode}) verbindlich übernommen.\nZeitraum: ${course.firstStartDate} bis ${course.lastEndDate} (${course.totalDays} Tage).`,
        undefined,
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

      const todayBerlin = formatBerlinDate()
      const daysUntilStart = daysBetweenBerlinDates(todayBerlin, course.firstStartDate)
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

      const company = tx.select().from(companies).where(eq(companies.id, course.companyId)).get()
      const adminEmails = getActiveAdminEmailsInTx(tx)
      const recipients = company ? [company.contactEmail, ...adminEmails] : adminEmails

      enqueueEmailsInTx(
        tx,
        recipients,
        `[Luminovia] Dozenten-Absage: ${course.title} (${course.courseCode})`,
        `Dozent ${actor.name} (${actor.email}) hat den Kurs "${course.title}" (${course.courseCode}) abgesagt.\nGrund: ${reason.trim() || 'Nicht angegeben'}\nDer Kurs wurde automatisch wieder im Job Board veröffentlicht.`,
        undefined,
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
      if (!existing) {
        throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
      }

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
        .set({
          status: 'completed',
          updatedAt: nowIso,
        })
        .where(eq(courses.id, existing.id))
        .run()

      const company = tx.select().from(companies).where(eq(companies.id, existing.companyId)).get()
      const adminEmails = getActiveAdminEmailsInTx(tx)
      const recipients = company ? [company.contactEmail, ...adminEmails] : adminEmails

      enqueueEmailsInTx(
        tx,
        recipients,
        `[Luminovia] Kurs abgeschlossen: ${existing.title} (${existing.courseCode})`,
        `Der Kurs "${existing.title}" (${existing.courseCode}) wurde von ${actor.name} (${actor.email}) als abgeschlossen markiert.\nZeitraum: ${existing.firstStartDate} bis ${existing.lastEndDate} (${existing.totalDays} Tage).`,
        undefined,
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
      if (!course) {
        throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
      }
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
      const company = tx.select().from(companies).where(eq(companies.id, course.companyId)).get()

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
      if (input.blockLecturer) {
        const existingBlock = tx
          .select({ id: companyLecturerBlocks.id })
          .from(companyLecturerBlocks)
          .where(
            and(
              eq(companyLecturerBlocks.companyId, course.companyId),
              eq(companyLecturerBlocks.lecturerId, rejectedLecturerId),
            ),
          )
          .get()
        if (!existingBlock) {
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
      }

      const adminEmails = getActiveAdminEmailsInTx(tx)
      enqueueEmailsInTx(
        tx,
        adminEmails,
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
      if (!course) {
        throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
      }

      if (actor.role === 'company') {
        if (course.companyId !== actor.companyId) {
          throw new DaoError(403, 'FORBIDDEN', 'You can only delete your own company courses')
        }
        const todayBerlin = formatBerlinDate()
        const daysUntilStart = daysBetweenBerlinDates(todayBerlin, course.firstStartDate)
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
          // 7-day advance reminder goes STRICTLY to the assigned Lecturer, NOT to the company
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
          // Course start-day notification goes STRICTLY to the assigned Lecturer, idempotent per {lecturerId, firstStartDate}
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
