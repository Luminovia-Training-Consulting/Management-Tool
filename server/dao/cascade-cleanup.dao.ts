import { and, eq, gte, inArray, isNull, like, ne, or } from 'drizzle-orm'
import {
  companies,
  courses,
  courseSessions,
  courseTemplates,
  supportTickets,
  users,
} from '../db/schema'
import type { CompanyRow } from '../db/schema'
import { COMPANY_DELETE_MIN_DAYS_BEFORE, daysBetweenBerlinDates } from '../../shared/utils/dates'
import { prorateSplitsBySessionDays } from '../../shared/utils/money'
import { DaoError, enqueueEmailInTx, safeJsonParse } from './audit.dao'
import type { DbOrTx } from './audit.dao'
import { reopenAssignedCourseInTx } from './course-notifications.dao'
import { resolveCourseLecturerFeeInTx } from './course-rules.dao'

interface LecturerRefEntry {
  lecturerId?: string
}

interface SplitEntry {
  lecturerId?: string
  amountCents?: number
  days?: number
}

interface ApplicantEntry {
  lecturerId?: string
  appliedAt?: string
  note?: string
  status?: 'pending' | 'rejected'
}

export function rejectPendingApplicantsJson(
  rawApplicantsJson: string,
  winnerLecturerId: string | null,
): string {
  const parsed = safeJsonParse<ApplicantEntry[]>(rawApplicantsJson, [])
  if (!Array.isArray(parsed) || parsed.length === 0) return '[]'
  const next = parsed
    .filter((a) => a?.lecturerId && a.lecturerId !== winnerLecturerId)
    .map((a) => ({
      ...a,
      status: a.status === 'pending' ? ('rejected' as const) : (a.status ?? ('rejected' as const)),
    }))
  return JSON.stringify(next)
}

export function rejectLecturerPendingApplicationsInTx(
  tx: DbOrTx,
  lecturerId: string,
  nowIso: string,
  companyId?: string,
): number {
  const pattern = `%${lecturerId}%`
  const conds = [eq(courses.status, 'published'), like(courses.applicantsJson, pattern)]
  if (companyId) conds.push(eq(courses.companyId, companyId))
  const candidates = tx
    .select({ id: courses.id, applicantsJson: courses.applicantsJson })
    .from(courses)
    .where(and(...conds))
    .all()
  let updated = 0
  for (const row of candidates) {
    const parsed = safeJsonParse<ApplicantEntry[]>(row.applicantsJson, [])
    if (!Array.isArray(parsed)) continue
    let changed = false
    const next = parsed.map((entry) => {
      if (entry?.lecturerId === lecturerId && entry.status === 'pending') {
        changed = true
        return { ...entry, status: 'rejected' as const }
      }
      return entry
    })
    if (!changed) continue
    tx.update(courses)
      .set({ applicantsJson: JSON.stringify(next), updatedAt: nowIso })
      .where(eq(courses.id, row.id))
      .run()
    updated += 1
  }
  return updated
}

export function unassignOpenSupportTicketsForUserInTx(
  tx: DbOrTx,
  userId: string,
  nowIso: string,
): void {
  tx.update(supportTickets)
    .set({ assignedToUserId: null, updatedAt: nowIso })
    .where(
      and(
        eq(supportTickets.assignedToUserId, userId),
        or(eq(supportTickets.status, 'open'), eq(supportTickets.status, 'in_progress')),
      ),
    )
    .run()
}

