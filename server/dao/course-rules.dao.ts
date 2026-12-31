import { and, eq, inArray, like } from 'drizzle-orm'
import {
  companyLecturerBlocks,
  courses,
  courseSessions,
  lecturerProfiles,
  users,
} from '../db/schema'
import type { LecturerProfileRow } from '../db/schema'
import { isManagementRole } from '../../shared/schemas/common'
import type { CoursePayoutMode } from '../../shared/schemas/common'
import { formatBerlinDate, sessionsOverlap } from '../../shared/utils/dates'
import type { SessionDateRange } from '../../shared/utils/dates'
import { computeLecturerFeeCents } from '../../shared/utils/money'
import type { AppDatabase } from '../db/client'
import type { DbOrTx } from './audit.dao'
import { getDefaultPlatformShareBps } from './settings.dao'

export function generateCourseCodeInTx(
  tx: DbOrTx,
  year = Number(formatBerlinDate().slice(0, 4)),
): string {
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
  if (!profile && params.lecturerId) {
    const user = tx
      .select({ role: users.role })
      .from(users)
      .where(eq(users.id, params.lecturerId))
      .get()
    if (user && isManagementRole(user.role)) return 0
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
