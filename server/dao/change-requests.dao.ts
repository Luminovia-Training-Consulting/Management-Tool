import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { and, eq, gte } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, companyLecturerBlocks, courseSessions, courses, users } from '../db/schema'
import { getRegisteredDbPath } from '../utils/audit-file'
import { isManagementRole } from '../../shared/schemas/common'
import type {
  ChangeRequestDto,
  CreateChangeRequestInput,
  ResolveChangeRequestInput,
} from '../../shared/schemas/change-requests'
import { formatBerlinDate, nowUtcIso } from '../../shared/utils/dates'
import {
  DaoError,
  enqueueEmailInTx,
  enqueueEmailsInTx,
  getActiveManagementEmailsInTx,
  insertAuditLogInTx,
  requireManagement,
} from './audit.dao'
import type { SessionActor } from './audit.dao'
import { notifyAvailableLecturersInTx } from './course-workflow.dao'

const memoryStores = new WeakMap<object, ChangeRequestDto[]>()

function resolveStoreFilePath(db: AppDatabase): string | null {
  if (process.env.CHANGE_REQUESTS_PATH) return resolve(process.env.CHANGE_REQUESTS_PATH)
  const dbPath = getRegisteredDbPath(db)
  if (dbPath === ':memory:') return null
  return resolve(join(dirname(dbPath), 'logs', 'change-requests.json'))
}

function readAll(db: AppDatabase): ChangeRequestDto[] {
  const filePath = resolveStoreFilePath(db)
  if (filePath === null) return [...(memoryStores.get(db) ?? [])]
  if (!existsSync(filePath)) return []
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
    return Array.isArray(parsed) ? (parsed as ChangeRequestDto[]) : []
  } catch {
    return []
  }
}

function writeAll(db: AppDatabase, items: ChangeRequestDto[]): void {
  const filePath = resolveStoreFilePath(db)
  if (filePath === null) {
    if (items.length === 0) memoryStores.delete(db)
    else memoryStores.set(db, [...items])
    return
  }
  if (items.length === 0) {
    rmSync(filePath, { force: true })
    return
  }
  mkdirSync(dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmpPath, JSON.stringify(items, null, 2), 'utf8')
  renameSync(tmpPath, filePath)
}

export function clearChangeRequests(db: AppDatabase = getDb().db): void {
  writeAll(db, [])
}

