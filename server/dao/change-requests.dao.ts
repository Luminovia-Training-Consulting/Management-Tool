import { randomUUID } from 'node:crypto'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, companyLecturerBlocks, courses, courseSessions, users } from '../db/schema'
import {
  purgeAccessRemindersForCourses,
  readChangeRequestsFile,
  updateChangeRequestsStore,
} from '../utils/audit-file'
import { isLecturerRole, isManagementRole } from '../../shared/schemas/common'
import type {
  ChangeRequestDto,
  CreateChangeRequestInput,
  ResolveChangeRequestInput,
} from '../../shared/schemas/courses'
import { nowUtcIso, resolveFreeCancellationUntil } from '../../shared/utils/dates'
import {
  DaoError,
  enqueueEmailInTx,
  enqueueEmailsInTx,
  getActiveManagementEmailsInTx,
  insertAuditLogInTx,
  isLecturerUserSql,
  requireManagement,
} from './audit.dao'
import type { SessionActor } from './audit.dao'
import { rejectPendingApplicantsJson } from './cascade-cleanup.dao'
import { insertCompanyBlockAndCleanupInTx } from './company-blocks.dao'
import {
  computeCoursePublicDiff,
  computeCourseSchedule,
  hasLecturerOverlapInTx,
  notifyCourseChangeInTx,
  reopenAssignedCourseInTx,
  resolveCourseLecturerFeeInTx,
} from './course-rules.dao'

const readAll = (db: AppDatabase) => readChangeRequestsFile<ChangeRequestDto>(db)

export function purgeChangeRequestsForScope(
  scope: {
    companyId?: string
    courseId?: string
    courseIds?: readonly string[]
    userId?: string
    userIds?: readonly string[]
    requestTypes?: ReadonlyArray<ChangeRequestDto['requestType']>
  },
  db: AppDatabase = getDb().db,
): number {
  const courseIdSet = scope.courseIds?.length ? new Set(scope.courseIds) : null
  const userIdSet = scope.userIds?.length ? new Set(scope.userIds) : null
  const typeSet = scope.requestTypes?.length ? new Set(scope.requestTypes) : null
  if (!scope.companyId && !scope.courseId && !courseIdSet && !scope.userId && !userIdSet) return 0
  return updateChangeRequestsStore<ChangeRequestDto, number>(db, (items) => {
    if (items.length === 0) return { items, result: 0 }
    const remaining = items.filter((r) => {
      if (typeSet && !typeSet.has(r.requestType)) return true
      if (scope.companyId && r.companyId === scope.companyId) return false
      const matchCourse =
        r.requestType !== 'block_lecturer' || Boolean(typeSet?.has('block_lecturer'))
      if (matchCourse && scope.courseId && r.courseId === scope.courseId) return false
      if (matchCourse && courseIdSet && r.courseId && courseIdSet.has(r.courseId)) return false
      const isLecReq = r.requestType === 'remove_lecturer' || r.requestType === 'block_lecturer'
      if (scope.userId && isLecReq && r.lecturerId === scope.userId) return false
      if (userIdSet && isLecReq && r.lecturerId && userIdSet.has(r.lecturerId)) return false
      return true
    })
    return { items: remaining, result: items.length - remaining.length }
  })
}

export function purgeChangeRequestsForCompanyBlock(
  companyId: string,
  lecturerId: string,
  reopenedCourseIds: readonly string[],
  db: AppDatabase = getDb().db,
): number {
  const reopenedSet = new Set(reopenedCourseIds)
  return updateChangeRequestsStore<ChangeRequestDto, number>(db, (items) => {
    if (items.length === 0) return { items, result: 0 }
    const remaining = items.filter((r) => {
      if (r.requestType === 'block_lecturer') {
        return !(r.companyId === companyId && r.lecturerId === lecturerId)
      }
      if (r.requestType === 'remove_lecturer') {
        if (r.courseId !== null && reopenedSet.has(r.courseId)) return false
        return !(r.companyId === companyId && r.lecturerId === lecturerId)
      }
      return true
    })
    return { items: remaining, result: items.length - remaining.length }
  })
}

