import { and, asc, eq, inArray } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, courses, courseSessions, users } from '../db/schema'
import type { CourseSessionRow } from '../db/schema'
import { isLecturerRole } from '../../shared/schemas/common'
import type { CourseStatus } from '../../shared/schemas/common'
import { nowUtcIso } from '../../shared/utils/dates'
import {
  DaoError,
  enqueueEmailInTx,
  enqueueEmailsInTx,
  getActiveManagementEmailsInTx,
  insertAuditLogInTx,
} from './audit.dao'
import type { SessionActor } from './audit.dao'
import { rejectPendingApplicantsJson } from './cascade-cleanup.dao'
import { listCourses } from './course-queries.dao'
import {
  notifyAvailableLecturersInTx,
  reconcileCourseSubstitutesAndSplitsInTx,
  resolveCourseLecturerFeeInTx,
  validateAssignedLecturerInTx,
} from './course-rules.dao'
import type { CourseDto } from './course-rules.dao'

export function publishDraftCoursesBulk(
  actor: SessionActor,
  ids: readonly string[],
  db: AppDatabase = getDb().db,
): { published: number; courses: CourseDto[] } {
  if (isLecturerRole(actor.role)) {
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

      const drafts = rows.filter((c) => c.status === 'draft' && !c.archivedAt)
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
      const assignedLecturerIds = [
        ...new Set(drafts.map((c) => c.lecturerId).filter((id): id is string => Boolean(id))),
      ]
      const lecturerMap = new Map(
        assignedLecturerIds.length > 0
          ? tx
              .select({ id: users.id, email: users.email, name: users.name })
              .from(users)
              .where(inArray(users.id, assignedLecturerIds))
              .all()
              .map((u) => [u.id, u])
          : [],
      )
      const unassignedDraftIds = drafts.filter((c) => !c.lecturerId).map((c) => c.id)
      if (unassignedDraftIds.length > 0) {
        tx.update(courseSessions)
          .set({ lecturerId: null })
          .where(inArray(courseSessions.courseId, unassignedDraftIds))
          .run()
      }
      const managementEmails = getActiveManagementEmailsInTx(tx)
      const nowIso = nowUtcIso()
      const publishedIds: string[] = []

      for (const course of drafts) {
        const company = companyMap.get(course.companyId)
        if (!company) throw new DaoError(404, 'COMPANY_NOT_FOUND', 'Company not found')
        const sessions = sessionsByCourse.get(course.id) ?? []
        const isAssigned = Boolean(course.lecturerId)
        let nextFee = 0
        let nextSplitsJson = '[]'

        if (isAssigned && course.lecturerId) {
          const primarySessions = sessions.filter(
            (s) => !s.lecturerId || s.lecturerId === course.lecturerId,
          )
          validateAssignedLecturerInTx(tx, {
            companyId: course.companyId,
            lecturerId: course.lecturerId,
            checkBlock: true,
            checkOverlap: true,
            sessions: primarySessions,
            excludeCourseId: course.id,
            notFoundMessage: 'Lecturer not found or inactive',
            blockMessage: 'This lecturer is blocked by this company',
          })
          nextFee = resolveCourseLecturerFeeInTx(tx, {
            companyPriceCents: course.companyPriceCents,
            totalDays: course.totalDays,
            lecturerPayoutMode: course.lecturerPayoutMode,
            lecturerPayoutValue: course.lecturerPayoutValue,
            seniorLecturerPayoutValue: course.seniorLecturerPayoutValue,
            companyId: course.companyId,
            company,
            lecturerId: course.lecturerId,
          })
          nextSplitsJson = reconcileCourseSubstitutesAndSplitsInTx(tx, {
            courseId: course.id,
            companyId: course.companyId,
            primaryLecturerId: course.lecturerId,
            status: 'assigned',
            nextFeeCents: nextFee,
            previousFeeCents: course.lecturerFeeCents,
            lecturerChanged: false,
            sessionsReplaced: true,
            previousSplitsJson: course.payoutSplitsJson,
            sessions,
          })
        }

        const nextStatus: CourseStatus = isAssigned ? 'assigned' : 'published'
        const updated = tx
          .update(courses)
          .set({
            status: nextStatus,
            lecturerFeeCents: nextFee,
            payoutSplitsJson: nextSplitsJson,
            ...(isAssigned && course.lecturerId
              ? {
                  applicantsJson: rejectPendingApplicantsJson(
                    course.applicantsJson,
                    course.lecturerId,
                  ),
                }
              : { applicantsJson: '[]' }),
            termsConfirmedAt: isAssigned ? nowIso : null,
            updatedAt: nowIso,
          })
          .where(eq(courses.id, course.id))
          .returning()
          .get()
        if (!updated) throw new DaoError(500, 'COURSE_UPDATE_FAILED', 'Failed to publish course')
        if (isAssigned && course.lecturerId) {
          tx.update(courseSessions)
            .set({ lecturerId: null })
            .where(
              and(
                eq(courseSessions.courseId, course.id),
                eq(courseSessions.lecturerId, course.lecturerId),
              ),
            )
            .run()
        }

        if (isAssigned && course.lecturerId) {
          const lec = lecturerMap.get(course.lecturerId)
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
        publishedIds.push(updated.id)
      }

      const loaded = listCourses(
        actor,
        { ids: publishedIds, includeArchived: true },
        tx as AppDatabase,
      )
      const byId = new Map(loaded.map((c) => [c.id, c]))
      const publishedDtos = publishedIds
        .map((id) => byId.get(id))
        .filter((c): c is CourseDto => Boolean(c))

      return { published: publishedDtos.length, courses: publishedDtos }
    },
    { behavior: 'immediate' },
  )
}