export function assertNoShortNoticeCompanyRemovalInTx(
  tx: DbOrTx,
  companyId: string,
  lecturerId: string,
  todayBerlin: string,
  options?: { excludeCourseId?: string; errorCode?: string; message?: string },
): void {
  const companyAssigned = tx
    .select({
      id: courses.id,
      lecturerId: courses.lecturerId,
      firstStartDate: courses.firstStartDate,
      lastEndDate: courses.lastEndDate,
    })
    .from(courses)
    .where(
      and(
        eq(courses.companyId, companyId),
        eq(courses.status, 'assigned'),
        isNull(courses.archivedAt),
        gte(courses.lastEndDate, todayBerlin),
      ),
    )
    .all()
    .filter((c) => c.id !== options?.excludeCourseId)
  if (companyAssigned.length === 0) return

  const ids = companyAssigned.map((c) => c.id)
  const subCourseIds = new Set(
    tx
      .select({ courseId: courseSessions.courseId })
      .from(courseSessions)
      .where(and(inArray(courseSessions.courseId, ids), eq(courseSessions.lecturerId, lecturerId)))
      .all()
      .map((s) => s.courseId),
  )

  const hasSoonCourse = companyAssigned.some(
    (c) =>
      (c.lecturerId === lecturerId || subCourseIds.has(c.id)) &&
      daysBetweenBerlinDates(todayBerlin, c.firstStartDate) < COMPANY_DELETE_MIN_DAYS_BEFORE,
  )
  if (hasSoonCourse) {
    throw new DaoError(
      409,
      options?.errorCode ?? 'BLOCK_DEADLINE_PASSED',
      options?.message ??
        'Dieser Dozent unterrichtet einen Kurs Ihres Unternehmens mit Start in weniger als 7 Tagen. Bitte stellen Sie einen Änderungsantrag an das Management.',
    )
  }
}

