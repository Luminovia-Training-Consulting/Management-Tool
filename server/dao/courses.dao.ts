import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, inArray, like } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import {
  companies,
  companyLecturerBlocks,
  courses,
  courseSessions,
  courseTemplates,
  lecturerProfiles,
  users,
} from '../db/schema'
import type { CompanyRow, CourseRow, CourseSessionRow, LecturerProfileRow } from '../db/schema'
import type { CreateCourseInput, UpdateCourseInput } from '../../shared/schemas/courses'
import { isManagementRole } from '../../shared/schemas/common'
import type {
  AccessType,
  CoursePayoutMode,
  CourseStatus,
  LuminoviaTone,
} from '../../shared/schemas/common'
import {
  classifyCourseTimeline,
  COMPANY_DELETE_MIN_DAYS_BEFORE,
  daysBetweenBerlinDates,
  formatBerlinDate,
  nowUtcIso,
  sessionsOverlap,
} from '../../shared/utils/dates'
import type { SessionDateRange } from '../../shared/utils/dates'
import { computeLecturerFeeCents } from '../../shared/utils/money'
import {
  DaoError,
  enqueueEmailInTx,
  enqueueEmailsInTx,
  getActiveManagementEmailsInTx,
  insertAuditLogInTx,
  safeJsonParse,
} from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'
import {
  computeCourseSchedule,
  notifyAvailableLecturersInTx,
  validateAssignedLecturerInTx,
} from './course-workflow.dao'
import type { ComputedSchedule } from './course-workflow.dao'
import { ensureLabelsExistInTx } from './labels.dao'
import { getDefaultPlatformShareBps } from './settings.dao'

export type { ComputedSchedule } from './course-workflow.dao'
export {
  cancelCourseByLecturer,
  claimCourse,
  completeCourse,
  computeCourseSchedule,
  deleteCourse,
  enqueueDueCourseReminders,
  rejectLecturerFromCourse,
} from './course-workflow.dao'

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
  // Management-only fields (strictly stripped for company/lecturer per 3-role privacy matrix)
  companyPriceCents?: number
  lecturerPayoutMode?: CoursePayoutMode
  lecturerPayoutValue?: number | null
  lecturerFeeCents?: number
  marginCents?: number
  platformSharePercent?: number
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

