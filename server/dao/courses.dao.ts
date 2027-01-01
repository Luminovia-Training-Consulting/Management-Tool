import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, gte, inArray, lte } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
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
import type { CourseSessionRow, LecturerProfileRow } from '../db/schema'
import type { CreateCourseInput, UpdateCourseInput } from '../../shared/schemas/courses'
import { isManagementRole } from '../../shared/schemas/common'
import type { CoursePayoutMode, CourseStatus } from '../../shared/schemas/common'
import {
  classifyCourseTimeline,
  COMPANY_DELETE_MIN_DAYS_BEFORE,
  daysBetweenBerlinDates,
  formatBerlinDate,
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
  computeCourseSchedule,
  generateCourseCodeInTx,
  loadCourseDtoInTx,
  mapCourseDto,
  notifyAvailableLecturersInTx,
  notifyCourseChangeInTx,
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
  cancelCourseByLecturer,
  claimCourse,
  completeCourse,
  deleteCourse,
  deleteCoursesBulk,
  enqueueDueAccessReminders,
  enqueueDueCourseReminders,
  rejectLecturerFromCourse,
} from './course-workflow.dao'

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
  const needsLecturerCtx = actor.role === 'lecturer' || Boolean(actor.isLecturer)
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

  let blockedCompanyIds = new Set<string>()
  let lecturerProfile: LecturerProfileRow | undefined
  let defaultPlatformShareBps: number | undefined
  const lecturerAssignedSessions: CourseSessionRow[] = []
  if (needsLecturerCtx) {
    blockedCompanyIds = getBlockedCompanyIdsForLecturer(db, actor.id)
    lecturerProfile = db.query.lecturerProfiles
      .findFirst({ where: eq(lecturerProfiles.userId, actor.id) })
      .sync()
    if (actor.role === 'lecturer') {
      defaultPlatformShareBps = getDefaultPlatformShareBps(db)
    }
    const assignedCourses =
      conditions.length > 0
        ? db.query.courses
            .findMany({
              where: and(eq(courses.lecturerId, actor.id), eq(courses.status, 'assigned')),
              with: { sessions: true },
            })
            .sync()
        : allRows.filter((c) => c.lecturerId === actor.id && c.status === 'assigned')
    for (const c of assignedCourses) {
      lecturerAssignedSessions.push(...c.sessions)
    }
  }

  const todayBerlin = formatBerlinDate()
  const searchLower = filters?.search?.trim().toLowerCase() ?? ''
  return allRows
    .filter((c) => {
      if (actor.role === 'lecturer') {
        const isMine = c.lecturerId === actor.id && c.status !== 'draft'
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
          ? {
              db,
              profile: lecturerProfile,
              assignedSessions: lecturerAssignedSessions,
              defaultPlatformShareBps,
            }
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
  if (actor.role === 'lecturer') {
    if (course.status === 'draft') {
      throw new DaoError(403, 'FORBIDDEN', 'You do not have access to this course')
    }
    if (course.lecturerId !== actor.id) {
      if (course.status !== 'published' || course.lecturerId !== null) {
        throw new DaoError(403, 'FORBIDDEN', 'You do not have access to this course')
      }
      if (getBlockedCompanyIdsForLecturer(db, actor.id).has(course.companyId)) {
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

      const existingSessions = !input.sessions
        ? tx
            .select()
            .from(courseSessions)
            .where(eq(courseSessions.courseId, courseId))
            .orderBy(asc(courseSessions.sortOrder))
            .all()
        : []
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

      if (actor.role === 'company' && existing.status !== 'draft') {
        const daysUntilStart = daysBetweenBerlinDates(formatBerlinDate(), existing.firstStartDate)
        if (daysUntilStart < COMPANY_DELETE_MIN_DAYS_BEFORE) {
          if (nextStatus === 'cancelled' && existing.status !== 'cancelled') {
            throw new DaoError(
              409,
              'DELETE_DEADLINE_PASSED',
              `Non-draft courses can only be cancelled at least ${COMPANY_DELETE_MIN_DAYS_BEFORE} days before start (${daysUntilStart} days remaining)`,
            )
          }
          throw new DaoError(
            409,
            'UPDATE_DEADLINE_PASSED',
            'Kursänderungen innerhalb von 7 Tagen vor Kursstart erfordern einen Änderungsantrag.',
          )
        }
      }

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

      insertAuditLogInTx(tx, {
        actor,
        action: 'course.updated',
        entityType: 'course',
        entityId: courseId,
        summary: `Updated course ${updated.courseCode}: ${updated.title}`,
        details: { status: updated.status, fields: Object.keys(input) },
        nowIso,
      })

      if (companyChanged && previousCompany?.contactEmail && existing.status !== 'draft') {
        enqueueEmailInTx(tx, {
          to: previousCompany.contactEmail,
          subject: `[Luminovia] Kurszuordnung geändert: ${updated.title} (${updated.courseCode})`,
          text: `Die Unternehmenszuordnung für den Kurs "${updated.title}" (${updated.courseCode}) wurde von ${actor.name} geändert (${previousCompany.name} → ${company.name}).`,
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
        notifyCourseChangeInTx(tx, updated, company.contactEmail, actor.name, nowIso)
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
        notifyCourseChangeInTx(tx, updated, company.contactEmail, actor.name, nowIso)
      }
      return loadCourseDtoInTx(tx, actor, courseId)
    },
    { behavior: 'immediate' },
  )
}

export function publishDraftCoursesBulk(
  actor: SessionActor,
  ids: readonly string[],
  db: AppDatabase = getDb().db,
): { published: number; courses: CourseDto[] } {
  if (actor.role === 'lecturer') {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot publish courses')
  }
  const uniqueIds = [...new Set(ids.map((id) => id.trim()).filter(Boolean))]
  if (uniqueIds.length === 0) {
    throw new DaoError(400, 'EMPTY_SELECTION', 'At least one course id is required')
  }

  return db.transaction(
    (tx) => {
      const rows = tx.select().from(courses).where(inArray(courses.id, uniqueIds)).all()
      if (rows.length !== uniqueIds.length) {
        throw new DaoError(404, 'COURSE_NOT_FOUND', 'One or more selected courses were not found')
      }
      if (actor.role === 'company') {
        for (const c of rows) {
          if (c.companyId !== actor.companyId) {
            throw new DaoError(403, 'FORBIDDEN', 'You can only publish your own company courses')
          }
        }
      }

      const drafts = rows.filter((c) => c.status === 'draft')
      if (drafts.length === 0) return { published: 0, courses: [] }

      const draftIds = drafts.map((c) => c.id)
      const companyMap = new Map(
        tx
          .select()
          .from(companies)
          .where(inArray(companies.id, [...new Set(drafts.map((c) => c.companyId))]))
          .all()
          .map((c) => [c.id, c]),
      )
      const sessionsByCourse = new Map<string, CourseSessionRow[]>()
      for (const s of tx
        .select()
        .from(courseSessions)
        .where(inArray(courseSessions.courseId, draftIds))
        .orderBy(asc(courseSessions.sortOrder))
        .all()) {
        const list = sessionsByCourse.get(s.courseId) ?? []
        list.push(s)
        sessionsByCourse.set(s.courseId, list)
      }
      const managementEmails = getActiveManagementEmailsInTx(tx)
      const nowIso = nowUtcIso()
      const publishedDtos: CourseDto[] = []

      for (const course of drafts) {
        const company = companyMap.get(course.companyId)
        if (!company) throw new DaoError(404, 'COMPANY_NOT_FOUND', 'Company not found')
        const sessions = sessionsByCourse.get(course.id) ?? []
        const isAssigned = Boolean(course.lecturerId)
        let nextFee = 0

        if (isAssigned && course.lecturerId) {
          validateAssignedLecturerInTx(tx, {
            companyId: course.companyId,
            lecturerId: course.lecturerId,
            checkBlock: true,
            checkOverlap: true,
            sessions,
            excludeCourseId: course.id,
            notFoundMessage: 'Lecturer not found or inactive',
            blockMessage: 'This lecturer is blocked by this company',
          })
          nextFee = resolveCourseLecturerFeeInTx(tx, {
            companyPriceCents: course.companyPriceCents,
            totalDays: course.totalDays,
            lecturerPayoutMode: course.lecturerPayoutMode,
            lecturerPayoutValue: course.lecturerPayoutValue,
            lecturerId: course.lecturerId,
          })
        }

        const nextStatus: CourseStatus = isAssigned ? 'assigned' : 'published'
        const updated = tx
          .update(courses)
          .set({
            status: nextStatus,
            lecturerFeeCents: nextFee,
            termsConfirmedAt: isAssigned ? nowIso : null,
            updatedAt: nowIso,
          })
          .where(eq(courses.id, course.id))
          .returning()
          .get()
        if (!updated) throw new DaoError(500, 'COURSE_UPDATE_FAILED', 'Failed to publish course')

        if (isAssigned && course.lecturerId) {
          const lec = tx
            .select({ email: users.email, name: users.name })
            .from(users)
            .where(eq(users.id, course.lecturerId))
            .get()
          if (lec) {
            enqueueEmailInTx(tx, {
              to: lec.email,
              subject: `[Luminovia] Kurs zugewiesen: ${updated.title} (${updated.courseCode})`,
              text: `Hallo ${lec.name},\n\nIhnen wurde der Kurs "${updated.title}" (${updated.courseCode}) bei ${company.name} verbindlich zugewiesen.\nZeitraum: ${updated.firstStartDate} bis ${updated.lastEndDate} (${updated.totalDays} Tage).`,
              nowIso,
            })
          }
          enqueueEmailsInTx(
            tx,
            [...managementEmails, company.contactEmail],
            `[Luminovia] Kurs angelegt & zugewiesen: ${updated.title} (${updated.courseCode})`,
            `Der Kurs "${updated.title}" (${updated.courseCode}) wurde für ${company.name} angelegt und direkt an ${lec?.name ?? course.lecturerId} zugewiesen.`,
            undefined,
            nowIso,
          )
        } else {
          enqueueEmailsInTx(
            tx,
            [...managementEmails, company.contactEmail],
            `[Luminovia] Kurs veröffentlicht: ${updated.title} (${updated.courseCode})`,
            `Der Kurs "${updated.title}" (${updated.courseCode}) wurde im Job Board veröffentlicht.`,
            undefined,
            nowIso,
          )
          notifyAvailableLecturersInTx(tx, updated, company, sessions, nowIso)
        }

        insertAuditLogInTx(tx, {
          actor,
          action: 'course.updated',
          entityType: 'course',
          entityId: updated.id,
          summary: `Bulk published course ${updated.courseCode}: ${updated.title}`,
          details: { status: nextStatus, bulk: true },
          nowIso,
        })
        publishedDtos.push(loadCourseDtoInTx(tx, actor, updated.id))
      }

      return { published: publishedDtos.length, courses: publishedDtos }
    },
    { behavior: 'immediate' },
  )
}