export function cleanupBlockedLecturerForCompanyInTx(
  tx: DbOrTx,
  company: CompanyRow | undefined,
  companyId: string,
  lecturerId: string,
  todayBerlin: string,
  nowIso: string,
  excludeCourseId?: string,
): { reopenedCourses: typeof activeAssigned } {
  const activeAssigned = tx
    .select()
    .from(courses)
    .where(
      and(
        eq(courses.companyId, companyId),
        eq(courses.status, 'assigned'),
        isNull(courses.archivedAt),
        gte(courses.lastEndDate, todayBerlin),
      ),
    )
    .all()
    .filter((c) => c.id !== excludeCourseId)

  const reopenedCourses: typeof activeAssigned = []
  const subCourseCandidates: typeof activeAssigned = []
  for (const c of activeAssigned) {
    if (c.lecturerId === lecturerId) {
      reopenAssignedCourseInTx(tx, c, company, nowIso, lecturerId)
      reopenedCourses.push(c)
    } else {
      subCourseCandidates.push(c)
    }
  }

  if (subCourseCandidates.length > 0) {
    const subIds = subCourseCandidates.map((c) => c.id)
    const affectedSessionRows = tx
      .select({ id: courseSessions.id, courseId: courseSessions.courseId })
      .from(courseSessions)
      .where(
        and(inArray(courseSessions.courseId, subIds), eq(courseSessions.lecturerId, lecturerId)),
      )
      .all()
    if (affectedSessionRows.length > 0) {
      tx.update(courseSessions)
        .set({ lecturerId: null })
        .where(
          inArray(
            courseSessions.id,
            affectedSessionRows.map((r) => r.id),
          ),
        )
        .run()
      const affectedIds = [...new Set(affectedSessionRows.map((r) => r.courseId))]
      const sessionsByCourse = new Map<
        string,
        Array<{ startDate: string; endDate: string; lecturerId: string | null }>
      >()
      if (affectedIds.length > 0) {
        const allSubSessions = tx
          .select({
            courseId: courseSessions.courseId,
            startDate: courseSessions.startDate,
            endDate: courseSessions.endDate,
            lecturerId: courseSessions.lecturerId,
          })
          .from(courseSessions)
          .where(inArray(courseSessions.courseId, affectedIds))
          .all()
        for (const s of allSubSessions) {
          const list = sessionsByCourse.get(s.courseId) ?? []
          list.push(s)
          sessionsByCourse.set(s.courseId, list)
        }
      }
      const affectedSet = new Set(affectedIds)
      for (const course of subCourseCandidates) {
        if (!affectedSet.has(course.id) || !course.lecturerId) continue
        const nextSplits = prorateSplitsBySessionDays(
          course.lecturerFeeCents,
          course.lecturerId,
          sessionsByCourse.get(course.id) ?? [],
        )
        const nextFee =
          nextSplits.length === 0
            ? resolveCourseLecturerFeeInTx(tx, {
                companyPriceCents: course.companyPriceCents,
                totalDays: course.totalDays,
                lecturerPayoutMode: course.lecturerPayoutMode,
                lecturerPayoutValue: course.lecturerPayoutValue,
                seniorLecturerPayoutValue: course.seniorLecturerPayoutValue,
                companyId: course.companyId,
                company,
                lecturerId: course.lecturerId,
              })
            : course.lecturerFeeCents
        tx.update(courses)
          .set({
            payoutSplitsJson: JSON.stringify(nextSplits),
            lecturerFeeCents: nextFee,
            updatedAt: nowIso,
          })
          .where(eq(courses.id, course.id))
          .run()
      }
    }
  }

  const draftCourses = tx
    .select()
    .from(courses)
    .where(and(eq(courses.companyId, companyId), eq(courses.status, 'draft')))
    .all()
  if (draftCourses.length > 0) {
    const draftPrimaryIds = draftCourses.filter((c) => c.lecturerId === lecturerId).map((c) => c.id)
    if (draftPrimaryIds.length > 0) {
      tx.update(courses)
        .set({ lecturerId: null, lecturerFeeCents: 0, payoutSplitsJson: '[]', updatedAt: nowIso })
        .where(inArray(courses.id, draftPrimaryIds))
        .run()
      tx.update(courseSessions)
        .set({ lecturerId: null })
        .where(inArray(courseSessions.courseId, draftPrimaryIds))
        .run()
    }
    const draftSubCandidates = draftCourses.filter((c) => c.lecturerId !== lecturerId)
    if (draftSubCandidates.length > 0) {
      const draftSubSessions = tx
        .select({ id: courseSessions.id, courseId: courseSessions.courseId })
        .from(courseSessions)
        .where(
          and(
            inArray(
              courseSessions.courseId,
              draftSubCandidates.map((c) => c.id),
            ),
            eq(courseSessions.lecturerId, lecturerId),
          ),
        )
        .all()
      if (draftSubSessions.length > 0) {
        tx.update(courseSessions)
          .set({ lecturerId: null })
          .where(
            inArray(
              courseSessions.id,
              draftSubSessions.map((r) => r.id),
            ),
          )
          .run()
        const affectedDraftIds = [...new Set(draftSubSessions.map((r) => r.courseId))]
        const allDraftSessions = tx
          .select({
            courseId: courseSessions.courseId,
            startDate: courseSessions.startDate,
            endDate: courseSessions.endDate,
            lecturerId: courseSessions.lecturerId,
          })
          .from(courseSessions)
          .where(inArray(courseSessions.courseId, affectedDraftIds))
          .all()
        const byDraft = new Map<
          string,
          Array<{ startDate: string; endDate: string; lecturerId: string | null }>
        >()
        for (const s of allDraftSessions) {
          const list = byDraft.get(s.courseId) ?? []
          list.push(s)
          byDraft.set(s.courseId, list)
        }
        const affectedSet = new Set(affectedDraftIds)
        for (const course of draftSubCandidates) {
          if (!affectedSet.has(course.id) || !course.lecturerId) continue
          const nextSplits = prorateSplitsBySessionDays(
            course.lecturerFeeCents,
            course.lecturerId,
            byDraft.get(course.id) ?? [],
          )
          const nextFee =
            nextSplits.length === 0
              ? resolveCourseLecturerFeeInTx(tx, {
                  companyPriceCents: course.companyPriceCents,
                  totalDays: course.totalDays,
                  lecturerPayoutMode: course.lecturerPayoutMode,
                  lecturerPayoutValue: course.lecturerPayoutValue,
                  seniorLecturerPayoutValue: course.seniorLecturerPayoutValue,
                  companyId: course.companyId,
                  company,
                  lecturerId: course.lecturerId,
                })
              : course.lecturerFeeCents
          tx.update(courses)
            .set({
              payoutSplitsJson: JSON.stringify(nextSplits),
              lecturerFeeCents: nextFee,
              updatedAt: nowIso,
            })
            .where(eq(courses.id, course.id))
            .run()
        }
      }
    }
  }
  const tplRows = tx
    .select({ id: courseTemplates.id, defaultSessionsJson: courseTemplates.defaultSessionsJson })
    .from(courseTemplates)
    .where(
      and(
        eq(courseTemplates.companyId, companyId),
        like(courseTemplates.defaultSessionsJson, `%${lecturerId}%`),
      ),
    )
    .all()
  for (const tpl of tplRows) {
    const parsed = safeJsonParse<Array<Record<string, unknown>>>(tpl.defaultSessionsJson, [])
    if (!Array.isArray(parsed)) continue
    let changed = false
    const next = parsed.map((s) => {
      if (s && s.lecturerId === lecturerId) {
        changed = true
        return { ...s, lecturerId: null }
      }
      return s
    })
    if (changed) {
      tx.update(courseTemplates)
        .set({ defaultSessionsJson: JSON.stringify(next), updatedAt: nowIso })
        .where(eq(courseTemplates.id, tpl.id))
        .run()
    }
  }

  rejectLecturerPendingApplicationsInTx(tx, lecturerId, nowIso, companyId)
  return { reopenedCourses }
}

