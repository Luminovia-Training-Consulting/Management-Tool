import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, or } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import {
  calendarEvents,
  companies,
  companyLecturerBlocks,
  courses,
  courseSessions,
  courseTemplates,
  lecturerProfiles,
  users,
} from '../db/schema'
import type { LecturerProfileRow } from '../db/schema'
import type { CreateCourseInput, UpdateCourseInput } from '../../shared/schemas/courses'
import { isLecturerRole, isManagementRole } from '../../shared/schemas/common'
import type { CoursePayoutMode, CourseStatus } from '../../shared/schemas/common'
import {
  classifyCourseTimeline,
  formatBerlinDate,
  nowUtcIso,
  resolveFreeCancellationUntil,
} from '../../shared/utils/dates'
import type { SessionDateRange } from '../../shared/utils/dates'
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
  computeCoursePublicDiff,
  computeCourseSchedule,
  generateCourseCodeInTx,
  loadCourseDtoInTx,
  mapCourseDto,
  notifyAvailableLecturersInTx,
  notifyCourseChangeInTx,
  parseApplicants,
  parsePayoutSplits,
  resolveCourseLecturerFeeInTx,
  validateAssignedLecturerInTx,
} from './course-rules.dao'
import type { ComputedSchedule, CourseDto } from './course-rules.dao'
import { ensureLabelsExistInTx } from './labels.dao'
import { getDefaultPlatformShareBps } from './settings.dao'

export {
  computeCourseSchedule,
  hasLecturerOverlapInTx,
  isLecturerBlockedInTx,
} from './course-rules.dao'
export type { CourseDto } from './course-rules.dao'
export {
  applyForCourse,
  archiveCourse,
  assignSessionSubstitute,
  cancelCourseByLecturer,
  claimCourse,
  cloneCourse,
  completeCourse,
  deleteCourse,
  deleteCoursesBulk,
  enqueueDueAccessReminders,
  enqueueDueCourseReminders,
  rejectLecturerFromCourse,
  resolveCourseApplicant,
  saveCourseAsTemplate,
} from './course-workflow.dao'
export { publishDraftCoursesBulk } from './course-bulk.dao'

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

function replaceSessionsInTx(
  tx: DbOrTx,
  courseId: string,
  sessions: ComputedSchedule['sortedSessions'],
  clearFirst = false,
): void {
  if (clearFirst) tx.delete(courseSessions).where(eq(courseSessions.courseId, courseId)).run()
  if (sessions.length === 0) return
  tx.insert(courseSessions)
    .values(sessions.map((s) => ({ id: randomUUID(), courseId, ...s })))
    .run()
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
  if (filters?.lecturerId) conditions.push(eq(courses.lecturerId, filters.lecturerId))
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
    blockedCompanyIds = getBlockedCompanyIdsForLecturer(db, actor.id)
    lecturerProfile = isLecturerRole(actor.role)
      ? db.query.lecturerProfiles.findFirst({ where: eq(lecturerProfiles.userId, actor.id) }).sync()
      : undefined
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
          c.labelsJson.toLowerCase().includes(searchLower) ||
          (c.company?.name.toLowerCase().includes(searchLower) ?? false) ||
          (c.lecturer?.name.toLowerCase().includes(searchLower) ?? false) ||
          subHit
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
  if (course.archivedAt && !isManagementRole(actor.role)) {
    throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
  }
  if (actor.role === 'company' && course.companyId !== actor.companyId) {
    throw new DaoError(403, 'FORBIDDEN', 'You can only view your own company courses')
  }
  if (isLecturerRole(actor.role)) {
    if (course.status === 'draft') {
      throw new DaoError(403, 'FORBIDDEN', 'You do not have access to this course')
    }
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
        if (getBlockedCompanyIdsForLecturer(db, actor.id).has(course.companyId)) {
          throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
        }
      }
    }
  }
  return loadCourseDtoInTx(db, actor, courseId, course)
}

