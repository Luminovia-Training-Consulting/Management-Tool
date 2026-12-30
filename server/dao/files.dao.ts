import { randomUUID } from 'node:crypto'
import { and, desc, eq } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { courses, files, users } from '../db/schema'
import type { FileRow } from '../db/schema'
import type { FileCategory } from '../../shared/schemas/common'
import { nowUtcIso } from '../../shared/utils/dates'
import { DaoError, insertAuditLogInTx } from './audit.dao'
import type { SessionActor } from './audit.dao'

export interface FileDto {
  id: string
  ownerUserId: string
  ownerName: string
  companyId: string | null
  courseId: string | null
  category: FileCategory
  label: string
  originalName: string
  storedName: string
  mimeType: string
  sizeBytes: number
  createdAt: string
}

export interface CreateFileRecordInput {
  id?: string
  ownerUserId?: string
  companyId?: string | null
  courseId?: string | null
  category: FileCategory
  label?: string
  originalName: string
  storedName: string
  mimeType: string
  sizeBytes: number
}

export interface FileFilters {
  category?: FileCategory
  ownerUserId?: string
  courseId?: string
}

function canActorViewFile(
  actor: SessionActor,
  row: FileRow,
  ownerRole: string | undefined,
  courseLecturerId: string | null | undefined,
  courseCompanyId: string | null | undefined,
): boolean {
  if (actor.role === 'admin') return true
  if (actor.role === 'lecturer') {
    if (row.ownerUserId === actor.id) return true
    if (row.category === 'material' && row.courseId && courseLecturerId === actor.id) return true
    return false
  }
  // Company role: NEVER invoices, NEVER material of other companies
  if (row.category === 'invoice') return false
  if (row.category === 'cv' || row.category === 'qualification') {
    return ownerRole === 'lecturer'
  }
  if (row.category === 'material') {
    if (!actor.companyId) return false
    return row.companyId === actor.companyId || courseCompanyId === actor.companyId
  }
  return false
}

function mapFileDto(row: FileRow, ownerName: string): FileDto {
  return {
    id: row.id,
    ownerUserId: row.ownerUserId,
    ownerName,
    companyId: row.companyId,
    courseId: row.courseId,
    category: row.category,
    label: row.label,
    originalName: row.originalName,
    storedName: row.storedName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    createdAt: row.createdAt,
  }
}

export function listFiles(
  actor: SessionActor,
  filters?: FileFilters,
  db: AppDatabase = getDb().db,
): FileDto[] {
  const allRows = db.select().from(files).orderBy(desc(files.createdAt)).all()
  const userMap = new Map(
    db
      .select({ id: users.id, name: users.name, role: users.role })
      .from(users)
      .all()
      .map((u) => [u.id, u]),
  )
  const courseMap = new Map(
    db
      .select({ id: courses.id, lecturerId: courses.lecturerId, companyId: courses.companyId })
      .from(courses)
      .all()
      .map((c) => [c.id, c]),
  )

  return allRows
    .filter((row) => {
      if (filters?.category && row.category !== filters.category) return false
      if (filters?.ownerUserId && row.ownerUserId !== filters.ownerUserId) return false
      if (filters?.courseId && row.courseId !== filters.courseId) return false
      const owner = userMap.get(row.ownerUserId)
      const course = row.courseId ? courseMap.get(row.courseId) : undefined
      return canActorViewFile(actor, row, owner?.role, course?.lecturerId, course?.companyId)
    })
    .map((row) => mapFileDto(row, userMap.get(row.ownerUserId)?.name ?? 'Unknown'))
}

export function getFileRecordById(
  actor: SessionActor,
  fileId: string,
  db: AppDatabase = getDb().db,
): FileDto {
  const row = db.select().from(files).where(eq(files.id, fileId)).get()
  if (!row) {
    throw new DaoError(404, 'FILE_NOT_FOUND', 'File not found')
  }
  const owner = db
    .select({ id: users.id, name: users.name, role: users.role })
    .from(users)
    .where(eq(users.id, row.ownerUserId))
    .get()
  const course = row.courseId
    ? db
        .select({ lecturerId: courses.lecturerId, companyId: courses.companyId })
        .from(courses)
        .where(eq(courses.id, row.courseId))
        .get()
    : undefined

  if (!canActorViewFile(actor, row, owner?.role, course?.lecturerId, course?.companyId)) {
    throw new DaoError(403, 'FORBIDDEN', 'You do not have permission to access this file')
  }

  return mapFileDto(row, owner?.name ?? 'Unknown')
}