/**
 * Strips references to a deleted lecturer from substitute sessions and from
 * embedded JSON arrays (`courses.payoutSplitsJson` and `courses.applicantsJson`).
 */
export function stripLecturerFromCourseJsonInTx(
  tx: DbOrTx,
  lecturerId: string,
  nowIso: string,
): { updatedCourses: number } {
  const affectedSessionCourses = tx
    .selectDistinct({ courseId: courseSessions.courseId })
    .from(courseSessions)
    .where(eq(courseSessions.lecturerId, lecturerId))
    .all()
    .map((r) => r.courseId)

  const courseStatusById = new Map(
    affectedSessionCourses.length > 0
      ? tx
          .select({ id: courses.id, status: courses.status, archivedAt: courses.archivedAt })
          .from(courses)
          .where(inArray(courses.id, affectedSessionCourses))
          .all()
          .map((c) => [c.id, c])
      : [],
  )
  const mutableAffectedCourses = affectedSessionCourses.filter(
    (id) => courseStatusById.get(id)?.status !== 'completed',
  )

  if (mutableAffectedCourses.length > 0) {
    tx.update(courseSessions)
      .set({ lecturerId: null })
      .where(
        and(
          eq(courseSessions.lecturerId, lecturerId),
          inArray(courseSessions.courseId, mutableAffectedCourses),
        ),
      )
      .run()
  }

  const pattern = `%${lecturerId}%`
  const jsonCandidates = tx
    .select({
      id: courses.id,
      status: courses.status,
      archivedAt: courses.archivedAt,
      companyId: courses.companyId,
      companyPriceCents: courses.companyPriceCents,
      totalDays: courses.totalDays,
      lecturerPayoutMode: courses.lecturerPayoutMode,
      lecturerPayoutValue: courses.lecturerPayoutValue,
      seniorLecturerPayoutValue: courses.seniorLecturerPayoutValue,
      lecturerId: courses.lecturerId,
      lecturerFeeCents: courses.lecturerFeeCents,
      payoutSplitsJson: courses.payoutSplitsJson,
      applicantsJson: courses.applicantsJson,
    })
    .from(courses)
    .where(
      mutableAffectedCourses.length > 0
        ? or(
            like(courses.payoutSplitsJson, pattern),
            like(courses.applicantsJson, pattern),
            inArray(courses.id, mutableAffectedCourses),
          )
        : or(like(courses.payoutSplitsJson, pattern), like(courses.applicantsJson, pattern)),
    )
    .all()

  const affectedSet = new Set(mutableAffectedCourses)
  const sessionsByCourse = new Map<
    string,
    Array<{ startDate: string; endDate: string; lecturerId: string | null }>
  >()
  if (mutableAffectedCourses.length > 0) {
    const allRemainingSessions = tx
      .select({
        courseId: courseSessions.courseId,
        startDate: courseSessions.startDate,
        endDate: courseSessions.endDate,
        lecturerId: courseSessions.lecturerId,
      })
      .from(courseSessions)
      .where(inArray(courseSessions.courseId, mutableAffectedCourses))
      .all()
    for (const s of allRemainingSessions) {
      const list = sessionsByCourse.get(s.courseId) ?? []
      list.push(s)
      sessionsByCourse.set(s.courseId, list)
    }
  }
  const candidateCompanyIds = [...new Set(jsonCandidates.map((c) => c.companyId))]
  const companiesById = new Map(
    candidateCompanyIds.length > 0
      ? tx
          .select()
          .from(companies)
          .where(inArray(companies.id, candidateCompanyIds))
          .all()
          .map((c) => [c.id, c])
      : [],
  )

  let updatedCourses = 0
  for (const row of jsonCandidates) {
    const isCompleted = row.status === 'completed'
    const parsedSplits = safeJsonParse<SplitEntry[]>(row.payoutSplitsJson, [])
    let nextSplits =
      !isCompleted && Array.isArray(parsedSplits)
        ? parsedSplits.filter((entry) => entry?.lecturerId !== lecturerId)
        : Array.isArray(parsedSplits)
          ? parsedSplits
          : []
    let splitsChanged =
      !isCompleted && Array.isArray(parsedSplits) && nextSplits.length !== parsedSplits.length
    let nextFeeOverride: number | undefined
    if (!isCompleted && affectedSet.has(row.id) && row.lecturerId) {
      const remainingSessions = sessionsByCourse.get(row.id) ?? []
      nextSplits = prorateSplitsBySessionDays(
        row.lecturerFeeCents,
        row.lecturerId,
        remainingSessions,
      )
      splitsChanged = true
      if (
        row.status === 'assigned' &&
        !row.archivedAt &&
        nextSplits.length === 0 &&
        remainingSessions.every((s) => !s.lecturerId || s.lecturerId === row.lecturerId)
      ) {
        nextFeeOverride = resolveCourseLecturerFeeInTx(tx, {
          companyPriceCents: row.companyPriceCents,
          totalDays: row.totalDays,
          lecturerPayoutMode: row.lecturerPayoutMode,
          lecturerPayoutValue: row.lecturerPayoutValue,
          seniorLecturerPayoutValue: row.seniorLecturerPayoutValue,
          companyId: row.companyId,
          company: companiesById.get(row.companyId) ?? null,
          lecturerId: row.lecturerId,
        })
      }
    } else if (
      splitsChanged &&
      nextSplits.length === 1 &&
      nextSplits[0]?.lecturerId &&
      nextSplits[0].lecturerId === row.lecturerId
    ) {
      nextSplits = []
    }

    const parsedApplicants = safeJsonParse<LecturerRefEntry[]>(row.applicantsJson, [])
    const nextApplicants = Array.isArray(parsedApplicants)
      ? parsedApplicants.filter((entry) => entry?.lecturerId !== lecturerId)
      : []
    const applicantsChanged =
      Array.isArray(parsedApplicants) && nextApplicants.length !== parsedApplicants.length

    if (!splitsChanged && !applicantsChanged && nextFeeOverride === undefined) continue

    tx.update(courses)
      .set({
        ...(splitsChanged ? { payoutSplitsJson: JSON.stringify(nextSplits) } : {}),
        ...(nextFeeOverride !== undefined ? { lecturerFeeCents: nextFeeOverride } : {}),
        ...(applicantsChanged ? { applicantsJson: JSON.stringify(nextApplicants) } : {}),
        updatedAt: nowIso,
      })
      .where(eq(courses.id, row.id))
      .run()
    updatedCourses += 1
  }

  const tplCandidates = tx
    .select({ id: courseTemplates.id, defaultSessionsJson: courseTemplates.defaultSessionsJson })
    .from(courseTemplates)
    .where(like(courseTemplates.defaultSessionsJson, pattern))
    .all()
  for (const tpl of tplCandidates) {
    const parsedSessions = safeJsonParse<Array<Record<string, unknown>>>(
      tpl.defaultSessionsJson,
      [],
    )
    if (!Array.isArray(parsedSessions)) continue
    let changed = false
    const nextSessions = parsedSessions.map((s) => {
      if (s && s.lecturerId === lecturerId) {
        changed = true
        return { ...s, lecturerId: null }
      }
      return s
    })
    if (changed) {
      tx.update(courseTemplates)
        .set({ defaultSessionsJson: JSON.stringify(nextSessions), updatedAt: nowIso })
        .where(eq(courseTemplates.id, tpl.id))
        .run()
    }
  }

  return { updatedCourses }
}

