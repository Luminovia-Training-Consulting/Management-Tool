import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, or } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { calendarEvents, courses, courseSessions, lecturerProfiles, users } from '../db/schema'
import type { LecturerProfileRow } from '../db/schema'
import { isLecturerRole, isManagementRole } from '../../shared/schemas/common'
import type { CourseStatus } from '../../shared/schemas/common'
import { classifyCourseTimeline, formatBerlinDate } from '../../shared/utils/dates'
import type { SessionDateRange } from '../../shared/utils/dates'
import { DaoError, safeJsonParse } from './audit.dao'
import type { SessionActor } from './audit.dao'
import { getBlockedCompanyIdsForLecturer } from './company-blocks.dao'
import {
  loadCourseDtoInTx,
  mapCourseDto,
  parseApplicants,
  parsePayoutSplits,
} from './course-rules.dao'
import type { CourseDto } from './course-rules.dao'
import { getDefaultPlatformShareBps } from './settings.dao'

export interface CourseFilters {
  ids?: readonly string[]
  status?: CourseStatus
  companyId?: string
  lecturerId?: string
  timeline?: 'current' | 'upcoming' | 'past'
  scope?: 'all' | 'job_board' | 'mine'
  search?: string
  fromDate?: string
  toDate?: string
  includeArchived?: boolean
  archivedOnly?: boolean
}

export function listCourses(
  actor: SessionActor,
  filters?: CourseFilters,
  db: AppDatabase = getDb().db,
): CourseDto[] {
  const needsLecturerCtx = isLecturerRole(actor.role) || Boolean(actor.isLecturer)
  const conditions: SQL[] = []
  if (filters?.ids) {
    if (filters.ids.length === 0) return []
    conditions.push(inArray(courses.id, [...filters.ids]))
  }
  if (actor.role === 'company') {
    if (!actor.companyId) return []
    conditions.push(eq(courses.companyId, actor.companyId))
  } else if (filters?.companyId) {
    conditions.push(eq(courses.companyId, filters.companyId))
  }
  const allowArchived = isManagementRole(actor.role)
  if (allowArchived && filters?.archivedOnly) {
    conditions.push(isNotNull(courses.archivedAt))
  } else if (!allowArchived || !filters?.includeArchived) {
    conditions.push(isNull(courses.archivedAt))
  }
  if (filters?.status) conditions.push(eq(courses.status, filters.status))
  if (filters?.lecturerId) {
    const subCourseIds = db
      .selectDistinct({ courseId: courseSessions.courseId })
      .from(courseSessions)
      .where(eq(courseSessions.lecturerId, filters.lecturerId))
      .all()
      .map((r) => r.courseId)
    conditions.push(
      subCourseIds.length > 0
        ? or(eq(courses.lecturerId, filters.lecturerId), inArray(courses.id, subCourseIds))!
        : eq(courses.lecturerId, filters.lecturerId),
    )
  }
  if (filters?.fromDate) conditions.push(gte(courses.lastEndDate, filters.fromDate))
  if (filters?.toDate) conditions.push(lte(courses.firstStartDate, filters.toDate))

  const allRows = db.query.courses
    .findMany({
      where: conditions.length > 0 ? and(...conditions) : undefined,
      orderBy: [desc(courses.firstStartDate), desc(courses.createdAt)],
      with: {
        company: true,
        lecturer: { columns: { id: true, name: true, avatarFileId: true } },
        sessions: { orderBy: [asc(courseSessions.sortOrder), asc(courseSessions.startDate)] },
      },
    })
    .sync()
  if (allRows.length === 0) return []

  const userIds = new Set<string>()
  for (const c of allRows) {
    if (c.lecturerId) userIds.add(c.lecturerId)
    for (const s of c.sessions) if (s.lecturerId) userIds.add(s.lecturerId)
    if (isManagementRole(actor.role)) {
      for (const a of parseApplicants(c.applicantsJson)) userIds.add(a.lecturerId)
      for (const sp of parsePayoutSplits(c.payoutSplitsJson)) userIds.add(sp.lecturerId)
    }
  }
  const userRows =
    userIds.size > 0
      ? db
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
  const applicantSkillsMap = new Map<string, string[]>()
  if (isManagementRole(actor.role)) {
    const appIds = [
      ...new Set(
        allRows.flatMap((c) => parseApplicants(c.applicantsJson).map((a) => a.lecturerId)),
      ),
    ]
    if (appIds.length > 0) {
      for (const p of db
        .select({ userId: lecturerProfiles.userId, skillsJson: lecturerProfiles.skillsJson })
        .from(lecturerProfiles)
        .where(inArray(lecturerProfiles.userId, appIds))
        .all()) {
        applicantSkillsMap.set(p.userId, safeJsonParse<string[]>(p.skillsJson, []))
      }
    }
  }

  let blockedCompanyIds = new Set<string>()
  let lecturerProfile: LecturerProfileRow | undefined
  let defaultPlatformShareBps: number | undefined
  const lecturerAssignedSessions: SessionDateRange[] = []
  let lecturerBlackouts: SessionDateRange[] = []
  if (needsLecturerCtx) {
    blockedCompanyIds = new Set(getBlockedCompanyIdsForLecturer(db, actor.id))
    lecturerProfile = db.query.lecturerProfiles
      .findFirst({ where: eq(lecturerProfiles.userId, actor.id) })
      .sync()
    if (isLecturerRole(actor.role)) {
      defaultPlatformShareBps = getDefaultPlatformShareBps(db)
    }
    const activeAssigned = db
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
    lecturerAssignedSessions.push(...activeAssigned)
    lecturerBlackouts = db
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
  }

  const todayBerlin = formatBerlinDate()
  const searchLower = filters?.search?.trim().toLowerCase() ?? ''
  return allRows
    .filter((c) => {
      const isSubstitute = c.sessions.some((s) => s.lecturerId === actor.id)
      if (isLecturerRole(actor.role)) {
        const isMine = (c.lecturerId === actor.id || isSubstitute) && c.status !== 'draft'
        const isOpenVisible =
          c.status === 'published' &&
          c.lecturerId === null &&
          !c.archivedAt &&
          !blockedCompanyIds.has(c.companyId)
        if (!isMine && !isOpenVisible) return false
        if (filters?.scope === 'job_board' && !isOpenVisible) return false
        if (filters?.scope === 'mine' && !isMine) return false
      } else if (isManagementRole(actor.role)) {
        if (filters?.scope === 'mine' && c.lecturerId !== actor.id && !isSubstitute) return false
        if (filters?.scope === 'job_board') {
          const openJob =
            c.status === 'published' &&
            c.lecturerId === null &&
            !c.archivedAt &&
            (!actor.isLecturer || !blockedCompanyIds.has(c.companyId))
          if (!openJob) return false
        }
      }
      if (
        filters?.timeline &&
        classifyCourseTimeline(c.firstStartDate, c.lastEndDate, todayBerlin) !== filters.timeline
      ) {
        return false
      }
      if (searchLower) {
        const subHit = c.sessions.some(
          (s) =>
            s.lecturerId &&
            (userNames.get(s.lecturerId)?.name.toLowerCase().includes(searchLower) ?? false),
        )
        const hit =
          c.title.toLowerCase().includes(searchLower) ||
          c.courseCode.toLowerCase().includes(searchLower) ||
          c.description.toLowerCase().includes(searchLower) ||
          c.className.toLowerCase().includes(searchLower) ||
          safeJsonParse<string[]>(c.labelsJson, []).some((l) =>
            l.toLowerCase().includes(searchLower),
          ) ||
          (c.company?.name.toLowerCase().includes(searchLower) ?? false) ||
          (c.lecturer?.name.toLowerCase().includes(searchLower) ?? false) ||
          subHit
        if (!hit) return false
      }
      return true
    })
    .map((c) => {
      const dto = mapCourseDto(
        actor,
        c,
        c.company ?? undefined,
        c.lecturer ?? null,
        c.sessions,
        todayBerlin,
        needsLecturerCtx
          ? {
              db,
              actorRole: actor.role,
              profile: lecturerProfile,
              assignedSessions: lecturerAssignedSessions,
              blackoutEvents: lecturerBlackouts,
              defaultPlatformShareBps,
            }
          : undefined,
        userNames,
        applicantSkillsMap,
      )
      if (isLecturerRole(actor.role) && blockedCompanyIds.has(c.companyId)) {
        dto.meetingLink = null
      }
      return dto
    })
}

