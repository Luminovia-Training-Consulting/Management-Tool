import { randomUUID } from 'node:crypto'
import { and, desc, eq, inArray } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, courses, courseTemplates, files, invoices, users } from '../db/schema'
import type { FileRow } from '../db/schema'
import { isLecturerRole, isManagementRole } from '../../shared/schemas/common'
import type { FileCategory } from '../../shared/schemas/common'
import type { UpdateFileMetadataInput } from '../../shared/schemas/settings'
import { nowUtcIso } from '../../shared/utils/dates'
import {
  buildCanonicalStoredPath,
  relocateStoredFile,
  resolveFilesDir as resolveDefaultFilesDir,
} from '../utils/file-storage'
import { DaoError, insertAuditLogInTx } from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'
import {
  areCoursesEquivalent,
  canActorDeleteFile,
  canActorViewFile,
  COURSE_REF_COLUMNS,
  loadCompanyAffiliatedLecturerIds,
  loadLecturerFileContext,
  notifyMaterialChangeInTx,
  resolveLinkedRefsInTx,
} from './file-access.dao'
import type { CourseRef, TemplateRef } from './file-access.dao'

export { areCoursesEquivalent } from './file-access.dao'

const getCompanyName = (q: DbOrTx, id: string | null): string | null =>
  id
    ? (q.select({ name: companies.name }).from(companies).where(eq(companies.id, id)).get()?.name ??
      null)
    : null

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
  templateId: string | null
  templateTitle: string | null
  category: FileCategory
  label: string
  originalName: string
  storedName: string
  mimeType: string
  sizeBytes: number
  canDelete: boolean
  isLinkedToInvoice?: boolean
  createdAt: string
}

export interface CreateFileRecordInput {
  id?: string
  ownerUserId?: string
  companyId?: string | null
  courseId?: string | null
  templateId?: string | null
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
  templateId?: string
  sameCourseForId?: string
}

export interface UploadStorageTarget {
  ownerUserId: string
  isLecturerOwner: boolean
  companyId: string | null
}

function mapFileDto(
  actor: SessionActor,
  row: FileRow,
  ownerName: string,
  ownerAvatarFileId: string | null,
  companyName: string | null,
  course: CourseRef | undefined,
  template: TemplateRef | undefined,
  isLinkedToInvoice = false,
  ownerRoleForDelete?: string,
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
    templateId: row.templateId,
    templateTitle: template?.title ?? null,
    category: row.category,
    label: row.label,
    originalName: row.originalName,
    storedName: row.storedName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    canDelete:
      canActorDeleteFile(actor, row, ownerRoleForDelete) &&
      (actor.role === 'admin' || !isLinkedToInvoice),
    isLinkedToInvoice,
    createdAt: row.createdAt,
  }
}

export function resolveUploadStorageTarget(
  actor: SessionActor,
  input: {
    category: FileCategory
    ownerUserId?: string
    companyId?: string | null
    courseId?: string | null
    templateId?: string | null
  },
  db: AppDatabase = getDb().db,
): UploadStorageTarget {
  const isMgmt = isManagementRole(actor.role)
  const ownerUserId = isMgmt && input.ownerUserId ? input.ownerUserId : actor.id
  const owner = db
    .select({
      id: users.id,
      role: users.role,
      isLecturer: users.isLecturer,
      companyId: users.companyId,
    })
    .from(users)
    .where(eq(users.id, ownerUserId))
    .get()
  if (!owner) throw new DaoError(404, 'USER_NOT_FOUND', 'File owner does not exist')
  if (actor.role === 'manager' && owner.id !== actor.id && isManagementRole(owner.role)) {
    throw new DaoError(
      403,
      'FORBIDDEN',
      'Managers cannot upload files on behalf of admin or manager accounts',
    )
  }

  let companyId: string | null =
    actor.role === 'company' ? actor.companyId : (input.companyId ?? owner.companyId ?? null)
  if (input.courseId && input.category === 'material') {
    const course = db
      .select({ companyId: courses.companyId })
      .from(courses)
      .where(eq(courses.id, input.courseId))
      .get()
    if (course) companyId = course.companyId
  } else if (input.templateId && input.category === 'material') {
    const tpl = db
      .select({ companyId: courseTemplates.companyId })
      .from(courseTemplates)
      .where(eq(courseTemplates.id, input.templateId))
      .get()
    if (tpl) companyId = tpl.companyId
  }
  return {
    ownerUserId: owner.id,
    isLecturerOwner: isLecturerRole(owner.role) || Boolean(owner.isLecturer),
    companyId,
  }
}