/**
 * Strips deleted label names (case-insensitive) from `courses.labelsJson` and
 * `course_templates.labelsJson` so no dangling tags remain after label/company deletion.
 */
export function stripLabelsFromCoursesAndTemplatesInTx(
  tx: DbOrTx,
  labelNames: readonly string[],
  nowIso: string,
  scopeCompanyId?: string | null,
): { updatedCourses: number; updatedTemplates: number } {
  const dropSet = new Set(labelNames.map((n) => n.trim().toLowerCase()).filter(Boolean))
  if (dropSet.size === 0) return { updatedCourses: 0, updatedTemplates: 0 }

  const filterNames = (rawJson: string): { changed: boolean; nextJson: string } => {
    const parsed = safeJsonParse<unknown[]>(rawJson, [])
    if (!Array.isArray(parsed)) return { changed: false, nextJson: rawJson }
    const next = parsed.filter(
      (entry) => typeof entry !== 'string' || !dropSet.has(entry.trim().toLowerCase()),
    )
    if (next.length === parsed.length) return { changed: false, nextJson: rawJson }
    return { changed: true, nextJson: JSON.stringify(next) }
  }

  let updatedCourses = 0
  const courseCond = scopeCompanyId
    ? and(ne(courses.labelsJson, '[]'), eq(courses.companyId, scopeCompanyId))
    : ne(courses.labelsJson, '[]')
  const courseRows = tx
    .select({ id: courses.id, labelsJson: courses.labelsJson })
    .from(courses)
    .where(courseCond)
    .all()
  for (const row of courseRows) {
    const filtered = filterNames(row.labelsJson)
    if (!filtered.changed) continue
    tx.update(courses)
      .set({ labelsJson: filtered.nextJson, updatedAt: nowIso })
      .where(eq(courses.id, row.id))
      .run()
    updatedCourses += 1
  }

  let updatedTemplates = 0
  const templateCond = scopeCompanyId
    ? and(ne(courseTemplates.labelsJson, '[]'), eq(courseTemplates.companyId, scopeCompanyId))
    : ne(courseTemplates.labelsJson, '[]')
  const templateRows = tx
    .select({ id: courseTemplates.id, labelsJson: courseTemplates.labelsJson })
    .from(courseTemplates)
    .where(templateCond)
    .all()
  for (const row of templateRows) {
    const filtered = filterNames(row.labelsJson)
    if (!filtered.changed) continue
    tx.update(courseTemplates)
      .set({ labelsJson: filtered.nextJson, updatedAt: nowIso })
      .where(eq(courseTemplates.id, row.id))
      .run()
    updatedTemplates += 1
  }

  return { updatedCourses, updatedTemplates }
}