export function getCourseById(
  actor: SessionActor,
  courseId: string,
  db: AppDatabase = getDb().db,
): CourseDto {
  const course = db.select().from(courses).where(eq(courses.id, courseId)).get()
  if (!course) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
  if (course.archivedAt && !isManagementRole(actor.role)) {
    throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
  }
  if (actor.role === 'company' && course.companyId !== actor.companyId) {
    throw new DaoError(403, 'FORBIDDEN', 'You can only view your own company courses')
  }
  let isBlockedCompany = false
  if (isLecturerRole(actor.role)) {
    if (course.status === 'draft') {
      throw new DaoError(403, 'FORBIDDEN', 'You do not have access to this course')
    }
    isBlockedCompany = new Set(getBlockedCompanyIdsForLecturer(db, actor.id)).has(course.companyId)
    if (course.lecturerId !== actor.id) {
      const isSubstitute = Boolean(
        db
          .select({ id: courseSessions.id })
          .from(courseSessions)
          .where(
            and(eq(courseSessions.courseId, course.id), eq(courseSessions.lecturerId, actor.id)),
          )
          .get(),
      )
      if (!isSubstitute) {
        if (course.status !== 'published' || course.lecturerId !== null || course.archivedAt) {
          throw new DaoError(403, 'FORBIDDEN', 'You do not have access to this course')
        }
        if (isBlockedCompany) {
          throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
        }
      }
    }
  }
  const dto = loadCourseDtoInTx(db, actor, courseId, course)
  if (isBlockedCompany) {
    dto.meetingLink = null
  }
  return dto
}
