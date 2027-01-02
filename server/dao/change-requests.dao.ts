import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, companyLecturerBlocks, courses, courseSessions, users } from '../db/schema'
import { readChangeRequestsFile, writeChangeRequestsFile } from '../utils/audit-file'
import { isLecturerRole, isManagementRole } from '../../shared/schemas/common'
import type {
  ChangeRequestDto,
  CreateChangeRequestInput,
  ResolveChangeRequestInput,
} from '../../shared/schemas/courses'
import { formatBerlinDate, nowUtcIso } from '../../shared/utils/dates'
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
import { cleanupBlockedLecturerForCompanyInTx } from './cascade-cleanup.dao'
import {
  computeCoursePublicDiff,
  computeCourseSchedule,
  hasLecturerOverlapInTx,
  notifyCourseChangeInTx,
  reopenAssignedCourseInTx,
  resolveCourseLecturerFeeInTx,
} from './course-rules.dao'

const readAll = (db: AppDatabase) => readChangeRequestsFile<ChangeRequestDto>(db)
const writeAll = (db: AppDatabase, items: ChangeRequestDto[]) =>
  writeChangeRequestsFile<ChangeRequestDto>(db, items)

export function purgeChangeRequestsForScope(
  scope: {
    companyId?: string
    courseId?: string
    courseIds?: readonly string[]
    userId?: string
  },
  db: AppDatabase = getDb().db,
): number {
  const courseIdSet = scope.courseIds?.length ? new Set(scope.courseIds) : null
  if (!scope.companyId && !scope.courseId && !courseIdSet && !scope.userId) return 0
  const items = readAll(db)
  if (items.length === 0) return 0
  const remaining = items.filter((r) => {
    if (scope.companyId && r.companyId === scope.companyId) return false
    if (scope.courseId && r.courseId === scope.courseId) return false
    if (courseIdSet && r.courseId && courseIdSet.has(r.courseId)) return false
    if (scope.userId && (r.requestedByUserId === scope.userId || r.lecturerId === scope.userId)) {
      return false
    }
    return true
  })
  const removed = items.length - remaining.length
  if (removed > 0) writeAll(db, remaining)
  return removed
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

  let snapshot: ChangeRequestDto[] = []
  const created = db.transaction(
    (tx) => {
      const company = tx.select().from(companies).where(eq(companies.id, companyId)).get()
      if (!company) throw new DaoError(404, 'COMPANY_NOT_FOUND', 'Company not found')

      let courseRow:
        | {
            id: string
            courseCode: string
            title: string
            companyId: string
            lecturerId: string | null
            status: string
            archivedAt: string | null
          }
        | undefined
      if (input.courseId) {
        courseRow = tx
          .select({
            id: courses.id,
            courseCode: courses.courseCode,
            title: courses.title,
            companyId: courses.companyId,
            lecturerId: courses.lecturerId,
            status: courses.status,
            archivedAt: courses.archivedAt,
          })
          .from(courses)
          .where(eq(courses.id, input.courseId))
          .get()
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
        if (courseRow.status === 'completed' || courseRow.status === 'cancelled') {
          throw new DaoError(
            409,
            'INVALID_STATUS',
            'Für abgeschlossene oder stornierte Kurse können keine Änderungsanträge gestellt werden.',
          )
        }
      }

      const targetLecturerId = input.lecturerId ?? courseRow?.lecturerId ?? null
      let lecturerName: string | null = null
      if (targetLecturerId) {
        const lec = tx
          .select({ name: users.name })
          .from(users)
          .where(and(eq(users.id, targetLecturerId), isLecturerUserSql()))
          .get()
        if (!lec) throw new DaoError(404, 'LECTURER_NOT_FOUND', 'Lecturer not found')
        lecturerName = lec.name
      }

      snapshot = readAll(db)
      const duplicate = snapshot.some(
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

  writeAll(db, [created, ...snapshot])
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

  db.transaction(
    (tx) => {
      const nowIso = nowUtcIso()
      const company = tx.select().from(companies).where(eq(companies.id, req.companyId)).get()
      const typeLabel = REQUEST_TYPE_LABELS[req.requestType]

      if (input.decision === 'approve') {
        if (req.requestType === 'remove_lecturer' && req.courseId) {
          const course = tx.select().from(courses).where(eq(courses.id, req.courseId)).get()
          if (
            course &&
            !course.archivedAt &&
            course.status === 'assigned' &&
            course.lecturerId &&
            (!req.lecturerId || course.lecturerId === req.lecturerId)
          ) {
            const prevLecturerId = course.lecturerId
            const prevLecturer = tx
              .select({ email: users.email })
              .from(users)
              .where(eq(users.id, prevLecturerId))
              .get()
            reopenAssignedCourseInTx(tx, course, company, nowIso, prevLecturerId)
            if (prevLecturer) {
              enqueueEmailInTx(tx, {
                to: prevLecturer.email,
                subject: `[Luminovia] Kurszuweisung aufgehoben: ${course.title} (${course.courseCode})`,
                text: `Ihre Zuweisung für den Kurs "${course.title}" (${course.courseCode}) wurde nach Prüfung durch das Management aufgehoben.\nGrund: ${req.reason}`,
                nowIso,
              })
            }
          }
        } else if (req.requestType === 'block_lecturer' && req.lecturerId) {
          tx.insert(companyLecturerBlocks)
            .values({
              id: randomUUID(),
              companyId: req.companyId,
              lecturerId: req.lecturerId,
              reason: req.reason,
              createdByUserId: actor.id,
              createdAt: nowIso,
            })
            .onConflictDoNothing()
            .run()
          const todayBerlin = formatBerlinDate()
          const { reopenedCourses } = cleanupBlockedLecturerForCompanyInTx(
            tx,
            company,
            req.companyId,
            req.lecturerId,
            todayBerlin,
            nowIso,
          )
          const lec = tx
            .select({ email: users.email })
            .from(users)
            .where(eq(users.id, req.lecturerId))
            .get()
          for (const course of reopenedCourses) {
            if (lec) {
              enqueueEmailInTx(tx, {
                to: lec.email,
                subject: `[Luminovia] Kurszuweisung aufgehoben: ${course.title} (${course.courseCode})`,
                text: `Ihre Zuweisung für den Kurs "${course.title}" (${course.courseCode}) wurde im Rahmen einer Sperre durch das Management aufgehoben.`,
                nowIso,
              })
            }
          }
        } else if (req.requestType === 'cancel_course' && req.courseId) {
          const course = tx.select().from(courses).where(eq(courses.id, req.courseId)).get()
          if (course && course.status !== 'completed' && course.status !== 'cancelled') {
            const prevLecturer = course.lecturerId
              ? tx
                  .select({ email: users.email })
                  .from(users)
                  .where(eq(users.id, course.lecturerId))
                  .get()
              : undefined
            tx.update(courseSessions)
              .set({ lecturerId: null })
              .where(eq(courseSessions.courseId, course.id))
              .run()
            tx.update(courses)
              .set({
                status: 'cancelled',
                lecturerId: null,
                lecturerFeeCents: 0,
                payoutSplitsJson: '[]',
                termsConfirmedAt: null,
                reminderSentAt: null,
                startNotificationSentAt: null,
                updatedAt: nowIso,
              })
              .where(eq(courses.id, course.id))
              .run()
            if (prevLecturer) {
              enqueueEmailInTx(tx, {
                to: prevLecturer.email,
                subject: `[Luminovia] Kurs storniert: ${course.title} (${course.courseCode})`,
                text: `Der Kurs "${course.title}" (${course.courseCode}) wurde nach Prüfung durch das Management storniert.\nGrund: ${req.reason}`,
                nowIso,
              })
            }
          }
        } else if (req.requestType === 'update_course' && req.courseId && req.patch) {
          const course = tx.select().from(courses).where(eq(courses.id, req.courseId)).get()
          if (course) {
            const p = req.patch
            const beforeSessions = tx
              .select()
              .from(courseSessions)
              .where(eq(courseSessions.courseId, course.id))
              .all()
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
            }
            const updatedCourse = tx
              .update(courses)
              .set({
                title: p.title !== undefined ? p.title : course.title,
                description: p.description !== undefined ? p.description : course.description,
                className: p.className !== undefined ? p.className : course.className,
                accessType: p.accessType ?? course.accessType,
                requiresExam: p.requiresExam ?? course.requiresExam,
                requiresCertification: p.requiresCertification ?? course.requiresCertification,
                meetingLink: p.meetingLink !== undefined ? p.meetingLink : course.meetingLink,
                credentialsProvided:
                  p.credentialsProvided !== undefined
                    ? p.credentialsProvided
                    : course.credentialsProvided,
                firstStartDate: nextFirst,
                lastEndDate: nextLast,
                totalDays: nextDays,
                ...(sessionsChanged ? { lecturerFeeCents: nextFee, payoutSplitsJson: '[]' } : {}),
                reminderSentAt: p.sessions ? null : course.reminderSentAt,
                startNotificationSentAt: p.sessions ? null : course.startNotificationSentAt,
                updatedAt: nowIso,
              })
              .where(eq(courses.id, course.id))
              .returning()
              .get()
            const afterSessions = p.sessions
              ? tx.select().from(courseSessions).where(eq(courseSessions.courseId, course.id)).all()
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

  // Remove resolved request from JSON store so transient entries never accumulate.
  writeAll(
    db,
    items.filter((r) => r.id !== requestId),
  )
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
  writeAll(
    db,
    items.filter((r) => r.id !== requestId),
  )
  return { deleted: true, id: requestId }
}
