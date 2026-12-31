import { randomUUID } from 'node:crypto'
import { and, desc, eq, inArray } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, companyLecturerBlocks, courses, files, invoices, users } from '../db/schema'
import type { FileRow } from '../db/schema'
import { isManagementRole } from '../../shared/schemas/common'
import type { FileCategory } from '../../shared/schemas/common'
import type { UpdateFileMetadataInput } from '../../shared/schemas/files'
import { nowUtcIso } from '../../shared/utils/dates'
import { DaoError, insertAuditLogInTx } from './audit.dao'
import type { SessionActor } from './audit.dao'

export interface FileDto {
  id: string
  ownerUserId: string
  ownerName: string
  ownerAvatarFileId: string | null
  companyId: string | null
  companyName: string | null
  courseId: string | null
  courseCode: string | null
  courseTitle: string | null
  category: FileCategory
  label: string
  originalName: string
  storedName: string
  mimeType: string
  sizeBytes: number
  canDelete: boolean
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

export interface CreatedFileResult extends FileDto {
  replacedStoredNames?: string[]
}

export interface FileFilters {
  category?: FileCategory
  ownerUserId?: string
  courseId?: string
  sameCourseForId?: string
}

interface CourseRef {
  id: string
  courseCode: string
  title: string
  companyId: string
  templateId: string | null
  lecturerId: string | null
  status: string
}

export function areCoursesEquivalent(
  a: Pick<CourseRef, 'id' | 'companyId' | 'templateId' | 'title'>,
  b: Pick<CourseRef, 'id' | 'companyId' | 'templateId' | 'title'>,
): boolean {
  if (a.id === b.id) return true
  if (a.templateId !== null && a.templateId === b.templateId) return true
  return (
    a.companyId === b.companyId && a.title.trim().toLowerCase() === b.title.trim().toLowerCase()
  )
}

function canActorDeleteFile(actor: SessionActor, row: FileRow): boolean {
  if (actor.role === 'admin') return true
  if (row.ownerUserId === actor.id) return true
  if (actor.role === 'manager' && row.category === 'material') return true
  return false
}

function canActorViewFile(
  actor: SessionActor,
  row: FileRow,
  ownerRole: string | undefined,
  ownerIsLecturer: boolean | undefined,
  fileCourse: CourseRef | undefined,
  lecturerContext?: { blockedCompanyIds: Set<string>; takenCourses: CourseRef[] },
): boolean {
  if (isManagementRole(actor.role)) return true
  if (row.category === 'avatar') return true

  if (actor.role === 'lecturer') {
    if (row.ownerUserId === actor.id) return true
    if (row.category === 'material' && row.courseId && fileCourse && lecturerContext) {
      if (lecturerContext.blockedCompanyIds.has(fileCourse.companyId)) return false
      return lecturerContext.takenCourses.some((mine) => areCoursesEquivalent(mine, fileCourse))
    }
    return false
  }

  // Company role: NEVER invoices, NEVER material of other companies
  if (row.category === 'invoice') return false
  if (row.category === 'cv' || row.category === 'qualification') {
    return ownerRole === 'lecturer' || Boolean(ownerIsLecturer)
  }
  if (row.category === 'material') {
    if (!actor.companyId) return false
    if (row.courseId) {
      return fileCourse?.companyId === actor.companyId
    }
    return row.companyId === actor.companyId
  }
  return false
}

function mapFileDto(
  actor: SessionActor,
  row: FileRow,
  ownerName: string,
  ownerAvatarFileId: string | null,
  companyName: string | null,
  course: CourseRef | undefined,
): FileDto {
  return {
    id: row.id,
    ownerUserId: row.ownerUserId,
    ownerName,
    ownerAvatarFileId,
    companyId: row.companyId,
    companyName,
    courseId: row.courseId,
    courseCode: course?.courseCode ?? null,
    courseTitle: course?.title ?? null,
    category: row.category,
    label: row.label,
    originalName: row.originalName,
    storedName: row.storedName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    canDelete: canActorDeleteFile(actor, row),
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
      .select({
        id: users.id,
        name: users.name,
        role: users.role,
        isLecturer: users.isLecturer,
        avatarFileId: users.avatarFileId,
      })
      .from(users)
      .all()
      .map((u) => [u.id, u]),
  )
  const companyMap = new Map(
    db
      .select({ id: companies.id, name: companies.name })
      .from(companies)
      .all()
      .map((c) => [c.id, c.name]),
  )
  const allCourses = db
    .select({
      id: courses.id,
      courseCode: courses.courseCode,
      title: courses.title,
      companyId: courses.companyId,
      templateId: courses.templateId,
      lecturerId: courses.lecturerId,
      status: courses.status,
    })
    .from(courses)
    .all()
  const courseMap = new Map(allCourses.map((c) => [c.id, c]))

  const lecturerContext =
    actor.role === 'lecturer'
      ? {
          blockedCompanyIds: new Set(
            db
              .select({ companyId: companyLecturerBlocks.companyId })
              .from(companyLecturerBlocks)
              .where(eq(companyLecturerBlocks.lecturerId, actor.id))
              .all()
              .map((b) => b.companyId),
          ),
          takenCourses: allCourses.filter(
            (c) =>
              c.lecturerId === actor.id && (c.status === 'assigned' || c.status === 'completed'),
          ),
        }
      : undefined

  const referenceCourse = filters?.sameCourseForId
    ? courseMap.get(filters.sameCourseForId)
    : undefined

  return allRows
    .filter((row) => {
      if (filters?.category && row.category !== filters.category) return false
      if (filters?.ownerUserId && row.ownerUserId !== filters.ownerUserId) return false
      if (filters?.courseId && row.courseId !== filters.courseId) return false
      const fileCourse = row.courseId ? courseMap.get(row.courseId) : undefined
      if (filters?.sameCourseForId) {
        if (!referenceCourse || !fileCourse || !areCoursesEquivalent(referenceCourse, fileCourse)) {
          return false
        }
      }
      const owner = userMap.get(row.ownerUserId)
      return canActorViewFile(
        actor,
        row,
        owner?.role,
        owner?.isLecturer,
        fileCourse,
        lecturerContext,
      )
    })
    .map((row) => {
      const course = row.courseId ? courseMap.get(row.courseId) : undefined
      const companyId = course?.companyId ?? row.companyId
      const owner = userMap.get(row.ownerUserId)
      return mapFileDto(
        actor,
        row,
        owner?.name ?? 'Unknown',
        owner?.avatarFileId ?? null,
        companyId ? (companyMap.get(companyId) ?? null) : null,
        course,
      )
    })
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
    .select({
      id: users.id,
      name: users.name,
      role: users.role,
      isLecturer: users.isLecturer,
      avatarFileId: users.avatarFileId,
    })
    .from(users)
    .where(eq(users.id, row.ownerUserId))
    .get()
  const fileCourse = row.courseId
    ? db
        .select({
          id: courses.id,
          courseCode: courses.courseCode,
          title: courses.title,
          companyId: courses.companyId,
          templateId: courses.templateId,
          lecturerId: courses.lecturerId,
          status: courses.status,
        })
        .from(courses)
        .where(eq(courses.id, row.courseId))
        .get()
    : undefined

  const lecturerContext =
    actor.role === 'lecturer'
      ? {
          blockedCompanyIds: new Set(
            db
              .select({ companyId: companyLecturerBlocks.companyId })
              .from(companyLecturerBlocks)
              .where(eq(companyLecturerBlocks.lecturerId, actor.id))
              .all()
              .map((b) => b.companyId),
          ),
          takenCourses: db
            .select({
              id: courses.id,
              courseCode: courses.courseCode,
              title: courses.title,
              companyId: courses.companyId,
              templateId: courses.templateId,
              lecturerId: courses.lecturerId,
              status: courses.status,
            })
            .from(courses)
            .where(
              and(
                eq(courses.lecturerId, actor.id),
                inArray(courses.status, ['assigned', 'completed']),
              ),
            )
            .all(),
        }
      : undefined

  if (!canActorViewFile(actor, row, owner?.role, owner?.isLecturer, fileCourse, lecturerContext)) {
    throw new DaoError(403, 'FORBIDDEN', 'You do not have permission to access this file')
  }

  const resolvedCompanyId = fileCourse?.companyId ?? row.companyId
  const companyName = resolvedCompanyId
    ? (db
        .select({ name: companies.name })
        .from(companies)
        .where(eq(companies.id, resolvedCompanyId))
        .get()?.name ?? null)
    : null

  return mapFileDto(
    actor,
    row,
    owner?.name ?? 'Unknown',
    owner?.avatarFileId ?? null,
    companyName,
    fileCourse,
  )
}

export function createFileRecord(
  actor: SessionActor,
  input: CreateFileRecordInput,
  db: AppDatabase = getDb().db,
): CreatedFileResult {
  if (actor.role === 'company' && input.category !== 'material' && input.category !== 'avatar') {
    throw new DaoError(
      403,
      'FORBIDDEN',
      'Companies can only upload course material or profile avatar files',
    )
  }

  const isMgmt = isManagementRole(actor.role)
  const ownerUserId = isMgmt && input.ownerUserId ? input.ownerUserId : actor.id

  return db.transaction(
    (tx) => {
      const owner = tx
        .select({
          id: users.id,
          name: users.name,
          role: users.role,
          companyId: users.companyId,
          avatarFileId: users.avatarFileId,
        })
        .from(users)
        .where(eq(users.id, ownerUserId))
        .get()
      if (!owner) {
        throw new DaoError(404, 'USER_NOT_FOUND', 'File owner does not exist')
      }

      const isAvatar = input.category === 'avatar'
      const targetCourseId = isAvatar ? null : (input.courseId ?? null)
      let resolvedCompanyId: string | null =
        actor.role === 'company' ? actor.companyId : (input.companyId ?? owner.companyId ?? null)
      let courseRef: CourseRef | undefined

      if (targetCourseId) {
        courseRef = tx
          .select({
            id: courses.id,
            courseCode: courses.courseCode,
            title: courses.title,
            companyId: courses.companyId,
            templateId: courses.templateId,
            lecturerId: courses.lecturerId,
            status: courses.status,
          })
          .from(courses)
          .where(eq(courses.id, targetCourseId))
          .get()
        if (!courseRef) {
          throw new DaoError(404, 'COURSE_NOT_FOUND', 'Linked course does not exist')
        }
        if (actor.role === 'company' && courseRef.companyId !== actor.companyId) {
          throw new DaoError(403, 'FORBIDDEN', 'Cannot attach file to another company course')
        }
        if (actor.role === 'lecturer' && courseRef.lecturerId !== actor.id) {
          throw new DaoError(403, 'FORBIDDEN', 'Cannot attach file to an unassigned course')
        }
        resolvedCompanyId = courseRef.companyId
      }

      const replacedStoredNames: string[] = []
      if (isAvatar) {
        const previousAvatars = tx
          .select()
          .from(files)
          .where(and(eq(files.ownerUserId, ownerUserId), eq(files.category, 'avatar')))
          .all()
        for (const prev of previousAvatars) {
          replacedStoredNames.push(prev.storedName)
          tx.delete(files).where(eq(files.id, prev.id)).run()
        }
      }

      const id = input.id ?? randomUUID()
      const nowIso = nowUtcIso()
      const row = tx
        .insert(files)
        .values({
          id,
          ownerUserId,
          companyId: resolvedCompanyId,
          courseId: targetCourseId,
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

      if (isAvatar) {
        tx.update(users)
          .set({ avatarFileId: id, updatedAt: nowIso })
          .where(eq(users.id, ownerUserId))
          .run()
        if (owner.role === 'company' && owner.companyId) {
          tx.update(companies)
            .set({ logoFileId: id, updatedAt: nowIso })
            .where(eq(companies.id, owner.companyId))
            .run()
        }
      }

      insertAuditLogInTx(tx, {
        actor,
        action: isAvatar ? 'user.avatar_updated' : 'file.uploaded',
        entityType: 'file',
        entityId: id,
        summary: `Uploaded ${input.category} file "${row.originalName}"`,
        details: { category: input.category, sizeBytes: row.sizeBytes, courseId: row.courseId },
        nowIso,
      })

      const companyName = resolvedCompanyId
        ? (tx
            .select({ name: companies.name })
            .from(companies)
            .where(eq(companies.id, resolvedCompanyId))
            .get()?.name ?? null)
        : null

      return {
        ...mapFileDto(
          actor,
          row,
          owner.name,
          isAvatar ? id : (owner.avatarFileId ?? null),
          companyName,
          courseRef,
        ),
        ...(replacedStoredNames.length > 0 ? { replacedStoredNames } : {}),
      }
    },
    { behavior: 'immediate' },
  )
}

export function updateFileRecord(
  actor: SessionActor,
  fileId: string,
  input: UpdateFileMetadataInput,
  db: AppDatabase = getDb().db,
): FileDto {
  return db.transaction(
    (tx) => {
      const existing = tx.select().from(files).where(eq(files.id, fileId)).get()
      if (!existing) {
        throw new DaoError(404, 'FILE_NOT_FOUND', 'File not found')
      }
      if (!canActorDeleteFile(actor, existing)) {
        throw new DaoError(403, 'FORBIDDEN', 'You can only update your own files')
      }

      if (input.category !== undefined) {
        if (existing.category === 'avatar') {
          throw new DaoError(
            400,
            'INVALID_CATEGORY_CHANGE',
            'Avatar files cannot be reclassified to another category',
          )
        }
        if (actor.role === 'company' && input.category !== 'material') {
          throw new DaoError(
            403,
            'FORBIDDEN',
            'Companies can only classify files as course material',
          )
        }
      }

      const nextCategory: FileCategory = input.category ?? existing.category
      const nextLabel = input.label !== undefined ? input.label.trim() : existing.label
      const nextCourseId =
        existing.category === 'avatar'
          ? null
          : input.courseId !== undefined
            ? input.courseId
            : existing.courseId
      let nextCompanyId = existing.companyId
      let courseRef: CourseRef | undefined

      if (nextCourseId) {
        courseRef = tx
          .select({
            id: courses.id,
            courseCode: courses.courseCode,
            title: courses.title,
            companyId: courses.companyId,
            templateId: courses.templateId,
            lecturerId: courses.lecturerId,
            status: courses.status,
          })
          .from(courses)
          .where(eq(courses.id, nextCourseId))
          .get()
        if (!courseRef) {
          throw new DaoError(404, 'COURSE_NOT_FOUND', 'Linked course does not exist')
        }
        if (actor.role === 'company' && courseRef.companyId !== actor.companyId) {
          throw new DaoError(403, 'FORBIDDEN', 'Cannot attach file to another company course')
        }
        if (actor.role === 'lecturer' && courseRef.lecturerId !== actor.id) {
          throw new DaoError(403, 'FORBIDDEN', 'Cannot attach file to an unassigned course')
        }
        nextCompanyId = courseRef.companyId
      }

      const updated = tx
        .update(files)
        .set({
          label: nextLabel,
          category: nextCategory,
          courseId: nextCourseId,
          companyId: nextCompanyId,
        })
        .where(eq(files.id, fileId))
        .returning()
        .get()

      if (!updated) {
        throw new DaoError(500, 'FILE_UPDATE_FAILED', 'Failed to update file metadata')
      }

      insertAuditLogInTx(tx, {
        actor,
        action: 'file.updated',
        entityType: 'file',
        entityId: fileId,
        summary: `Updated metadata for file "${updated.originalName}"`,
        details: {
          label: updated.label,
          category: updated.category,
          courseId: updated.courseId,
        },
        nowIso: nowUtcIso(),
      })

      const owner = tx
        .select({ name: users.name, avatarFileId: users.avatarFileId })
        .from(users)
        .where(eq(users.id, updated.ownerUserId))
        .get()
      const companyName = nextCompanyId
        ? (tx
            .select({ name: companies.name })
            .from(companies)
            .where(eq(companies.id, nextCompanyId))
            .get()?.name ?? null)
        : null

      return mapFileDto(
        actor,
        updated,
        owner?.name ?? 'Unknown',
        owner?.avatarFileId ?? null,
        companyName,
        courseRef,
      )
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
      if (!canActorDeleteFile(actor, existing)) {
        throw new DaoError(403, 'FORBIDDEN', 'You can only delete your own files')
      }

      tx.update(users).set({ avatarFileId: null }).where(eq(users.avatarFileId, fileId)).run()
      tx.update(companies).set({ logoFileId: null }).where(eq(companies.logoFileId, fileId)).run()
      tx.update(invoices).set({ fileId: null }).where(eq(invoices.fileId, fileId)).run()

      const deleted = tx.delete(files).where(eq(files.id, fileId)).returning().get()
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