export function purgeStaleResolvedChangeRequests(
  nowIso = nowUtcIso(),
  retentionDays = 30,
  db: AppDatabase = getDb().db,
): number {
  const safeDays = Math.max(1, Math.floor(retentionDays))
  const cutoffMs = Date.parse(nowIso) - safeDays * 86_400_000
  if (!Number.isFinite(cutoffMs)) return 0
  const existingCompanyIds = new Set(
    db
      .select({ id: companies.id })
      .from(companies)
      .all()
      .map((c) => c.id),
  )
  const activeCourseIds = new Set(
    db
      .select({ id: courses.id, status: courses.status, archivedAt: courses.archivedAt })
      .from(courses)
      .all()
      .filter(
        (c) =>
          !c.archivedAt &&
          c.status !== 'draft' &&
          c.status !== 'completed' &&
          c.status !== 'cancelled',
      )
      .map((c) => c.id),
  )
  const activeLecturerIds = new Set(
    db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.isActive, true), isLecturerUserSql()))
      .all()
      .map((u) => u.id),
  )
  const blockKeys = new Set(
    db
      .select({
        companyId: companyLecturerBlocks.companyId,
        lecturerId: companyLecturerBlocks.lecturerId,
      })
      .from(companyLecturerBlocks)
      .all()
      .map((b) => `${b.companyId}:${b.lecturerId}`),
  )
  return updateChangeRequestsStore<ChangeRequestDto, number>(db, (items) => {
    if (items.length === 0) return { items, result: 0 }
    const remaining = items.filter((r) => {
      if (!existingCompanyIds.has(r.companyId)) return false
      if (r.requestType === 'block_lecturer') {
        if (!r.lecturerId || !activeLecturerIds.has(r.lecturerId)) return false
        if (blockKeys.has(`${r.companyId}:${r.lecturerId}`)) return false
      } else if (r.courseId && !activeCourseIds.has(r.courseId)) {
        return false
      }
      const createdMs = Date.parse(r.createdAt)
      if (!Number.isFinite(createdMs) || createdMs < cutoffMs) return false
      return true
    })
    return { items: remaining, result: items.length - remaining.length }
  })
}

const REQUEST_TYPE_LABELS: Record<ChangeRequestDto['requestType'], string> = {
  remove_lecturer: 'Dozent entfernen',
  block_lecturer: 'Dozent sperren',
  cancel_course: 'Kurs stornieren',
  update_course: 'Kurs ändern',
}

export function listChangeRequests(
  actor: SessionActor,
  db: AppDatabase = getDb().db,
): ChangeRequestDto[] {
  if (isLecturerRole(actor.role)) return []
  const all = readAll(db).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  if (isManagementRole(actor.role)) return all
  return actor.companyId ? all.filter((r) => r.companyId === actor.companyId) : []
}