export function purgeChangeRequestsForScope(
  scope: { companyId?: string; courseId?: string },
  db: AppDatabase = getDb().db,
): number {
  if (!scope.companyId && !scope.courseId) return 0
  const items = readAll(db)
  if (items.length === 0) return 0
  const remaining = items.filter((r) => {
    if (scope.companyId && r.companyId === scope.companyId) return false
    if (scope.courseId && r.courseId === scope.courseId) return false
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
  if (actor.role === 'lecturer') return []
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
  const existing = readAll(db)
  const duplicate = existing.some(
    (r) =>
      r.companyId === companyId &&
      r.courseId === (input.courseId ?? null) &&
      r.lecturerId === (input.lecturerId ?? null) &&
      r.requestType === input.requestType,
  )
  if (duplicate) {
    throw new DaoError(
      409,
      'CHANGE_REQUEST_EXISTS',
      'Ein identischer Änderungsantrag liegt bereits beim Management zur Prüfung vor.',
    )
  }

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
          })
          .from(courses)
          .where(eq(courses.id, input.courseId))
          .get()
        if (!courseRow) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
        if (courseRow.companyId !== companyId) {
          throw new DaoError(403, 'FORBIDDEN', 'You can only request changes for your own courses')
        }
      }

      const targetLecturerId = input.lecturerId ?? courseRow?.lecturerId ?? null
      let lecturerName: string | null = null
      if (targetLecturerId) {
        const lec = tx
          .select({ name: users.name })
          .from(users)
          .where(eq(users.id, targetLecturerId))
          .get()
        if (!lec) throw new DaoError(404, 'LECTURER_NOT_FOUND', 'Lecturer not found')
        lecturerName = lec.name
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
        ...(input.patch ? { patch: input.patch } : {}),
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

  writeAll(db, [created, ...existing])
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
          if (course && course.lecturerId) {
            const prevLecturerId = course.lecturerId
            const prevLecturer = tx
              .select({ email: users.email })
              .from(users)
              .where(eq(users.id, prevLecturerId))
              .get()
            tx.update(courses)
              .set({
                lecturerId: null,
                status: 'published',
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
                subject: `[Luminovia] Kurszuweisung aufgehoben: ${course.title} (${course.courseCode})`,
                text: `Ihre Zuweisung für den Kurs "${course.title}" (${course.courseCode}) wurde nach Prüfung durch das Management aufgehoben.\nGrund: ${req.reason}`,
                nowIso,
              })
            }
            if (company) {
              const sessionRows = tx
                .select({
                  startDate: courseSessions.startDate,
                  endDate: courseSessions.endDate,
                  startTime: courseSessions.startTime,
                  endTime: courseSessions.endTime,
                })
                .from(courseSessions)
                .where(eq(courseSessions.courseId, course.id))
                .all()
              notifyAvailableLecturersInTx(
                tx,
                { ...course, status: 'published', lecturerId: null },
                company,
                sessionRows,
                nowIso,
                prevLecturerId,
              )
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
          const affected = tx
            .select()
            .from(courses)
            .where(
              and(
                eq(courses.companyId, req.companyId),
                eq(courses.lecturerId, req.lecturerId),
                eq(courses.status, 'assigned'),
                gte(courses.lastEndDate, todayBerlin),
              ),
            )
            .all()
          const lec = tx
            .select({ email: users.email })
            .from(users)
            .where(eq(users.id, req.lecturerId))
            .get()
          for (const course of affected) {
            tx.update(courses)
              .set({
                lecturerId: null,
                status: 'published',
                termsConfirmedAt: null,
                reminderSentAt: null,
                startNotificationSentAt: null,
                updatedAt: nowIso,
              })
              .where(eq(courses.id, course.id))
              .run()
            if (lec) {
              enqueueEmailInTx(tx, {
                to: lec.email,
                subject: `[Luminovia] Kurszuweisung aufgehoben: ${course.title} (${course.courseCode})`,
                text: `Ihre Zuweisung für den Kurs "${course.title}" (${course.courseCode}) wurde im Rahmen einer Sperre durch das Management aufgehoben.`,
                nowIso,
              })
            }
            if (company) {
              const sessionRows = tx
                .select({
                  startDate: courseSessions.startDate,
                  endDate: courseSessions.endDate,
                  startTime: courseSessions.startTime,
                  endTime: courseSessions.endTime,
                })
                .from(courseSessions)
                .where(eq(courseSessions.courseId, course.id))
                .all()
              notifyAvailableLecturersInTx(
                tx,
                { ...course, status: 'published', lecturerId: null },
                company,
                sessionRows,
                nowIso,
                req.lecturerId,
              )
            }
          }
        } else if (req.requestType === 'cancel_course' && req.courseId) {
          const course = tx.select().from(courses).where(eq(courses.id, req.courseId)).get()
          if (course) {
            const prevLecturer = course.lecturerId
              ? tx
                  .select({ email: users.email })
                  .from(users)
                  .where(eq(users.id, course.lecturerId))
                  .get()
              : undefined
            tx.update(courses)
              .set({
                status: 'cancelled',
                lecturerId: null,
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
            tx.update(courses)
              .set({
                title: p.title !== undefined ? p.title : course.title,
                description: p.description !== undefined ? p.description : course.description,
                className: p.className !== undefined ? p.className : course.className,
                meetingLink: p.meetingLink !== undefined ? p.meetingLink : course.meetingLink,
                credentialsProvided:
                  p.credentialsProvided !== undefined
                    ? p.credentialsProvided
                    : course.credentialsProvided,
                updatedAt: nowIso,
              })
              .where(eq(courses.id, course.id))
              .run()
            if (course.lecturerId) {
              const lec = tx
                .select({ email: users.email })
                .from(users)
                .where(eq(users.id, course.lecturerId))
                .get()
              if (lec) {
                enqueueEmailInTx(tx, {
                  to: lec.email,
                  subject: `[Luminovia] Kurs aktualisiert: ${p.title ?? course.title} (${course.courseCode})`,
                  text: `Die Details zum Kurs "${p.title ?? course.title}" (${course.courseCode}) wurden nach Genehmigung durch das Management aktualisiert.`,
                  nowIso,
                })
              }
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