export function createFileRecord(
  actor: SessionActor,
  input: CreateFileRecordInput,
  db: AppDatabase = getDb().db,
): FileDto {
  if (actor.role === 'company' && input.category !== 'material') {
    throw new DaoError(403, 'FORBIDDEN', 'Companies can only upload course material files')
  }

  const ownerUserId = actor.role === 'admin' && input.ownerUserId ? input.ownerUserId : actor.id

  return db.transaction(
    (tx) => {
      const owner = tx
        .select({ id: users.id, name: users.name, role: users.role, companyId: users.companyId })
        .from(users)
        .where(eq(users.id, ownerUserId))
        .get()
      if (!owner) {
        throw new DaoError(404, 'USER_NOT_FOUND', 'File owner does not exist')
      }

      let resolvedCompanyId: string | null =
        actor.role === 'company' ? actor.companyId : (input.companyId ?? owner.companyId ?? null)

      if (input.courseId) {
        const course = tx
          .select({ id: courses.id, companyId: courses.companyId, lecturerId: courses.lecturerId })
          .from(courses)
          .where(eq(courses.id, input.courseId))
          .get()
        if (!course) {
          throw new DaoError(404, 'COURSE_NOT_FOUND', 'Linked course does not exist')
        }
        if (actor.role === 'company' && course.companyId !== actor.companyId) {
          throw new DaoError(403, 'FORBIDDEN', 'Cannot attach file to another company course')
        }
        if (actor.role === 'lecturer' && course.lecturerId !== actor.id) {
          throw new DaoError(403, 'FORBIDDEN', 'Cannot attach file to an unassigned course')
        }
        resolvedCompanyId = course.companyId
      }

      const id = input.id ?? randomUUID()
      const nowIso = nowUtcIso()
      const row = tx
        .insert(files)
        .values({
          id,
          ownerUserId,
          companyId: resolvedCompanyId,
          courseId: input.courseId ?? null,
          category: input.category,
          label: input.label?.trim() ?? '',
          originalName: input.originalName.trim(),
          storedName: input.storedName.trim(),
          mimeType: input.mimeType.trim() || 'application/octet-stream',
          sizeBytes: Math.max(0, Math.floor(input.sizeBytes)),
          createdAt: nowIso,
        })
        .returning()
        .get()

      if (!row) {
        throw new DaoError(500, 'FILE_INSERT_FAILED', 'Failed to store file metadata')
      }

      insertAuditLogInTx(tx, {
        actor,
        action: 'file.uploaded',
        entityType: 'file',
        entityId: id,
        summary: `Uploaded ${input.category} file "${row.originalName}"`,
        details: { category: input.category, sizeBytes: row.sizeBytes, courseId: row.courseId },
        nowIso,
      })

      return mapFileDto(row, owner.name)
    },
    { behavior: 'immediate' },
  )
}

export function deleteFileRecord(
  actor: SessionActor,
  fileId: string,
  db: AppDatabase = getDb().db,
): FileRow {
  return db.transaction(
    (tx) => {
      const existing = tx.select().from(files).where(eq(files.id, fileId)).get()
      if (!existing) {
        throw new DaoError(404, 'FILE_NOT_FOUND', 'File not found')
      }
      if (actor.role !== 'admin' && existing.ownerUserId !== actor.id) {
        throw new DaoError(403, 'FORBIDDEN', 'You can only delete your own files')
      }

      const deleted = tx
        .delete(files)
        .where(and(eq(files.id, fileId)))
        .returning()
        .get()
      if (!deleted) {
        throw new DaoError(404, 'FILE_NOT_FOUND', 'File not found')
      }

      insertAuditLogInTx(tx, {
        actor,
        action: 'file.deleted',
        entityType: 'file',
        entityId: fileId,
        summary: `Deleted ${deleted.category} file "${deleted.originalName}"`,
        details: { storedName: deleted.storedName },
      })

      return deleted
    },
    { behavior: 'immediate' },
  )
}