export function createChangeRequest(
  actor: SessionActor,
  input: CreateChangeRequestInput,
  db: AppDatabase = getDb().db,
): ChangeRequestDto {
  if (actor.role !== 'company' || !actor.companyId) {
    throw new DaoError(
      403,
      'FORBIDDEN',
      'Änderungsanträge können nur von einem zugeordneten Unternehmenskonto gestellt werden.',
    )
  }
  const companyId = actor.companyId

  const created = db.transaction(
    (tx) => {
      const company = tx.select().from(companies).where(eq(companies.id, companyId)).get()
      if (!company) throw new DaoError(404, 'COMPANY_NOT_FOUND', 'Company not found')

      let courseRow: typeof courses.$inferSelect | undefined
      if (input.courseId) {
        courseRow = tx.select().from(courses).where(eq(courses.id, input.courseId)).get()
        if (!courseRow) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
        if (courseRow.companyId !== companyId) {
          throw new DaoError(403, 'FORBIDDEN', 'You can only request changes for your own courses')
        }
        if (courseRow.archivedAt) {
          throw new DaoError(
            409,
            'COURSE_ARCHIVED',
            'Für archivierte Kurse können keine Änderungsanträge gestellt werden.',
          )
        }
        if (
          courseRow.status === 'draft' ||
          courseRow.status === 'completed' ||
          courseRow.status === 'cancelled'
        ) {
          throw new DaoError(
            409,
            'INVALID_STATUS',
            'Für Entwürfe, abgeschlossene oder stornierte Kurse können keine Änderungsanträge gestellt werden.',
          )
        }
      }

      const isLecturerTargetReq =
        input.requestType === 'remove_lecturer' || input.requestType === 'block_lecturer'
      const targetLecturerId = isLecturerTargetReq
        ? (input.lecturerId ?? courseRow?.lecturerId ?? null)
        : null
      if (input.requestType === 'block_lecturer' && !targetLecturerId) {
        throw new DaoError(
          400,
          'LECTURER_REQUIRED',
          'Bitte wählen Sie einen Dozenten für den Sperrantrag aus.',
        )
      }
      if (input.requestType === 'remove_lecturer') {
        if (!courseRow || courseRow.status !== 'assigned' || !courseRow.lecturerId) {
          throw new DaoError(
            409,
            'COURSE_NOT_ASSIGNED',
            'Diesem Kurs ist aktuell kein Dozent zugewiesen.',
          )
        }
        if (input.lecturerId && input.lecturerId !== courseRow.lecturerId) {
          throw new DaoError(
            409,
            'LECTURER_MISMATCH',
            'Der ausgewählte Dozent ist diesem Kurs nicht zugewiesen.',
          )
        }
      }
      const normalizedMeetingLink =
        input.patch?.meetingLink !== undefined ? input.patch.meetingLink?.trim() || null : undefined
      if (input.requestType === 'update_course' && courseRow && input.patch) {
        const beforeSessions = tx
          .select()
          .from(courseSessions)
          .where(eq(courseSessions.courseId, courseRow.id))
          .orderBy(asc(courseSessions.sortOrder), asc(courseSessions.startDate))
          .all()
        let simulatedSessions = beforeSessions
        if (input.patch.sessions && input.patch.sessions.length > 0) {
          const sched = computeCourseSchedule(input.patch.sessions)
          if (courseRow.lecturerId && courseRow.status === 'assigned') {
            const conflict = hasLecturerOverlapInTx(
              tx,
              courseRow.lecturerId,
              sched.sortedSessions,
              courseRow.id,
            )
            if (conflict.overlap) {
              throw new DaoError(
                409,
                conflict.reason === 'blackout' ? 'BLACKOUT_CONFLICT' : 'CALENDAR_OVERLAP',
                'Proposed session dates overlap with the assigned lecturer schedule',
              )
            }
          }
          simulatedSessions = sched.sortedSessions.map((s) => ({
            id: '',
            courseId: courseRow!.id,
            ...s,
            lecturerId: null,
          }))
        }
        const simulatedCourse = {
          ...courseRow,
          title: input.patch.title ?? courseRow.title,
          description: input.patch.description ?? courseRow.description,
          className: input.patch.className ?? courseRow.className,
          accessType: input.patch.accessType ?? courseRow.accessType,
          requiresExam: input.patch.requiresExam ?? courseRow.requiresExam,
          requiresCertification:
            input.patch.requiresCertification ?? courseRow.requiresCertification,
          meetingLink:
            normalizedMeetingLink !== undefined ? normalizedMeetingLink : courseRow.meetingLink,
          credentialsProvided:
            input.patch.credentialsProvided !== undefined
              ? input.patch.credentialsProvided
              : courseRow.credentialsProvided,
        }
        const diffs = computeCoursePublicDiff(
          courseRow,
          beforeSessions,
          simulatedCourse,
          simulatedSessions,
        )
        if (diffs.length === 0) {
          throw new DaoError(
            400,
            'NO_CHANGES',
            'Der Änderungsantrag enthält keine tatsächlichen Änderungen am Kurs.',
          )
        }
      }

      let lecturerName: string | null = null
      if (targetLecturerId) {
        const lec = tx
          .select({ name: users.name })
          .from(users)
          .where(
            input.requestType === 'block_lecturer'
              ? and(eq(users.id, targetLecturerId), isLecturerUserSql())
              : eq(users.id, targetLecturerId),
          )
          .get()
        if (!lec) throw new DaoError(404, 'LECTURER_NOT_FOUND', 'Lecturer not found')
        lecturerName = lec.name
      }

      const duplicate = readAll(db).some(
        (r) =>
          r.companyId === companyId &&
          r.courseId === (courseRow?.id ?? null) &&
          r.lecturerId === targetLecturerId &&
          r.requestType === input.requestType,
      )
      if (duplicate) {
        throw new DaoError(
          409,
          'CHANGE_REQUEST_EXISTS',
          'Ein identischer Änderungsantrag liegt bereits beim Management zur Prüfung vor.',
        )
      }

      const nowIso = nowUtcIso()
      const dto: ChangeRequestDto = {
        id: randomUUID(),
        companyId,
        companyName: company.name,
        requestedByUserId: actor.id,
        requestedByName: actor.name,
        courseId: courseRow?.id ?? null,
        courseCode: courseRow?.courseCode ?? null,
        courseTitle: courseRow?.title ?? null,
        lecturerId: targetLecturerId,
        lecturerName,
        requestType: input.requestType,
        reason: input.reason.trim(),
        ...(input.patch
          ? {
              patch: {
                ...input.patch,
                ...(normalizedMeetingLink !== undefined
                  ? { meetingLink: normalizedMeetingLink }
                  : {}),
                ...(input.patch.sessions
                  ? { sessions: input.patch.sessions.map((s) => ({ ...s, lecturerId: null })) }
                  : {}),
              },
            }
          : {}),
        createdAt: nowIso,
      }

      const typeLabel = REQUEST_TYPE_LABELS[dto.requestType]
      const targetSummary = dto.courseCode
        ? `Kurs ${dto.courseTitle} (${dto.courseCode})`
        : dto.lecturerName
          ? `Dozent ${dto.lecturerName}`
          : company.name

      enqueueEmailsInTx(
        tx,
        getActiveManagementEmailsInTx(tx),
        `[Luminovia] Neuer Änderungsantrag: ${typeLabel} (${company.name})`,
        `Unternehmen: ${company.name}\nAnfrage: ${typeLabel}\nBezug: ${targetSummary}\nBegründung: ${dto.reason}\n\nBitte prüfen Sie den Antrag im Kursbereich unter „Änderungsanträge“.`,
        undefined,
        nowIso,
        { category: 'course', link: '/courses' },
      )
      enqueueEmailInTx(tx, {
        to: company.contactEmail,
        subject: `[Luminovia] Änderungsantrag eingegangen: ${typeLabel}`,
        text: `Ihr Änderungsantrag (${typeLabel}) für ${targetSummary} wurde an das Luminovia-Management übermittelt.`,
        nowIso,
        category: 'course',
        link: '/courses',
      })
      insertAuditLogInTx(tx, {
        actor,
        action: 'change_request.created',
        entityType: 'change_request',
        entityId: dto.id,
        summary: `Change request (${typeLabel}) for ${targetSummary}`,
        details: {
          requestType: dto.requestType,
          courseId: dto.courseId,
          lecturerId: dto.lecturerId,
          reason: dto.reason,
        },
        nowIso,
      })
      return dto
    },
    { behavior: 'immediate' },
  )

  updateChangeRequestsStore<ChangeRequestDto, void>(db, (items) => ({
    items: [created, ...items],
    result: undefined,
  }))
  return created
}

