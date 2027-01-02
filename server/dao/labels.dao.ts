import { randomUUID } from 'node:crypto'
import { and, asc, eq, inArray, isNull, or } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { courseLabels, courses, courseSessions } from '../db/schema'
import type { CourseLabelRow } from '../db/schema'
import { isLecturerRole, isManagementRole, resolveAutoTone } from '../../shared/schemas/common'
import type { LuminoviaTone } from '../../shared/schemas/common'
import type { CreateLabelInput } from '../../shared/schemas/courses'
import { nowUtcIso } from '../../shared/utils/dates'
import { DaoError, insertAuditLogInTx, isSqliteUniqueError, safeJsonParse } from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'
import { stripLabelsFromCoursesAndTemplatesInTx } from './cascade-cleanup.dao'
import { getBlockedCompanyIdsForLecturer } from './company-blocks.dao'

export interface CourseLabelDto {
  id: string
  name: string
  tone: LuminoviaTone
  companyId: string | null
  createdByUserId: string | null
  createdAt: string
}

function mapLabelDto(row: CourseLabelRow, actor?: SessionActor): CourseLabelDto {
  const stripTenantMeta = actor ? isLecturerRole(actor.role) : false
  return {
    id: row.id,
    name: row.name,
    tone: row.tone,
    companyId: stripTenantMeta ? null : row.companyId,
    createdByUserId: stripTenantMeta ? null : row.createdByUserId,
    createdAt: row.createdAt,
  }
}

export function listLabels(actor: SessionActor, db: AppDatabase = getDb().db): CourseLabelDto[] {
  let rows: CourseLabelRow[]

  if (isManagementRole(actor.role)) {
    rows = db.select().from(courseLabels).orderBy(asc(courseLabels.name)).all()
  } else if (actor.role === 'company') {
    rows = actor.companyId
      ? db
          .select()
          .from(courseLabels)
          .where(or(isNull(courseLabels.companyId), eq(courseLabels.companyId, actor.companyId)))
          .orderBy(asc(courseLabels.name))
          .all()
      : db
          .select()
          .from(courseLabels)
          .where(isNull(courseLabels.companyId))
          .orderBy(asc(courseLabels.name))
          .all()
  } else {
    const blockedIds = new Set(getBlockedCompanyIdsForLecturer(db, actor.id))
    const subIds = new Set(
      db
        .select({ courseId: courseSessions.courseId })
        .from(courseSessions)
        .where(eq(courseSessions.lecturerId, actor.id))
        .all()
        .map((s) => s.courseId),
    )
    const visibleLabelNames = new Set<string>()
    for (const c of db
      .select({
        id: courses.id,
        companyId: courses.companyId,
        lecturerId: courses.lecturerId,
        status: courses.status,
        labelsJson: courses.labelsJson,
      })
      .from(courses)
      .where(
        and(
          isNull(courses.archivedAt),
          inArray(courses.status, ['published', 'assigned', 'completed']),
        ),
      )
      .all()) {
      if (blockedIds.has(c.companyId)) continue
      const isMine = c.lecturerId === actor.id || subIds.has(c.id)
      const isOpen = c.status === 'published' && c.lecturerId === null
      if (!isMine && !isOpen) continue
      for (const name of safeJsonParse<string[]>(c.labelsJson, [])) {
        visibleLabelNames.add(name.trim().toLowerCase())
      }
    }
    rows = db
      .select()
      .from(courseLabels)
      .orderBy(asc(courseLabels.name))
      .all()
      .filter((l) => l.companyId === null || visibleLabelNames.has(l.name.trim().toLowerCase()))
  }

  return rows.map((row) => mapLabelDto(row, actor))
}

export function createLabel(
  actor: SessionActor,
  input: CreateLabelInput,
  db: AppDatabase = getDb().db,
): CourseLabelDto {
  if (!isManagementRole(actor.role) && actor.role !== 'company') {
    throw new DaoError(403, 'FORBIDDEN', 'Only management or companies can create labels')
  }

  const trimmedName = input.name.trim()
  if (!trimmedName) {
    throw new DaoError(400, 'INVALID_LABEL', 'Label name is required')
  }

  const targetCompanyId = isManagementRole(actor.role) ? (input.companyId ?? null) : actor.companyId

  if (actor.role === 'company' && !targetCompanyId) {
    throw new DaoError(403, 'FORBIDDEN', 'Company context is required to create a label')
  }

  try {
    return db.transaction(
      (tx) => {
        const existingAll = tx.select().from(courseLabels).all()
        const existing = existingAll.find(
          (row) => row.name.toLowerCase() === trimmedName.toLowerCase(),
        )
        if (existing) {
          throw new DaoError(409, 'LABEL_EXISTS', `Label "${trimmedName}" already exists`)
        }

        const nowIso = nowUtcIso()
        const id = randomUUID()
        const resolvedTone =
          input.tone ??
          resolveAutoTone(
            trimmedName,
            existingAll.map((row) => row.tone),
          )
        const inserted = tx
          .insert(courseLabels)
          .values({
            id,
            name: trimmedName,
            tone: resolvedTone,
            companyId: targetCompanyId,
            createdByUserId: actor.id,
            createdAt: nowIso,
          })
          .returning()
          .get()

        if (!inserted) {
          throw new DaoError(500, 'LABEL_CREATE_FAILED', 'Failed to create label')
        }

        insertAuditLogInTx(tx, {
          actor,
          action: 'label.created',
          entityType: 'course_label',
          entityId: id,
          summary: `Created label "${inserted.name}"`,
          details: { name: inserted.name, tone: inserted.tone, companyId: inserted.companyId },
          nowIso,
        })

        return mapLabelDto(inserted, actor)
      },
      { behavior: 'immediate' },
    )
  } catch (error) {
    if (error instanceof DaoError) throw error
    if (isSqliteUniqueError(error)) {
      throw new DaoError(409, 'LABEL_EXISTS', `Label "${trimmedName}" already exists`)
    }
    throw error
  }
}