export function createCourseInTx(
  tx: DbOrTx,
  actor: SessionActor,
  input: CreateCourseInput,
  trustedTemplateMeta?: {
    lecturerPayoutMode: CoursePayoutMode
    lecturerPayoutValue: number | null
    seniorLecturerPayoutValue?: number | null
    internalNotes: string
  },
): CourseDto {
  if (isLecturerRole(actor.role)) {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot create courses')
  }
  const companyId = actor.role === 'company' ? actor.companyId : input.companyId
  if (!companyId) {
    throw new DaoError(400, 'COMPANY_REQUIRED', 'A company must be specified for the course')
  }
  const company = tx.select().from(companies).where(eq(companies.id, companyId)).get()
  if (!company) throw new DaoError(404, 'COMPANY_NOT_FOUND', 'Company not found')

  const isMgmt = isManagementRole(actor.role)
  if (!isMgmt && input.status !== 'draft' && input.status !== 'published') {
    throw new DaoError(403, 'FORBIDDEN', 'Companies can only create draft or published courses')
  }
  const sanitizedSessions = isMgmt
    ? input.sessions
    : input.sessions.map((s) => ({ ...s, lecturerId: null }))
  const schedule = computeCourseSchedule(sanitizedSessions)
  const lecturerId = isMgmt ? input.lecturerId?.trim() || null : null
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
      exposeConflictDetails: isMgmt,
    })
  }
  if (isMgmt) {
    const subIds = [
      ...new Set(
        schedule.sortedSessions
          .map((s) => s.lecturerId)
          .filter((id): id is string => Boolean(id && id !== lecturerId)),
      ),
    ]
    for (const subId of subIds) {
      validateAssignedLecturerInTx(tx, {
        companyId,
        lecturerId: subId,
        checkBlock: true,
        checkOverlap: status === 'assigned',
        sessions: schedule.sortedSessions.filter((s) => s.lecturerId === subId),
        notFoundMessage: 'Substitute lecturer not found or inactive',
        blockMessage: 'Substitute lecturer is blocked by the selected company',
        exposeConflictDetails: true,
      })
    }
  }
  const lecturerPayoutMode: CoursePayoutMode = isMgmt
    ? input.lecturerPayoutMode
    : (trustedTemplateMeta?.lecturerPayoutMode ?? 'auto')
  const lecturerPayoutValue = isMgmt
    ? (input.lecturerPayoutValue ?? null)
    : (trustedTemplateMeta?.lecturerPayoutValue ?? null)
  const seniorLecturerPayoutValue = isMgmt
    ? (input.seniorLecturerPayoutValue ?? null)
    : (trustedTemplateMeta?.seniorLecturerPayoutValue ?? null)
  const internalNotes = isMgmt
    ? input.internalNotes.trim()
    : (trustedTemplateMeta?.internalNotes ?? '')
  const lecturerFeeCents = resolveCourseLecturerFeeInTx(tx, {
    companyPriceCents: input.companyPriceCents,
    totalDays: schedule.totalDays,
    lecturerPayoutMode,
    lecturerPayoutValue,
    seniorLecturerPayoutValue,
    company,
    companyId,
    lecturerId,
  })

  const rawCode = input.courseCode?.trim()
  const dup = rawCode
    ? tx.select({ id: courses.id }).from(courses).where(eq(courses.courseCode, rawCode)).get()
    : undefined
  const courseCode = rawCode && !dup ? rawCode : generateCourseCodeInTx(tx)

  const nowIso = nowUtcIso()
  const courseId = randomUUID()
  if (input.templateId) {
    const tpl = tx
      .select({ id: courseTemplates.id, companyId: courseTemplates.companyId })
      .from(courseTemplates)
      .where(eq(courseTemplates.id, input.templateId))
      .get()
    if (!tpl || tpl.companyId !== companyId) {
      throw new DaoError(
        400,
        'TEMPLATE_COMPANY_MISMATCH',
        'Referenced course template does not exist or belongs to a different company',
      )
    }
  }
  const normalizedLabels = ensureLabelsExistInTx(
    tx,
    input.labels ?? [],
    isMgmt ? null : companyId,
    actor.id,
    nowIso,
  )
  const baseFields = {
    companyId,
    title: input.title.trim(),
    description: input.description.trim(),
    className: (input.className ?? '').trim(),
    labelsJson: JSON.stringify(normalizedLabels),
    currency: input.currency ?? 'EUR',
    claimMode: input.claimMode ?? 'instant',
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
      seniorLecturerPayoutValue,
      lecturerFeeCents,
      clientBillingStatus: isMgmt ? (input.clientBillingStatus ?? 'unbilled') : 'unbilled',
      freeCancellationUntil: resolveFreeCancellationUntil(
        schedule.firstStartDate,
        input.freeCancellationUntil,
      ),
      cancellationBilling: isMgmt ? (input.cancellationBilling ?? 'none') : 'none',
      deliveryNote: input.deliveryNote?.trim() ?? '',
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
        seniorLecturerPayoutOverrideValue: seniorLecturerPayoutValue,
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
    details: {
      companyId,
      lecturerId,
      status,
      currency: createdCourse.currency,
      claimMode: createdCourse.claimMode,
      saveAsTemplate: input.saveAsTemplate,
    },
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
  return loadCourseDtoInTx(tx, actor, courseId, createdCourse, company)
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
  if (isLecturerRole(actor.role)) {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot edit courses')
  }

  return db.transaction(
    (tx) => {
      const existing = tx.select().from(courses).where(eq(courses.id, courseId)).get()
      if (!existing) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
      if (actor.role === 'company' && existing.companyId !== actor.companyId) {
        throw new DaoError(403, 'FORBIDDEN', 'You can only edit your own company courses')
      }

      // Post-publish client lock: companies may only update access provisioning fields on non-draft courses.
      if (actor.role === 'company' && existing.status !== 'draft') {
        const accessOnlyKeys = new Set(['credentialsProvided', 'meetingLink', 'accessType'])
        const requestedKeys = Object.entries(input)
          .filter(([, v]) => v !== undefined)
          .map(([k]) => k)
        const hasLockedEdit = requestedKeys.some((k) => !accessOnlyKeys.has(k))
        if (hasLockedEdit) {
          throw new DaoError(
            409,
            'POST_PUBLISH_LOCKED',
            'Published or assigned courses cannot be edited directly; please submit a change request.',
          )
        }
      }

      const isMgmt = isManagementRole(actor.role)
      const nextCompanyId = isMgmt && input.companyId ? input.companyId : existing.companyId
      const company = tx.select().from(companies).where(eq(companies.id, nextCompanyId)).get()
      if (!company) throw new DaoError(404, 'COMPANY_NOT_FOUND', 'Company not found')

      const beforeSessions = tx
        .select()
        .from(courseSessions)
        .where(eq(courseSessions.courseId, courseId))
        .orderBy(asc(courseSessions.sortOrder))
        .all()
      const rawSessions = input.sessions
        ? isMgmt
          ? input.sessions
          : input.sessions.map((s) => ({ ...s, lecturerId: null }))
        : undefined
      const schedule = rawSessions
        ? computeCourseSchedule(rawSessions)
        : {
            firstStartDate: existing.firstStartDate,
            lastEndDate: existing.lastEndDate,
            totalDays: existing.totalDays,
            sortedSessions: beforeSessions.map((s) => ({
              startDate: s.startDate,
              endDate: s.endDate,
              startTime: s.startTime,
              endTime: s.endTime,
              label: s.label,
              lecturerId: s.lecturerId ?? null,
              sortOrder: s.sortOrder,
            })),
          }

      if (!isMgmt && input.status && input.status !== 'draft' && input.status !== 'published') {
        throw new DaoError(403, 'FORBIDDEN', 'Companies can only set draft or published status')
      }
      const nextLecturerId = !isMgmt
        ? existing.lecturerId
        : input.lecturerId !== undefined
          ? input.lecturerId?.trim() || null
          : existing.lecturerId
      const companyChanged = nextCompanyId !== existing.companyId
      const previousCompany = companyChanged
        ? tx
            .select({ contactEmail: companies.contactEmail, name: companies.name })
            .from(companies)
            .where(eq(companies.id, existing.companyId))
            .get()
        : undefined
      const lecturerChanged = nextLecturerId !== existing.lecturerId
      const rawStatus: CourseStatus =
        nextLecturerId && input.status === 'published'
          ? 'assigned'
          : (input.status ?? existing.status)
      const nextStatus: CourseStatus =
        !nextLecturerId && rawStatus === 'assigned' ? 'published' : rawStatus

      if (
        nextLecturerId &&
        (lecturerChanged ||
          companyChanged ||
          nextStatus === 'assigned' ||
          nextStatus === 'completed')
      ) {
        validateAssignedLecturerInTx(tx, {
          companyId: nextCompanyId,
          lecturerId: nextLecturerId,
          checkBlock: Boolean(lecturerChanged || companyChanged),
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
      const nextSeniorPayoutValue =
        isMgmt && input.seniorLecturerPayoutValue !== undefined
          ? input.seniorLecturerPayoutValue
          : existing.seniorLecturerPayoutValue
      const nextNotes =
        isMgmt && input.internalNotes !== undefined
          ? input.internalNotes.trim()
          : existing.internalNotes
      const nextFee = !nextLecturerId
        ? 0
        : resolveCourseLecturerFeeInTx(tx, {
            companyPriceCents: nextPrice,
            totalDays: schedule.totalDays,
            lecturerPayoutMode: nextPayoutMode,
            lecturerPayoutValue: nextPayoutValue,
            seniorLecturerPayoutValue: nextSeniorPayoutValue,
            companyId: nextCompanyId,
            lecturerId: nextLecturerId,
          })

      const nowIso = nowUtcIso()
      const nextLabelsJson =
        input.labels !== undefined
          ? JSON.stringify(
              ensureLabelsExistInTx(
                tx,
                input.labels,
                isMgmt ? null : nextCompanyId,
                actor.id,
                nowIso,
              ),
            )
          : existing.labelsJson
      const nextBilling =
        isMgmt && input.clientBillingStatus !== undefined
          ? input.clientBillingStatus
          : existing.clientBillingStatus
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
          currency: input.currency ?? existing.currency,
          claimMode: input.claimMode ?? existing.claimMode,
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
          seniorLecturerPayoutValue: nextSeniorPayoutValue,
          lecturerFeeCents: nextFee,
          clientBillingStatus: nextBilling,
          clientInvoicedAt:
            nextBilling === 'invoiced' || nextBilling === 'paid'
              ? (existing.clientInvoicedAt ?? nowIso)
              : null,
          clientPaidAt: nextBilling === 'paid' ? (existing.clientPaidAt ?? nowIso) : null,
          freeCancellationUntil:
            input.freeCancellationUntil !== undefined
              ? resolveFreeCancellationUntil(schedule.firstStartDate, input.freeCancellationUntil)
              : existing.freeCancellationUntil,
          cancellationBilling:
            isMgmt && input.cancellationBilling !== undefined
              ? input.cancellationBilling
              : existing.cancellationBilling,
          deliveryNote:
            input.deliveryNote !== undefined ? input.deliveryNote.trim() : existing.deliveryNote,
          internalNotes: nextNotes,
          firstStartDate: schedule.firstStartDate,
          lastEndDate: schedule.lastEndDate,
          totalDays: schedule.totalDays,
          ...(nextStatus === 'cancelled' || !nextLecturerId ? { payoutSplitsJson: '[]' } : {}),
          termsConfirmedAt: !nextLecturerId
            ? null
            : lecturerChanged
              ? nowIso
              : existing.termsConfirmedAt,
          reminderSentAt:
            lecturerChanged || (input.sessions && nextStatus === 'assigned')
              ? null
              : existing.reminderSentAt,
          startNotificationSentAt:
            lecturerChanged || (input.sessions && nextStatus === 'assigned')
              ? null
              : existing.startNotificationSentAt,
          updatedAt: nowIso,
        })
        .where(eq(courses.id, courseId))
        .returning()
        .get()
      if (!updated) throw new DaoError(500, 'COURSE_UPDATE_FAILED', 'Failed to update course')

      if (input.sessions) replaceSessionsInTx(tx, courseId, schedule.sortedSessions, true)
      if (nextStatus === 'cancelled' || !nextLecturerId) {
        tx.update(courseSessions)
          .set({ lecturerId: null })
          .where(eq(courseSessions.courseId, courseId))
          .run()
      }
      const afterSessions = input.sessions
        ? tx
            .select()
            .from(courseSessions)
            .where(eq(courseSessions.courseId, courseId))
            .orderBy(asc(courseSessions.sortOrder))
            .all()
        : beforeSessions
      const publicDiffs = computeCoursePublicDiff(existing, beforeSessions, updated, afterSessions)

      insertAuditLogInTx(tx, {
        actor,
        action: 'course.updated',
        entityType: 'course',
        entityId: courseId,
        summary: `Updated course ${updated.courseCode}: ${updated.title}`,
        details: { status: updated.status, fields: Object.keys(input), changes: publicDiffs },
        nowIso,
      })

      if (companyChanged && previousCompany?.contactEmail && existing.status !== 'draft') {
        enqueueEmailInTx(tx, {
          to: previousCompany.contactEmail,
          subject: `[Luminovia] Kurszuordnung geändert: ${updated.title} (${updated.courseCode})`,
          text: `Der Kurs "${updated.title}" (${updated.courseCode}) wurde von ${actor.name} aus Ihrem Unternehmenskonto (${previousCompany.name}) entfernt.`,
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
        notifyAvailableLecturersInTx(tx, updated, company, schedule.sortedSessions, nowIso)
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
        notifyCourseChangeInTx(tx, updated, company.contactEmail, actor.name, nowIso, publicDiffs)
        if (updated.status === 'published') {
          notifyAvailableLecturersInTx(
            tx,
            updated,
            company,
            schedule.sortedSessions,
            nowIso,
            existing.lecturerId,
          )
        }
        notified = true
      }

      if (!notified && existing.status !== 'draft') {
        notifyCourseChangeInTx(tx, updated, company.contactEmail, actor.name, nowIso, publicDiffs)
      }
      return loadCourseDtoInTx(tx, actor, courseId, updated, company)
    },
    { behavior: 'immediate' },
  )
}