export function resolveChangeRequest(
  actor: SessionActor,
  requestId: string,
  input: ResolveChangeRequestInput,
  db: AppDatabase = getDb().db,
): {
  resolved: true
  id: string
  decision: 'approve' | 'reject'
  requestType: ChangeRequestDto['requestType']
} {
  requireManagement(actor)
  const items = readAll(db)
  const req = items.find((r) => r.id === requestId)
  if (!req) {
    throw new DaoError(404, 'CHANGE_REQUEST_NOT_FOUND', 'Änderungsantrag wurde nicht gefunden.')
  }

  let cancelledCourseId: string | null = null
  let resetReminderCourseId: string | null = null
  let blockedCleanup: {
    companyId: string
    lecturerId: string
    reopenedCourseIds: string[]
  } | null = null
  db.transaction(
    (tx) => {
      const nowIso = nowUtcIso()
      const company = tx.select().from(companies).where(eq(companies.id, req.companyId)).get()
      const typeLabel = REQUEST_TYPE_LABELS[req.requestType]

      if (input.decision === 'approve') {
        if (req.requestType === 'remove_lecturer' && req.courseId) {
          const course = tx.select().from(courses).where(eq(courses.id, req.courseId)).get()
          if (
            !course ||
            course.companyId !== req.companyId ||
            course.archivedAt ||
            course.status !== 'assigned' ||
            !course.lecturerId ||
            (req.lecturerId && course.lecturerId !== req.lecturerId)
          ) {
            throw new DaoError(
              409,
              'INVALID_COURSE_STATUS',
              'Der Kurs ist nicht mehr im erwarteten zugewiesenen Zustand.',
            )
          }
          const prevLecturerId = course.lecturerId
          const prevLecturer = tx
            .select({ email: users.email })
            .from(users)
            .where(eq(users.id, prevLecturerId))
            .get()
          reopenAssignedCourseInTx(tx, course, company, nowIso, prevLecturerId)
          resetReminderCourseId = course.id
          if (prevLecturer) {
            enqueueEmailInTx(tx, {
              to: prevLecturer.email,
              subject: `[Luminovia] Kurszuweisung aufgehoben: ${course.title} (${course.courseCode})`,
              text: `Ihre Zuweisung für den Kurs "${course.title}" (${course.courseCode}) wurde nach Prüfung durch das Management aufgehoben.\nGrund: ${req.reason}`,
              nowIso,
            })
          }
        } else if (req.requestType === 'block_lecturer' && req.lecturerId) {
          const lec = tx
            .select({ id: users.id, email: users.email })
            .from(users)
            .where(and(eq(users.id, req.lecturerId), isLecturerUserSql()))
            .get()
          if (!lec) {
            throw new DaoError(
              404,
              'LECTURER_NOT_FOUND',
              'Der zu sperrende Dozent existiert nicht mehr.',
            )
          }
          const { reopenedCourses } = insertCompanyBlockAndCleanupInTx(tx, {
            company,
            companyId: req.companyId,
            lecturerId: req.lecturerId,
            reason: req.reason,
            createdByUserId: actor.id,
            nowIso,
          })
          blockedCleanup = {
            companyId: req.companyId,
            lecturerId: req.lecturerId,
            reopenedCourseIds: reopenedCourses.map((c) => c.id),
          }
          for (const course of reopenedCourses) {
            enqueueEmailInTx(tx, {
              to: lec.email,
              subject: `[Luminovia] Kurszuweisung aufgehoben: ${course.title} (${course.courseCode})`,
              text: `Ihre Zuweisung für den Kurs "${course.title}" (${course.courseCode}) wurde im Rahmen einer Sperre durch das Management aufgehoben.`,
              nowIso,
            })
          }
        } else if (req.requestType === 'cancel_course' && req.courseId) {
          const course = tx.select().from(courses).where(eq(courses.id, req.courseId)).get()
          if (
            !course ||
            course.companyId !== req.companyId ||
            course.archivedAt ||
            course.status === 'completed' ||
            course.status === 'cancelled'
          ) {
            throw new DaoError(
              409,
              'INVALID_COURSE_STATUS',
              'Der Kurs kann im aktuellen Status nicht mehr storniert werden.',
            )
          }
          const subIds = tx
            .select({ lecturerId: courseSessions.lecturerId })
            .from(courseSessions)
            .where(eq(courseSessions.courseId, course.id))
            .all()
            .map((s) => s.lecturerId)
            .filter((id): id is string => Boolean(id))
          const affectedLecIds = [
            ...new Set([...(course.lecturerId ? [course.lecturerId] : []), ...subIds]),
          ]
          tx.update(courseSessions)
            .set({ lecturerId: null })
            .where(eq(courseSessions.courseId, course.id))
            .run()
          tx.update(courses)
            .set({
              status: 'cancelled',
              cancellationBilling: 'no_fee',
              lecturerId: null,
              lecturerFeeCents: 0,
              payoutSplitsJson: '[]',
              applicantsJson: rejectPendingApplicantsJson(course.applicantsJson, null),
              clientBillingStatus: 'unbilled',
              clientInvoicedAt: null,
              clientPaidAt: null,
              termsConfirmedAt: null,
              reminderSentAt: null,
              startNotificationSentAt: null,
              updatedAt: nowIso,
            })
            .where(eq(courses.id, course.id))
            .run()
          cancelledCourseId = course.id
          if (affectedLecIds.length > 0) {
            const lecs = tx
              .select({ email: users.email, isActive: users.isActive })
              .from(users)
              .where(inArray(users.id, affectedLecIds))
              .all()
            enqueueEmailsInTx(
              tx,
              lecs.filter((l) => l.isActive).map((l) => l.email),
              `[Luminovia] Kurs storniert: ${course.title} (${course.courseCode})`,
              `Der Kurs "${course.title}" (${course.courseCode}) wurde nach Prüfung durch das Management storniert.\nGrund: ${req.reason}`,
              undefined,
              nowIso,
              { category: 'course', link: '/courses' },
            )
          }
        } else if (req.requestType === 'update_course' && req.courseId && req.patch) {
          const course = tx.select().from(courses).where(eq(courses.id, req.courseId)).get()
          if (
            !course ||
            course.companyId !== req.companyId ||
            course.archivedAt ||
            course.status === 'completed' ||
            course.status === 'cancelled'
          ) {
            throw new DaoError(
              409,
              'INVALID_COURSE_STATUS',
              'Der Kurs kann im aktuellen Status nicht mehr aktualisiert werden.',
            )
          }
          const p = req.patch
          const beforeSessions = tx
            .select()
            .from(courseSessions)
            .where(eq(courseSessions.courseId, course.id))
            .orderBy(asc(courseSessions.sortOrder), asc(courseSessions.startDate))
            .all()
          const previousSubIds = beforeSessions
            .map((s) => s.lecturerId)
            .filter((id): id is string => Boolean(id && id !== course.lecturerId))
          let nextFirst = course.firstStartDate
          let nextLast = course.lastEndDate
          let nextDays = course.totalDays
          let nextFee = course.lecturerFeeCents
          const sessionsChanged = Boolean(p.sessions && p.sessions.length > 0)
          if (p.sessions && p.sessions.length > 0) {
            const sched = computeCourseSchedule(p.sessions)
            if (course.lecturerId && course.status === 'assigned') {
              const conflict = hasLecturerOverlapInTx(
                tx,
                course.lecturerId,
                sched.sortedSessions,
                course.id,
              )
              if (conflict.overlap) {
                throw new DaoError(
                  409,
                  conflict.reason === 'blackout' ? 'BLACKOUT_CONFLICT' : 'CALENDAR_OVERLAP',
                  'Proposed session dates overlap with the assigned lecturer schedule',
                )
              }
            }
            nextFirst = sched.firstStartDate
            nextLast = sched.lastEndDate
            nextDays = sched.totalDays
            if (course.lecturerId) {
              nextFee = resolveCourseLecturerFeeInTx(tx, {
                companyPriceCents: course.companyPriceCents,
                totalDays: nextDays,
                lecturerPayoutMode: course.lecturerPayoutMode,
                lecturerPayoutValue: course.lecturerPayoutValue,
                seniorLecturerPayoutValue: course.seniorLecturerPayoutValue,
                companyId: course.companyId,
                company,
                lecturerId: course.lecturerId,
              })
            }
            tx.delete(courseSessions).where(eq(courseSessions.courseId, course.id)).run()
            tx.insert(courseSessions)
              .values(
                sched.sortedSessions.map((s) => ({
                  id: randomUUID(),
                  courseId: course.id,
                  ...s,
                })),
              )
              .run()
            if (previousSubIds.length > 0) {
              const subs = tx
                .select({ email: users.email, isActive: users.isActive })
                .from(users)
                .where(inArray(users.id, [...new Set(previousSubIds)]))
                .all()
              enqueueEmailsInTx(
                tx,
                subs.filter((s) => s.isActive).map((s) => s.email),
                `[Luminovia] Kurstermine geändert (Vertretung entfernt): ${course.title} (${course.courseCode})`,
                `Aufgrund einer genehmigten Terminänderung im Kurs "${course.title}" (${course.courseCode}) wurden die bisherigen Einzeltermin-Vertretungen zurückgesetzt.`,
                undefined,
                nowIso,
                { category: 'course', link: '/courses' },
              )
            }
          }
          const firstStartDateChanged = nextFirst !== course.firstStartDate
          if (firstStartDateChanged) resetReminderCourseId = course.id
          const updatedCourse = tx
            .update(courses)
            .set({
              title: p.title !== undefined ? p.title : course.title,
              description: p.description !== undefined ? p.description : course.description,
              className: p.className !== undefined ? p.className : course.className,
              accessType: p.accessType ?? course.accessType,
              requiresExam: p.requiresExam ?? course.requiresExam,
              requiresCertification: p.requiresCertification ?? course.requiresCertification,
              meetingLink:
                p.meetingLink !== undefined ? p.meetingLink?.trim() || null : course.meetingLink,
              credentialsProvided:
                p.credentialsProvided !== undefined
                  ? p.credentialsProvided
                  : course.credentialsProvided,
              firstStartDate: nextFirst,
              lastEndDate: nextLast,
              totalDays: nextDays,
              freeCancellationUntil: firstStartDateChanged
                ? resolveFreeCancellationUntil(nextFirst, null)
                : course.freeCancellationUntil,
              ...(sessionsChanged ? { lecturerFeeCents: nextFee, payoutSplitsJson: '[]' } : {}),
              reminderSentAt: firstStartDateChanged ? null : course.reminderSentAt,
              startNotificationSentAt: firstStartDateChanged
                ? null
                : course.startNotificationSentAt,
              updatedAt: nowIso,
            })
            .where(eq(courses.id, course.id))
            .returning()
            .get()
          const afterSessions =
            p.sessions && p.sessions.length > 0
              ? computeCourseSchedule(p.sessions).sortedSessions
              : beforeSessions
          if (updatedCourse) {
            const diffs = computeCoursePublicDiff(
              course,
              beforeSessions,
              updatedCourse,
              afterSessions,
            )
            notifyCourseChangeInTx(
              tx,
              updatedCourse,
              company?.contactEmail,
              actor.name,
              nowIso,
              diffs,
            )
          }
        }
      }

      const decisionLabel = input.decision === 'approve' ? 'angenommen' : 'abgelehnt'
      if (company) {
        enqueueEmailInTx(tx, {
          to: company.contactEmail,
          subject: `[Luminovia] Änderungsantrag ${decisionLabel}: ${typeLabel}`,
          text: `Ihr Änderungsantrag (${typeLabel}) wurde vom Management ${decisionLabel}.${input.resolutionNote ? `\nHinweis: ${input.resolutionNote}` : ''}`,
          nowIso,
          category: 'course',
          link: '/courses',
        })
      }
      insertAuditLogInTx(tx, {
        actor,
        action: `change_request.${input.decision === 'approve' ? 'approved' : 'rejected'}`,
        entityType: 'change_request',
        entityId: req.id,
        summary: `${input.decision === 'approve' ? 'Approved' : 'Rejected'} change request (${typeLabel}) for ${req.companyName}`,
        details: {
          companyId: req.companyId,
          courseId: req.courseId,
          lecturerId: req.lecturerId,
          requestType: req.requestType,
          resolutionNote: input.resolutionNote,
        },
        nowIso,
      })
    },
    { behavior: 'immediate' },
  )

  updateChangeRequestsStore<ChangeRequestDto, void>(db, (current) => ({
    items: current.filter(
      (r) =>
        r.id !== requestId &&
        (!cancelledCourseId ||
          r.requestType === 'block_lecturer' ||
          r.courseId !== cancelledCourseId),
    ),
    result: undefined,
  }))
  if (blockedCleanup) {
    const bc: { companyId: string; lecturerId: string; reopenedCourseIds: string[] } =
      blockedCleanup
    purgeChangeRequestsForCompanyBlock(bc.companyId, bc.lecturerId, bc.reopenedCourseIds, db)
    if (bc.reopenedCourseIds.length > 0) {
      purgeAccessRemindersForCourses(bc.reopenedCourseIds, db)
    }
  }
  if (cancelledCourseId) purgeAccessRemindersForCourses([cancelledCourseId], db)
  else if (resetReminderCourseId) purgeAccessRemindersForCourses([resetReminderCourseId], db)
  return { resolved: true, id: requestId, decision: input.decision, requestType: req.requestType }
}