/**
 * Shared cleanup when deleting a user or revoking their lecturer capability:
 * notifies active substitutes on non-archived assigned courses, reopens all
 * assigned courses (preserving archivedAt & resetting billing/applicants/reminders),
 * clears draft/non-completed course+session lecturer references, and strips JSON refs.
 */
export function cleanupLecturerCoursesOnRevokeOrDeleteInTx(
  tx: DbOrTx,
  userId: string,
  nowIso: string,
): { reopenedCourseIds: string[]; cleanedReferenceCourses: number } {
  const assignedCourses = tx
    .select({
      id: courses.id,
      courseCode: courses.courseCode,
      title: courses.title,
      archivedAt: courses.archivedAt,
    })
    .from(courses)
    .where(and(eq(courses.lecturerId, userId), eq(courses.status, 'assigned')))
    .all()
  const reopenedCourseIds = assignedCourses.map((c) => c.id)

  if (reopenedCourseIds.length > 0) {
    const activeAssigned = assignedCourses.filter((c) => !c.archivedAt)
    if (activeAssigned.length > 0) {
      const courseById = new Map(activeAssigned.map((c) => [c.id, c]))
      const subRows = tx
        .selectDistinct({
          courseId: courseSessions.courseId,
          lecturerId: courseSessions.lecturerId,
        })
        .from(courseSessions)
        .where(
          and(
            inArray(
              courseSessions.courseId,
              activeAssigned.map((c) => c.id),
            ),
            ne(courseSessions.lecturerId, userId),
          ),
        )
        .all()
      const subUserIds = [
        ...new Set(subRows.map((r) => r.lecturerId).filter((id): id is string => Boolean(id))),
      ]
      if (subUserIds.length > 0) {
        const subUsers = new Map(
          tx
            .select({
              id: users.id,
              email: users.email,
              name: users.name,
              isActive: users.isActive,
            })
            .from(users)
            .where(inArray(users.id, subUserIds))
            .all()
            .filter((u) => u.isActive)
            .map((u) => [u.id, u]),
        )
        for (const sr of subRows) {
          if (!sr.lecturerId) continue
          const subUser = subUsers.get(sr.lecturerId)
          const c = courseById.get(sr.courseId)
          if (!subUser || !c) continue
          enqueueEmailInTx(tx, {
            to: subUser.email,
            subject: `[Luminovia] Vertretung aufgehoben: ${c.courseCode}`,
            text: `Hallo ${subUser.name},\n\nder Kurs "${c.title}" (${c.courseCode}) wurde wieder zur Vergabe ausgeschrieben, da der Hauptdozent entfernt wurde. Ihre Vertretungszuweisung wurde daher aufgehoben.`,
            nowIso,
            category: 'course',
            link: '/courses',
          })
        }
      }
    }

    tx.update(courses)
      .set({
        status: 'published',
        lecturerId: null,
        lecturerFeeCents: 0,
        payoutSplitsJson: '[]',
        applicantsJson: '[]',
        clientBillingStatus: 'unbilled',
        clientInvoicedAt: null,
        clientPaidAt: null,
        termsConfirmedAt: null,
        reminderSentAt: null,
        startNotificationSentAt: null,
        updatedAt: nowIso,
      })
      .where(inArray(courses.id, reopenedCourseIds))
      .run()
    tx.update(courseSessions)
      .set({ lecturerId: null })
      .where(inArray(courseSessions.courseId, reopenedCourseIds))
      .run()
  }

  const remainingRefIds = tx
    .select({ id: courses.id })
    .from(courses)
    .where(and(eq(courses.lecturerId, userId), ne(courses.status, 'completed')))
    .all()
    .map((c) => c.id)
  if (remainingRefIds.length > 0) {
    tx.update(courses)
      .set({ lecturerId: null, lecturerFeeCents: 0, payoutSplitsJson: '[]', updatedAt: nowIso })
      .where(and(inArray(courses.id, remainingRefIds), eq(courses.status, 'draft')))
      .run()
    tx.update(courses)
      .set({ lecturerId: null, updatedAt: nowIso })
      .where(inArray(courses.id, remainingRefIds))
      .run()
    tx.update(courseSessions)
      .set({ lecturerId: null })
      .where(inArray(courseSessions.courseId, remainingRefIds))
      .run()
  }

  const { updatedCourses: cleanedReferenceCourses } = stripLecturerFromCourseJsonInTx(
    tx,
    userId,
    nowIso,
  )
  return { reopenedCourseIds, cleanedReferenceCourses }
}