export function deleteLabel(
  actor: SessionActor,
  id: string,
  db: AppDatabase = getDb().db,
): { deleted: true; id: string } {
  if (!isManagementRole(actor.role) && actor.role !== 'company') {
    throw new DaoError(403, 'FORBIDDEN', 'Only management or companies can delete labels')
  }

  return db.transaction(
    (tx) => {
      const existing = tx.select().from(courseLabels).where(eq(courseLabels.id, id)).get()
      if (!existing) {
        throw new DaoError(404, 'LABEL_NOT_FOUND', 'Label not found')
      }

      if (
        actor.role === 'company' &&
        (!actor.companyId || existing.companyId !== actor.companyId)
      ) {
        throw new DaoError(403, 'FORBIDDEN', 'You can only delete your own company labels')
      }

      const deleted = tx
        .delete(courseLabels)
        .where(
          actor.role === 'company' && actor.companyId
            ? and(eq(courseLabels.id, id), eq(courseLabels.companyId, actor.companyId))
            : eq(courseLabels.id, id),
        )
        .returning()
        .get()

      if (!deleted) {
        throw new DaoError(404, 'LABEL_NOT_FOUND', 'Label not found')
      }

      const nowIso = nowUtcIso()
      const { updatedCourses, updatedTemplates } = stripLabelsFromCoursesAndTemplatesInTx(
        tx,
        [deleted.name],
        nowIso,
        actor.role === 'company' ? deleted.companyId : null,
      )

      insertAuditLogInTx(tx, {
        actor,
        action: 'label.deleted',
        entityType: 'course_label',
        entityId: id,
        summary: `Deleted label "${deleted.name}"`,
        details: {
          name: deleted.name,
          companyId: deleted.companyId,
          updatedCourses,
          updatedTemplates,
        },
        nowIso,
      })

      return { deleted: true as const, id }
    },
    { behavior: 'immediate' },
  )
}

export function ensureLabelsExistInTx(
  tx: DbOrTx,
  names: readonly string[],
  companyId: string | null,
  actorId: string | null,
  nowIso: string = nowUtcIso(),
): string[] {
  const cleanedUnique: string[] = []
  const seenInput = new Set<string>()
  for (const raw of names) {
    const trimmed = raw.trim().slice(0, 60)
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seenInput.has(key)) continue
    seenInput.add(key)
    cleanedUnique.push(trimmed)
  }

  if (cleanedUnique.length === 0) return []

  const existingByKey = new Map<string, { id: string; name: string; companyId: string | null }>()
  const usedTones: string[] = []
  for (const row of tx
    .select({
      id: courseLabels.id,
      name: courseLabels.name,
      tone: courseLabels.tone,
      companyId: courseLabels.companyId,
    })
    .from(courseLabels)
    .all()) {
    existingByKey.set(row.name.toLowerCase(), {
      id: row.id,
      name: row.name,
      companyId: row.companyId,
    })
    usedTones.push(row.tone)
  }

  const canonicalNames: string[] = []
  const toInsert: Array<typeof courseLabels.$inferInsert> = []
  for (const name of cleanedUnique) {
    const key = name.toLowerCase()
    const existing = existingByKey.get(key)
    if (existing) {
      if (companyId !== null && existing.companyId !== null && existing.companyId !== companyId) {
        tx.update(courseLabels)
          .set({ companyId: null })
          .where(eq(courseLabels.id, existing.id))
          .run()
        existing.companyId = null
      }
      canonicalNames.push(existing.name)
      continue
    }

    const tone = resolveAutoTone(name, usedTones)
    toInsert.push({
      id: randomUUID(),
      name,
      tone,
      companyId,
      createdByUserId: actorId,
      createdAt: nowIso,
    })
    existingByKey.set(key, { id: '', name, companyId })
    usedTones.push(tone)
    canonicalNames.push(name)
  }
  if (toInsert.length > 0) {
    tx.insert(courseLabels).values(toInsert).onConflictDoNothing().run()
  }

  return canonicalNames
}