export function deleteChangeRequest(
  actor: SessionActor,
  requestId: string,
  db: AppDatabase = getDb().db,
): { deleted: true; id: string } {
  const items = readAll(db)
  const req = items.find((r) => r.id === requestId)
  if (!req) {
    throw new DaoError(404, 'CHANGE_REQUEST_NOT_FOUND', 'Änderungsantrag wurde nicht gefunden.')
  }
  if (
    !isManagementRole(actor.role) &&
    !(actor.role === 'company' && actor.companyId === req.companyId)
  ) {
    throw new DaoError(403, 'FORBIDDEN', 'Keine Berechtigung zum Entfernen dieses Antrags.')
  }
  db.transaction(
    (tx) => {
      insertAuditLogInTx(tx, {
        actor,
        action: 'change_request.withdrawn',
        entityType: 'change_request',
        entityId: req.id,
        summary: `Withdrew change request (${REQUEST_TYPE_LABELS[req.requestType]})`,
        details: { companyId: req.companyId, requestType: req.requestType },
      })
    },
    { behavior: 'immediate' },
  )
  updateChangeRequestsStore<ChangeRequestDto, void>(db, (current) => ({
    items: current.filter((r) => r.id !== requestId),
    result: undefined,
  }))
  return { deleted: true, id: requestId }
}
