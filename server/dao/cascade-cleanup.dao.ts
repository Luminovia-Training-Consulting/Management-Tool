import { eq, like, ne, or } from 'drizzle-orm'
import { courses, courseSessions, courseTemplates } from '../db/schema'
import { safeJsonParse } from './audit.dao'
import type { DbOrTx } from './audit.dao'

interface LecturerRefEntry {
  lecturerId?: string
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
  tx.update(courseSessions)
    .set({ lecturerId: null })
    .where(eq(courseSessions.lecturerId, lecturerId))
    .run()

  const pattern = `%${lecturerId}%`
  const candidates = tx
    .select({
      id: courses.id,
      payoutSplitsJson: courses.payoutSplitsJson,
      applicantsJson: courses.applicantsJson,
    })
    .from(courses)
    .where(or(like(courses.payoutSplitsJson, pattern), like(courses.applicantsJson, pattern)))
    .all()

  let updatedCourses = 0
  for (const row of candidates) {
    const parsedSplits = safeJsonParse<LecturerRefEntry[]>(row.payoutSplitsJson, [])
    const nextSplits = Array.isArray(parsedSplits)
      ? parsedSplits.filter((entry) => entry?.lecturerId !== lecturerId)
      : []
    const splitsChanged = Array.isArray(parsedSplits) && nextSplits.length !== parsedSplits.length

    const parsedApplicants = safeJsonParse<LecturerRefEntry[]>(row.applicantsJson, [])
    const nextApplicants = Array.isArray(parsedApplicants)
      ? parsedApplicants.filter((entry) => entry?.lecturerId !== lecturerId)
      : []
    const applicantsChanged =
      Array.isArray(parsedApplicants) && nextApplicants.length !== parsedApplicants.length

    if (!splitsChanged && !applicantsChanged) continue

    tx.update(courses)
      .set({
        ...(splitsChanged ? { payoutSplitsJson: JSON.stringify(nextSplits) } : {}),
        ...(applicantsChanged ? { applicantsJson: JSON.stringify(nextApplicants) } : {}),
        updatedAt: nowIso,
      })
      .where(eq(courses.id, row.id))
      .run()
    updatedCourses += 1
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
  const courseRows = tx
    .select({ id: courses.id, labelsJson: courses.labelsJson })
    .from(courses)
    .where(ne(courses.labelsJson, '[]'))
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
  const templateRows = tx
    .select({ id: courseTemplates.id, labelsJson: courseTemplates.labelsJson })
    .from(courseTemplates)
    .where(ne(courseTemplates.labelsJson, '[]'))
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