const FILE_WITH = {
  owner: {
    columns: {
      id: true,
      name: true,
      role: true,
      isLecturer: true,
      isActive: true,
      avatarFileId: true,
    },
  },
  company: { columns: { id: true, name: true } },
  course: {
    columns: {
      id: true,
      courseCode: true,
      title: true,
      companyId: true,
      templateId: true,
      lecturerId: true,
      status: true,
      archivedAt: true,
    },
  },
  template: { columns: { id: true, title: true, companyId: true } },
} as const

export function listFiles(
  actor: SessionActor,
  filters?: FileFilters,
  db: AppDatabase = getDb().db,
): FileDto[] {
  const conditions = []
  if (filters?.category) conditions.push(eq(files.category, filters.category))
  if (filters?.ownerUserId) conditions.push(eq(files.ownerUserId, filters.ownerUserId))
  if (filters?.templateId) conditions.push(eq(files.templateId, filters.templateId))

  const allRows = db.query.files
    .findMany({
      where: conditions.length > 0 ? and(...conditions) : undefined,
      orderBy: [desc(files.createdAt)],
      with: FILE_WITH,
    })
    .sync()
  if (allRows.length === 0) return []

  const lecturerContext = isLecturerRole(actor.role)
    ? loadLecturerFileContext(db, actor.id)
    : undefined
  const companyAffiliatedIds =
    actor.role === 'company' && actor.companyId
      ? loadCompanyAffiliatedLecturerIds(db, actor.companyId)
      : undefined

  const extraCourseIds = [filters?.courseId, filters?.sameCourseForId].filter((id): id is string =>
    Boolean(id),
  )
  const extraCourses = new Map(
    extraCourseIds.length > 0
      ? db
          .select(COURSE_REF_COLUMNS)
          .from(courses)
          .where(inArray(courses.id, extraCourseIds))
          .all()
          .map((c) => [c.id, c])
      : [],
  )
  const referenceCourse = filters?.sameCourseForId
    ? extraCourses.get(filters.sameCourseForId)
    : undefined
  const filteredCourse = filters?.courseId ? extraCourses.get(filters.courseId) : undefined

  const extraCompanyIds = [
    ...new Set(
      allRows
        .map((r) => r.course?.companyId ?? r.template?.companyId ?? r.companyId)
        .filter((id): id is string => Boolean(id)),
    ),
  ]
  const companyMap = new Map(
    extraCompanyIds.length > 0
      ? db
          .select({ id: companies.id, name: companies.name })
          .from(companies)
          .where(inArray(companies.id, extraCompanyIds))
          .all()
          .map((c) => [c.id, c.name])
      : [],
  )

  const invoiceFileIds = allRows.filter((r) => r.category === 'invoice').map((r) => r.id)
  const linkedInvoiceFileIds = new Set(
    invoiceFileIds.length > 0
      ? db
          .select({ fileId: invoices.fileId })
          .from(invoices)
          .where(inArray(invoices.fileId, invoiceFileIds))
          .all()
          .map((i) => i.fileId)
          .filter((id): id is string => Boolean(id))
      : [],
  )

  return allRows
    .filter((row) => {
      const fileCourse = row.course ?? undefined
      const fileTemplate = row.template ?? undefined
      if (filters?.courseId) {
        const directMatch = row.courseId === filters.courseId
        const inheritedTemplateMatch =
          Boolean(filteredCourse?.templateId) &&
          row.category === 'material' &&
          !row.courseId &&
          row.templateId === filteredCourse?.templateId
        if (!directMatch && !inheritedTemplateMatch) return false
      }
      if (filters?.sameCourseForId) {
        const directEquiv =
          Boolean(referenceCourse && fileCourse) &&
          areCoursesEquivalent(referenceCourse!, fileCourse!)
        const tplEquiv =
          Boolean(referenceCourse?.templateId) &&
          row.category === 'material' &&
          !row.courseId &&
          row.templateId === referenceCourse?.templateId
        if (!directEquiv && !tplEquiv) return false
      }
      if (
        !isManagementRole(actor.role) &&
        row.category === 'avatar' &&
        row.ownerUserId !== actor.id
      ) {
        return false
      }
      return canActorViewFile(
        actor,
        row,
        row.owner?.role,
        row.owner?.isLecturer,
        fileCourse,
        fileTemplate,
        lecturerContext,
        row.owner?.isActive,
        companyAffiliatedIds,
      )
    })
    .map((row) => {
      const resolvedCompanyId = row.course?.companyId ?? row.template?.companyId ?? row.companyId
      return mapFileDto(
        actor,
        row,
        row.owner?.name ?? 'Unknown',
        row.owner?.avatarFileId ?? null,
        resolvedCompanyId ? (companyMap.get(resolvedCompanyId) ?? row.company?.name ?? null) : null,
        row.course ?? undefined,
        row.template ?? undefined,
        linkedInvoiceFileIds.has(row.id),
        row.owner?.role,
      )
    })
}

