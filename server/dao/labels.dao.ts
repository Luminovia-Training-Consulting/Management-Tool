import { randomUUID } from 'node:crypto'
import { and, asc, eq, isNull, notInArray, or } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companyLecturerBlocks, courseLabels, LABEL_TONES } from '../db/schema'
import type { CourseLabelRow } from '../db/schema'
import type { LuminoviaTone } from '../../shared/schemas/common'
import type { CreateLabelInput } from '../../shared/schemas/courses'
import { nowUtcIso } from '../../shared/utils/dates'
import { DaoError, insertAuditLogInTx, isSqliteUniqueError } from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'
import { isManagementRole } from '../../shared/schemas/common'

export interface CourseLabelDto {
  id: string
  name: string
  tone: LuminoviaTone
  companyId: string | null
  createdByUserId: string | null
  createdAt: string
}

function mapLabelDto(row: CourseLabelRow): CourseLabelDto {
  return {
    id: row.id,
    name: row.name,
    tone: row.tone,
    companyId: row.companyId,
    createdByUserId: row.createdByUserId,
    createdAt: row.createdAt,
  }
}

function pickToneForName(name: string, indexOffset = 0): LuminoviaTone {
  let hash = indexOffset
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0
  }
  return LABEL_TONES[hash % LABEL_TONES.length] ?? 'blue'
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
    const blockedIds = db
      .select({ companyId: companyLecturerBlocks.companyId })
      .from(companyLecturerBlocks)
      .where(eq(companyLecturerBlocks.lecturerId, actor.id))
      .all()
      .map((b) => b.companyId)

    rows =
      blockedIds.length > 0
        ? db
            .select()
            .from(courseLabels)
            .where(
              or(isNull(courseLabels.companyId), notInArray(courseLabels.companyId, blockedIds)),
            )
            .orderBy(asc(courseLabels.name))
            .all()
        : db.select().from(courseLabels).orderBy(asc(courseLabels.name)).all()
  }

  return rows.map(mapLabelDto)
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
        const inserted = tx
          .insert(courseLabels)
          .values({
            id,
            name: trimmedName,
            tone: input.tone,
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

        return mapLabelDto(inserted)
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

      insertAuditLogInTx(tx, {
        actor,
        action: 'label.deleted',
        entityType: 'course_label',
        entityId: id,
        summary: `Deleted label "${deleted.name}"`,
        details: { name: deleted.name, companyId: deleted.companyId },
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

  const existingByKey = new Map<string, string>()
  for (const row of tx.select({ name: courseLabels.name }).from(courseLabels).all()) {
    existingByKey.set(row.name.toLowerCase(), row.name)
  }

  const canonicalNames: string[] = []
  let createdCount = 0
  for (const name of cleanedUnique) {
    const key = name.toLowerCase()
    const existingName = existingByKey.get(key)
    if (existingName) {
      canonicalNames.push(existingName)
      continue
    }

    const tone = pickToneForName(name, existingByKey.size + createdCount)
    tx.insert(courseLabels)
      .values({
        id: randomUUID(),
        name,
        tone,
        companyId,
        createdByUserId: actorId,
        createdAt: nowIso,
      })
      .onConflictDoNothing()
      .run()
    existingByKey.set(key, name)
    canonicalNames.push(name)
    createdCount += 1
  }

  return canonicalNames
}