export function generateCourseCodeInTx(tx: DbOrTx, year = 2027): string {
  const prefix = `KRS-${year}-`
  const codes = tx
    .select({ courseCode: courses.courseCode })
    .from(courses)
    .where(like(courses.courseCode, `${prefix}%`))
    .all()
    .map((r) => r.courseCode)
  const taken = new Set(codes)
  let maxNum = 0
  for (const code of codes) {
    const num = Number.parseInt(code.slice(prefix.length), 10)
    if (Number.isFinite(num) && num > maxNum) maxNum = num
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
  const fallbackBps = Math.max(0, 10000 - getDefaultPlatformShareBps(tx as AppDatabase))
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

function replaceSessionsInTx(
  tx: DbOrTx,
  courseId: string,
  sessions: ComputedSchedule['sortedSessions'],
  clearFirst = false,
): void {
  if (clearFirst) tx.delete(courseSessions).where(eq(courseSessions.courseId, courseId)).run()
  for (const s of sessions) {
    tx.insert(courseSessions)
      .values({ id: randomUUID(), courseId, ...s })
      .run()
  }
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

interface LecturerPreviewContext {
  profile: LecturerProfileRow | undefined
  assignedSessions: CourseSessionRow[]
  fallbackBps: number
}

function mapCourseDto(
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
    const overrideMode =
      course.lecturerPayoutMode !== 'auto' ? course.lecturerPayoutMode : undefined
    const overrideValue =
      overrideMode !== undefined &&
      course.lecturerPayoutValue !== null &&
      course.lecturerPayoutValue !== undefined
        ? course.lecturerPayoutValue
        : undefined
    const profile = lecturerContext?.profile
    const mode =
      overrideMode !== undefined && overrideValue !== undefined
        ? overrideMode
        : (profile?.payoutMode ?? 'percent')
    const fallbackBps = lecturerContext?.fallbackBps ?? 5000
    base.lecturerFeeCents = computeLecturerFeeCents({
      companyPriceCents: course.companyPriceCents,
      mode,
      value: overrideValue ?? profile?.payoutValue ?? fallbackBps,
      totalDays: course.totalDays,
    })
    base.hasConflict = (lecturerContext?.assignedSessions ?? []).some((existing) =>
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
    const fallbackBps = Math.max(0, 10000 - getDefaultPlatformShareBps(tx as AppDatabase))
    lecturerContext = { profile, assignedSessions, fallbackBps }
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
        lecturer: { columns: { id: true, name: true, avatarFileId: true } },
        sessions: { orderBy: [asc(courseSessions.sortOrder), asc(courseSessions.startDate)] },
      },
    })
    .sync()
  if (allRows.length === 0) return []

  const needsLecturerCtx = actor.role === 'lecturer' || Boolean(actor.isLecturer)
  let blockedCompanyIds = new Set<string>()
  let lecturerProfile: LecturerProfileRow | undefined
  const lecturerAssignedSessions: CourseSessionRow[] = []
  const fallbackBps = needsLecturerCtx ? Math.max(0, 10000 - getDefaultPlatformShareBps(db)) : 5000
  if (needsLecturerCtx) {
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
      if (actor.role === 'company') {
        if (!actor.companyId || c.companyId !== actor.companyId) return false
      } else if (actor.role === 'lecturer') {
        const isMine = c.lecturerId === actor.id
        const isOpenVisible =
          c.status === 'published' && c.lecturerId === null && !blockedCompanyIds.has(c.companyId)
        if (!isMine && !isOpenVisible) return false
        if (filters?.scope === 'job_board' && !isOpenVisible) return false
        if (filters?.scope === 'mine' && !isMine) return false
      } else if (isManagementRole(actor.role)) {
        if (filters?.scope === 'mine' && c.lecturerId !== actor.id) return false
        if (filters?.scope === 'job_board') {
          const openJob =
            c.status === 'published' &&
            c.lecturerId === null &&
            (!actor.isLecturer || !blockedCompanyIds.has(c.companyId))
          if (!openJob) return false
        }
      }
      if (filters?.status && c.status !== filters.status) return false
      if (filters?.companyId && c.companyId !== filters.companyId) return false
      if (filters?.lecturerId && c.lecturerId !== filters.lecturerId) return false
      if (filters?.fromDate && c.lastEndDate < filters.fromDate) return false
      if (filters?.toDate && c.firstStartDate > filters.toDate) return false
      if (
        filters?.timeline &&
        classifyCourseTimeline(c.firstStartDate, c.lastEndDate, todayBerlin) !== filters.timeline
      ) {
        return false
      }
      if (searchLower) {
        const hit =
          c.title.toLowerCase().includes(searchLower) ||
          c.courseCode.toLowerCase().includes(searchLower) ||
          c.description.toLowerCase().includes(searchLower) ||
          c.className.toLowerCase().includes(searchLower) ||
          c.labelsJson.toLowerCase().includes(searchLower) ||
          (c.company?.name.toLowerCase().includes(searchLower) ?? false) ||
          (c.lecturer?.name.toLowerCase().includes(searchLower) ?? false)
        if (!hit) return false
      }
      return true
    })
    .map((c) =>
      mapCourseDto(
        actor,
        c,
        c.company ?? undefined,
        c.lecturer ?? null,
        c.sessions,
        todayBerlin,
        needsLecturerCtx
          ? { profile: lecturerProfile, assignedSessions: lecturerAssignedSessions, fallbackBps }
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
  if (!course) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
  if (actor.role === 'company' && course.companyId !== actor.companyId) {
    throw new DaoError(403, 'FORBIDDEN', 'You can only view your own company courses')
  }
  if (actor.role === 'lecturer' && course.lecturerId !== actor.id) {
    if (course.status !== 'published' || course.lecturerId !== null) {
      throw new DaoError(403, 'FORBIDDEN', 'You do not have access to this course')
    }
    if (getBlockedCompanyIdsForLecturer(db, actor.id).has(course.companyId)) {
      throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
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
  if (!company) throw new DaoError(404, 'COMPANY_NOT_FOUND', 'Company not found')

  const schedule = computeCourseSchedule(input.sessions)
  const lecturerId = input.lecturerId?.trim() || null
  const status: CourseStatus =
    lecturerId && input.status === 'published' ? 'assigned' : input.status

  if (lecturerId) {
    validateAssignedLecturerInTx(tx, {
      companyId,
      lecturerId,
      checkBlock: true,
      checkOverlap: status === 'assigned',
      sessions: schedule.sortedSessions,
      notFoundMessage: 'Assigned lecturer not found or inactive',
      blockMessage: 'This lecturer is blocked by the selected company',
    })
  }

  const isMgmt = isManagementRole(actor.role)
  const lecturerPayoutMode: CoursePayoutMode = isMgmt
    ? input.lecturerPayoutMode
    : (trustedTemplateMeta?.lecturerPayoutMode ?? 'auto')
  const lecturerPayoutValue = isMgmt
    ? (input.lecturerPayoutValue ?? null)
    : (trustedTemplateMeta?.lecturerPayoutValue ?? null)
  const internalNotes = isMgmt
    ? input.internalNotes.trim()
    : (trustedTemplateMeta?.internalNotes ?? '')
  const lecturerFeeCents = resolveCourseLecturerFeeInTx(tx, {
    companyPriceCents: input.companyPriceCents,
    totalDays: schedule.totalDays,
    lecturerPayoutMode,
    lecturerPayoutValue,
    lecturerId,
  })

  const rawCode = input.courseCode?.trim()
  const dup = rawCode
    ? tx.select({ id: courses.id }).from(courses).where(eq(courses.courseCode, rawCode)).get()
    : undefined
  const courseCode = rawCode && !dup ? rawCode : generateCourseCodeInTx(tx)

  const nowIso = nowUtcIso()
  const courseId = randomUUID()
  const normalizedLabels = ensureLabelsExistInTx(
    tx,
    input.labels ?? [],
    companyId,
    actor.id,
    nowIso,
  )
  const baseFields = {
    companyId,
    title: input.title.trim(),
    description: input.description.trim(),
    className: (input.className ?? '').trim(),
    labelsJson: JSON.stringify(normalizedLabels),
    requiresExam: input.requiresExam,
    requiresCertification: input.requiresCertification,
    accessType: input.accessType,
    credentialsProvided: input.credentialsProvided,
    meetingLink: input.meetingLink?.trim() || null,
    companyPriceCents: input.companyPriceCents,
    internalNotes,
    createdAt: nowIso,
    updatedAt: nowIso,
  }
  const createdCourse = tx
    .insert(courses)
    .values({
      id: courseId,
      courseCode,
      lecturerId,
      templateId: input.templateId ?? null,
      status,
      lecturerPayoutMode,
      lecturerPayoutValue,
      lecturerFeeCents,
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

  replaceSessionsInTx(tx, courseId, schedule.sortedSessions)

  if (input.saveAsTemplate) {
    tx.insert(courseTemplates)
      .values({
        id: randomUUID(),
        createdByUserId: actor.id,
        lecturerPayoutOverrideMode: lecturerPayoutMode,
        lecturerPayoutOverrideValue: lecturerPayoutValue,
        defaultSessionsJson: JSON.stringify(schedule.sortedSessions),
        ...baseFields,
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
    enqueueEmailsInTx(
      tx,
      [...getActiveManagementEmailsInTx(tx), company.contactEmail],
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
      if (!existing) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
      if (actor.role === 'company' && existing.companyId !== actor.companyId) {
        throw new DaoError(403, 'FORBIDDEN', 'You can only edit your own company courses')
      }

      const isMgmt = isManagementRole(actor.role)
      const nextCompanyId = isMgmt && input.companyId ? input.companyId : existing.companyId
      const company = tx.select().from(companies).where(eq(companies.id, nextCompanyId)).get()
      if (!company) throw new DaoError(404, 'COMPANY_NOT_FOUND', 'Company not found')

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
      const nextStatus: CourseStatus =
        nextLecturerId && input.status === 'published'
          ? 'assigned'
          : (input.status ?? existing.status)

      if (
        actor.role === 'company' &&
        existing.status !== 'draft' &&
        nextStatus === 'cancelled' &&
        existing.status !== 'cancelled'
      ) {
        const daysUntilStart = daysBetweenBerlinDates(formatBerlinDate(), existing.firstStartDate)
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
        validateAssignedLecturerInTx(tx, {
          companyId: nextCompanyId,
          lecturerId: nextLecturerId,
          checkBlock: lecturerChanged,
          checkOverlap:
            nextStatus === 'assigned' && Boolean(lecturerChanged || input.sessions || input.status),
          sessions: schedule.sortedSessions,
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
      const nextNotes =
        isMgmt && input.internalNotes !== undefined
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
      const nextLabelsJson =
        input.labels !== undefined
          ? JSON.stringify(ensureLabelsExistInTx(tx, input.labels, nextCompanyId, actor.id, nowIso))
          : existing.labelsJson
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
      if (!updated) throw new DaoError(500, 'COURSE_UPDATE_FAILED', 'Failed to update course')

      if (input.sessions) replaceSessionsInTx(tx, courseId, schedule.sortedSessions, true)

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
        enqueueEmailsInTx(
          tx,
          [...getActiveManagementEmailsInTx(tx), company.contactEmail],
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
          enqueueEmailsInTx(
            tx,
            [...getActiveManagementEmailsInTx(tx), company.contactEmail],
            `[Luminovia] Kurs angelegt & zugewiesen: ${updated.title} (${updated.courseCode})`,
            `Der Kurs "${updated.title}" (${updated.courseCode}) wurde für ${company.name} angelegt und direkt an ${assignedLecturer?.name ?? updated.lecturerId} zugewiesen.`,
            undefined,
            nowIso,
          )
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
      }
      return loadCourseDtoInTx(tx, actor, courseId)
    },
    { behavior: 'immediate' },
  )
}