export function getFileRecordById(
  actor: SessionActor,
  fileId: string,
  db: AppDatabase = getDb().db,
): FileDto {
  const row = db.query.files.findFirst({ where: eq(files.id, fileId), with: FILE_WITH }).sync()
  if (!row) throw new DaoError(404, 'FILE_NOT_FOUND', 'File not found')

  const lecturerContext = isLecturerRole(actor.role)
    ? loadLecturerFileContext(db, actor.id)
    : undefined
  const companyAffiliatedIds =
    actor.role === 'company' && actor.companyId
      ? loadCompanyAffiliatedLecturerIds(db, actor.companyId)
      : undefined
  if (
    !canActorViewFile(
      actor,
      row,
      row.owner?.role,
      row.owner?.isLecturer,
      row.course ?? undefined,
      row.template ?? undefined,
      lecturerContext,
      row.owner?.isActive,
      companyAffiliatedIds,
    )
  ) {
    throw new DaoError(403, 'FORBIDDEN', 'You do not have permission to access this file')
  }
  const isLinkedToInvoice =
    row.category === 'invoice' &&
    Boolean(db.select({ id: invoices.id }).from(invoices).where(eq(invoices.fileId, row.id)).get())
  const resolvedCompanyId = row.course?.companyId ?? row.template?.companyId ?? row.companyId
  return mapFileDto(
    actor,
    row,
    row.owner?.name ?? 'Unknown',
    row.owner?.avatarFileId ?? null,
    getCompanyName(db, resolvedCompanyId),
    row.course ?? undefined,
    row.template ?? undefined,
    isLinkedToInvoice,
    row.owner?.role,
  )
}

export function getEmailAttachmentFilesByIds(
  ids: readonly string[],
  db: AppDatabase = getDb().db,
): Map<string, { id: string; storedName: string; originalName: string; mimeType: string }> {
  const uniqueIds = [...new Set(ids.map((id) => id.trim()).filter(Boolean))]
  if (uniqueIds.length === 0) return new Map()
  return new Map(
    db
      .select({
        id: files.id,
        storedName: files.storedName,
        originalName: files.originalName,
        mimeType: files.mimeType,
      })
      .from(files)
      .where(inArray(files.id, uniqueIds))
      .all()
      .map((r) => [r.id, r]),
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
  const ownerUserId =
    isManagementRole(actor.role) && input.ownerUserId ? input.ownerUserId : actor.id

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
      if (!owner) throw new DaoError(404, 'USER_NOT_FOUND', 'File owner does not exist')
      if (actor.role === 'manager' && owner.id !== actor.id && isManagementRole(owner.role)) {
        throw new DaoError(
          403,
          'FORBIDDEN',
          'Managers cannot upload files on behalf of admins or peer managers',
        )
      }
      if (
        owner.role === 'company' &&
        input.category !== 'material' &&
        input.category !== 'avatar'
      ) {
        throw new DaoError(
          400,
          'INVALID_FILE_CATEGORY',
          'Company accounts can only own course material or avatar files',
        )
      }

      const isAvatar = input.category === 'avatar'
      const targetCourseId = isAvatar ? null : (input.courseId ?? null)
      const targetTemplateId = isAvatar ? null : (input.templateId ?? null)
      const baseCompanyId =
        actor.role === 'company' ? actor.companyId : (input.companyId ?? owner.companyId ?? null)
      const { courseRef, templateRef, resolvedCompanyId } = resolveLinkedRefsInTx(tx, actor, {
        templateId: targetTemplateId,
        courseId: targetCourseId,
        category: input.category,
        baseCompanyId,
        checkTemplateRole: true,
      })

      const replacedAvatars = isAvatar
        ? tx
            .delete(files)
            .where(and(eq(files.ownerUserId, ownerUserId), eq(files.category, 'avatar')))
            .returning({ id: files.id, storedName: files.storedName })
            .all()
        : []
      const replacedStoredNames = replacedAvatars.map((p) => p.storedName)
      if (replacedAvatars.length > 0) {
        const replacedIds = replacedAvatars.map((p) => p.id)
        tx.update(companies)
          .set({ logoFileId: null })
          .where(inArray(companies.logoFileId, replacedIds))
          .run()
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
          templateId: targetTemplateId,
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
      if (!row) throw new DaoError(500, 'FILE_INSERT_FAILED', 'Failed to store file metadata')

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
      } else if (input.category === 'material' && (courseRef || templateRef)) {
        notifyMaterialChangeInTx(
          tx,
          actor,
          'uploaded',
          row.originalName,
          courseRef,
          templateRef,
          resolvedCompanyId,
          nowIso,
        )
      }

      insertAuditLogInTx(tx, {
        actor,
        action: isAvatar ? 'user.avatar_updated' : 'file.uploaded',
        entityType: 'file',
        entityId: id,
        summary: `Uploaded ${input.category} file "${row.originalName}"`,
        details: {
          category: input.category,
          sizeBytes: row.sizeBytes,
          courseId: row.courseId,
          templateId: row.templateId,
        },
        nowIso,
      })

      return {
        ...mapFileDto(
          actor,
          row,
          owner.name,
          isAvatar ? id : (owner.avatarFileId ?? null),
          getCompanyName(tx, resolvedCompanyId),
          courseRef,
          templateRef,
          false,
          owner.role,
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
  filesDir?: string,
): FileDto {
  let previousState: {
    label: string
    category: FileCategory
    courseId: string | null
    templateId: string | null
    companyId: string | null
    storedName: string
  } | null = null
  let targetStoredName = ''
  let needsRelocate = false
  const recordUpdateEffects = (
    tx: DbOrTx,
    meta: {
      originalName: string
      courseRef: CourseRef | undefined
      templateRef: TemplateRef | undefined
      nextCompanyId: string | null
      nextCategory: FileCategory
      nextLabel: string
      nextCourseId: string | null
      nextTemplateId: string | null
      nowIso: string
    },
  ) => {
    if (meta.nextCategory === 'material' && (meta.courseRef || meta.templateRef)) {
      notifyMaterialChangeInTx(
        tx,
        actor,
        'updated',
        meta.originalName,
        meta.courseRef,
        meta.templateRef,
        meta.nextCompanyId,
        meta.nowIso,
      )
    }
    insertAuditLogInTx(tx, {
      actor,
      action: 'file.updated',
      entityType: 'file',
      entityId: fileId,
      summary: `Updated metadata for file "${meta.originalName}"`,
      details: {
        label: meta.nextLabel,
        category: meta.nextCategory,
        courseId: meta.nextCourseId,
        templateId: meta.nextTemplateId,
      },
      nowIso: meta.nowIso,
    })
  }
  let postRelocateMeta: Parameters<typeof recordUpdateEffects>[1] | null = null
  const dto = db.transaction(
    (tx) => {
      const existing = tx.select().from(files).where(eq(files.id, fileId)).get()
      if (!existing) throw new DaoError(404, 'FILE_NOT_FOUND', 'File not found')
      const owner = tx
        .select({
          name: users.name,
          role: users.role,
          companyId: users.companyId,
          isLecturer: users.isLecturer,
          avatarFileId: users.avatarFileId,
        })
        .from(users)
        .where(eq(users.id, existing.ownerUserId))
        .get()
      if (!canActorDeleteFile(actor, existing, owner?.role)) {
        throw new DaoError(403, 'FORBIDDEN', 'You can only update your own files')
      }
      const linkedInvoice = tx
        .select({ id: invoices.id })
        .from(invoices)
        .where(eq(invoices.fileId, fileId))
        .get()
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
        if (owner?.role === 'company' && input.category !== 'material') {
          throw new DaoError(
            400,
            'INVALID_FILE_CATEGORY',
            'Company accounts can only own course material files',
          )
        }
        if (
          actor.role === 'manager' &&
          existing.ownerUserId !== actor.id &&
          ((existing.category === 'material' && input.category !== 'material') ||
            (existing.category !== 'material' && input.category === 'material'))
        ) {
          throw new DaoError(
            403,
            'FORBIDDEN',
            'Managers cannot reclassify another user’s files between private and material categories',
          )
        }
        if (input.category !== existing.category && linkedInvoice) {
          throw new DaoError(
            409,
            'FILE_ATTACHED_TO_INVOICE',
            'Invoice-linked files cannot be reclassified',
          )
        }
      }
      if (
        (input.courseId !== undefined && input.courseId !== existing.courseId) ||
        (input.templateId !== undefined && input.templateId !== existing.templateId)
      ) {
        if (linkedInvoice) {
          throw new DaoError(
            409,
            'FILE_ATTACHED_TO_INVOICE',
            'Invoice-linked files cannot be reassigned to another course or template',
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
      const nextTemplateId =
        existing.category === 'avatar'
          ? null
          : input.templateId !== undefined
            ? input.templateId
            : existing.templateId
      const unlinkedBoth =
        !nextCourseId &&
        !nextTemplateId &&
        (Boolean(existing.courseId) || Boolean(existing.templateId))
      const baseCompanyId =
        actor.role === 'company'
          ? actor.companyId
          : unlinkedBoth || nextCategory !== 'material'
            ? (owner?.companyId ?? null)
            : existing.companyId
      const {
        courseRef,
        templateRef,
        resolvedCompanyId: nextCompanyId,
      } = resolveLinkedRefsInTx(tx, actor, {
        templateId: nextTemplateId,
        courseId: nextCourseId,
        category: nextCategory,
        baseCompanyId,
        checkTemplateRole: input.templateId !== undefined,
      })

      previousState = {
        label: existing.label,
        category: existing.category,
        courseId: existing.courseId,
        templateId: existing.templateId,
        companyId: existing.companyId,
        storedName: existing.storedName,
      }
      targetStoredName = buildCanonicalStoredPath({
        ownerUserId: existing.ownerUserId,
        isLecturerOwner: isLecturerRole(owner?.role) || Boolean(owner?.isLecturer),
        companyId: nextCompanyId,
        category: nextCategory,
        fileName: existing.storedName,
      })
      needsRelocate = Boolean(
        previousState.storedName &&
        targetStoredName &&
        previousState.storedName !== targetStoredName,
      )

      const nowIso = nowUtcIso()
      const updated = tx
        .update(files)
        .set({
          label: nextLabel,
          category: nextCategory,
          courseId: nextCourseId,
          templateId: nextTemplateId,
          companyId: nextCompanyId,
          storedName: targetStoredName,
        })
        .where(eq(files.id, fileId))
        .returning()
        .get()
      if (!updated) throw new DaoError(500, 'FILE_UPDATE_FAILED', 'Failed to update file metadata')

      const meta = {
        originalName: updated.originalName,
        courseRef,
        templateRef,
        nextCompanyId,
        nextCategory: updated.category,
        nextLabel: updated.label,
        nextCourseId: updated.courseId,
        nextTemplateId: updated.templateId,
        nowIso,
      }
      if (needsRelocate) postRelocateMeta = meta
      else recordUpdateEffects(tx, meta)

      return mapFileDto(
        actor,
        updated,
        owner?.name ?? 'Unknown',
        owner?.avatarFileId ?? null,
        getCompanyName(tx, nextCompanyId),
        courseRef,
        templateRef,
        Boolean(linkedInvoice),
        owner?.role,
      )
    },
    { behavior: 'immediate' },
  )

  const prev = previousState as {
    label: string
    category: FileCategory
    courseId: string | null
    templateId: string | null
    companyId: string | null
    storedName: string
  } | null
  if (needsRelocate && prev) {
    const moved = relocateStoredFile(
      filesDir || resolveDefaultFilesDir(),
      prev.storedName,
      targetStoredName,
    )
    if (!moved) {
      db.transaction(
        (tx) => {
          tx.update(files).set(prev).where(eq(files.id, fileId)).run()
        },
        { behavior: 'immediate' },
      )
      throw new DaoError(500, 'FILE_RELOCATE_FAILED', 'Failed to relocate file on disk')
    }
    if (postRelocateMeta) {
      const meta = postRelocateMeta
      db.transaction((tx) => recordUpdateEffects(tx, meta), { behavior: 'immediate' })
    }
  }
  return dto
}

export function deleteFileRecord(
  actor: SessionActor,
  fileId: string,
  db: AppDatabase = getDb().db,
): FileRow {
  return db.transaction(
    (tx) => {
      const existing = tx.select().from(files).where(eq(files.id, fileId)).get()
      if (!existing) throw new DaoError(404, 'FILE_NOT_FOUND', 'File not found')
      const owner = tx
        .select({ role: users.role })
        .from(users)
        .where(eq(users.id, existing.ownerUserId))
        .get()
      if (!canActorDeleteFile(actor, existing, owner?.role)) {
        throw new DaoError(403, 'FORBIDDEN', 'You can only delete your own files')
      }
      if (actor.role !== 'admin') {
        const linkedInvoice = tx
          .select({ id: invoices.id })
          .from(invoices)
          .where(eq(invoices.fileId, fileId))
          .get()
        if (linkedInvoice) {
          throw new DaoError(
            409,
            'FILE_ATTACHED_TO_INVOICE',
            'Files attached to an invoice cannot be deleted directly',
          )
        }
      }

      const courseRef = existing.courseId
        ? tx.select(COURSE_REF_COLUMNS).from(courses).where(eq(courses.id, existing.courseId)).get()
        : undefined
      const templateRef = existing.templateId
        ? tx
            .select({
              id: courseTemplates.id,
              title: courseTemplates.title,
              companyId: courseTemplates.companyId,
            })
            .from(courseTemplates)
            .where(eq(courseTemplates.id, existing.templateId))
            .get()
        : undefined

      tx.update(users).set({ avatarFileId: null }).where(eq(users.avatarFileId, fileId)).run()
      tx.update(companies).set({ logoFileId: null }).where(eq(companies.logoFileId, fileId)).run()
      tx.update(invoices).set({ fileId: null }).where(eq(invoices.fileId, fileId)).run()

      const deleted = tx.delete(files).where(eq(files.id, fileId)).returning().get()
      if (!deleted) throw new DaoError(404, 'FILE_NOT_FOUND', 'File not found')

      const nowIso = nowUtcIso()
      if (deleted.category === 'material' && (courseRef || templateRef)) {
        notifyMaterialChangeInTx(
          tx,
          actor,
          'deleted',
          deleted.originalName,
          courseRef,
          templateRef,
          deleted.companyId,
          nowIso,
        )
      }

      insertAuditLogInTx(tx, {
        actor,
        action: 'file.deleted',
        entityType: 'file',
        entityId: fileId,
        summary: `Deleted ${deleted.category} file "${deleted.originalName}"`,
        details: { storedName: deleted.storedName },
        nowIso,
      })
      return deleted
    },
    { behavior: 'immediate' },
  )
}
