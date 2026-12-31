import { randomUUID } from 'node:crypto'
import { and, desc, eq, inArray } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import {
  companies,
  companyLecturerBlocks,
  courses,
  courseTemplates,
  files,
  invoices,
  users,
} from '../db/schema'
import type { FileRow } from '../db/schema'
import { isManagementRole } from '../../shared/schemas/common'
import type { FileCategory } from '../../shared/schemas/common'
import type { UpdateFileMetadataInput } from '../../shared/schemas/settings'
import { nowUtcIso } from '../../shared/utils/dates'
import { buildCanonicalStoredPath, relocateStoredFile } from '../utils/file-storage'
import {
  DaoError,
  enqueueEmailsInTx,
  getActiveManagementEmailsInTx,
  insertAuditLogInTx,
} from './audit.dao'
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
  templateId: string | null
  templateTitle: string | null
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

interface CourseRef {
  id: string
  courseCode: string
  title: string
  companyId: string
  templateId: string | null
  lecturerId: string | null
  status: string
}

interface TemplateRef {
  id: string
  title: string
  companyId: string
}

const COURSE_REF_COLUMNS = {
  id: courses.id,
  courseCode: courses.courseCode,
  title: courses.title,
  companyId: courses.companyId,
  templateId: courses.templateId,
  lecturerId: courses.lecturerId,
  status: courses.status,
}

function loadLecturerFileContext(
  db: AppDatabase,
  userId: string,
  preloadedCourses?: CourseRef[],
): { blockedCompanyIds: Set<string>; takenCourses: CourseRef[] } {
  const blockedCompanyIds = new Set(
    db
      .select({ companyId: companyLecturerBlocks.companyId })
      .from(companyLecturerBlocks)
      .where(eq(companyLecturerBlocks.lecturerId, userId))
      .all()
      .map((b) => b.companyId),
  )
  const takenCourses = preloadedCourses
    ? preloadedCourses.filter(
        (c) => c.lecturerId === userId && (c.status === 'assigned' || c.status === 'completed'),
      )
    : db
        .select(COURSE_REF_COLUMNS)
        .from(courses)
        .where(
          and(eq(courses.lecturerId, userId), inArray(courses.status, ['assigned', 'completed'])),
        )
        .all()
  return { blockedCompanyIds, takenCourses }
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
  fileTemplate: TemplateRef | undefined,
  lecturerContext?: { blockedCompanyIds: Set<string>; takenCourses: CourseRef[] },
): boolean {
  if (isManagementRole(actor.role)) return true
  if (row.category === 'avatar') return true

  if (actor.role === 'lecturer') {
    if (row.ownerUserId === actor.id) return true
    if (row.category === 'material' && lecturerContext) {
      if (row.courseId && fileCourse) {
        if (lecturerContext.blockedCompanyIds.has(fileCourse.companyId)) return false
        return lecturerContext.takenCourses.some((mine) => areCoursesEquivalent(mine, fileCourse))
      }
      if (row.templateId && fileTemplate) {
        if (lecturerContext.blockedCompanyIds.has(fileTemplate.companyId)) return false
        return lecturerContext.takenCourses.some((mine) => mine.templateId === row.templateId)
      }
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
    if (row.courseId) return fileCourse?.companyId === actor.companyId
    if (row.templateId) return fileTemplate?.companyId === actor.companyId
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
  template: TemplateRef | undefined,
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
    canDelete: canActorDeleteFile(actor, row),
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

  let companyId: string | null =
    actor.role === 'company' ? actor.companyId : (input.companyId ?? owner.companyId ?? null)
  if (input.courseId && input.category !== 'avatar') {
    const course = db
      .select({ companyId: courses.companyId })
      .from(courses)
      .where(eq(courses.id, input.courseId))
      .get()
    if (course) companyId = course.companyId
  } else if (input.templateId && input.category !== 'avatar') {
    const tpl = db
      .select({ companyId: courseTemplates.companyId })
      .from(courseTemplates)
      .where(eq(courseTemplates.id, input.templateId))
      .get()
    if (tpl) companyId = tpl.companyId
  }
  return {
    ownerUserId: owner.id,
    isLecturerOwner: owner.role === 'lecturer' || Boolean(owner.isLecturer),
    companyId,
  }
}

function notifyMaterialChangeInTx(
  tx: Parameters<Parameters<AppDatabase['transaction']>[0]>[0],
  actor: SessionActor,
  action: 'uploaded' | 'deleted',
  fileName: string,
  course: CourseRef | undefined,
  companyId: string | null,
  nowIso: string,
): void {
  if (!course && !companyId) return
  const recipients: string[] = []
  if (actor.role === 'lecturer') {
    recipients.push(...getActiveManagementEmailsInTx(tx))
    if (companyId) {
      const comp = tx
        .select({ contactEmail: companies.contactEmail })
        .from(companies)
        .where(eq(companies.id, companyId))
        .get()
      if (comp) recipients.push(comp.contactEmail)
    }
  } else if (course?.lecturerId) {
    const lec = tx
      .select({ email: users.email, isActive: users.isActive })
      .from(users)
      .where(eq(users.id, course.lecturerId))
      .get()
    if (lec?.isActive) recipients.push(lec.email)
  }
  if (recipients.length === 0) return
  const verb = action === 'uploaded' ? 'hinterlegt' : 'entfernt'
  const subjectPrefix = action === 'uploaded' ? 'Neue Kursunterlage' : 'Kursunterlage entfernt'
  const scopeLabel = course ? `${course.title} (${course.courseCode})` : 'Kursvorlage'
  enqueueEmailsInTx(
    tx,
    recipients,
    `[Luminovia] ${subjectPrefix}: ${scopeLabel}`,
    `Die Unterlage "${fileName}" wurde von ${actor.name} für ${scopeLabel} ${verb}.`,
    undefined,
    nowIso,
    { category: 'course', link: '/materials' },
  )
}

export function listFiles(
  actor: SessionActor,
  filters?: FileFilters,
  db: AppDatabase = getDb().db,
): FileDto[] {
  const conditions = []
  if (filters?.category) conditions.push(eq(files.category, filters.category))
  if (filters?.ownerUserId) conditions.push(eq(files.ownerUserId, filters.ownerUserId))
  if (filters?.templateId) conditions.push(eq(files.templateId, filters.templateId))

  const allRows =
    conditions.length > 0
      ? db
          .select()
          .from(files)
          .where(and(...conditions))
          .orderBy(desc(files.createdAt))
          .all()
      : db.select().from(files).orderBy(desc(files.createdAt)).all()
  if (allRows.length === 0) return []

  const ownerIds = [...new Set(allRows.map((r) => r.ownerUserId))]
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
      .where(inArray(users.id, ownerIds))
      .all()
      .map((u) => [u.id, u]),
  )

  const courseIdsNeeded = [
    ...new Set(
      [
        ...allRows.map((r) => r.courseId),
        filters?.courseId ?? null,
        filters?.sameCourseForId ?? null,
      ].filter((id): id is string => Boolean(id)),
    ),
  ]
  const needAllCoursesForLecturer = actor.role === 'lecturer'
  const loadedCourses = needAllCoursesForLecturer
    ? db.select(COURSE_REF_COLUMNS).from(courses).all()
    : courseIdsNeeded.length > 0
      ? db
          .select(COURSE_REF_COLUMNS)
          .from(courses)
          .where(inArray(courses.id, courseIdsNeeded))
          .all()
      : []
  const courseMap = new Map(loadedCourses.map((c) => [c.id, c]))

  const templateIdsNeeded = [
    ...new Set(
      [...allRows.map((r) => r.templateId), ...loadedCourses.map((c) => c.templateId)].filter(
        (id): id is string => Boolean(id),
      ),
    ),
  ]
  const templateMap = new Map(
    templateIdsNeeded.length > 0
      ? db
          .select({
            id: courseTemplates.id,
            title: courseTemplates.title,
            companyId: courseTemplates.companyId,
          })
          .from(courseTemplates)
          .where(inArray(courseTemplates.id, templateIdsNeeded))
          .all()
          .map((t) => [t.id, t])
      : [],
  )

  const companyIdsNeeded = [
    ...new Set(
      [
        ...allRows.map((r) => r.companyId),
        ...loadedCourses.map((c) => c.companyId),
        ...[...templateMap.values()].map((t) => t.companyId),
      ].filter((id): id is string => Boolean(id)),
    ),
  ]
  const companyMap = new Map(
    companyIdsNeeded.length > 0
      ? db
          .select({ id: companies.id, name: companies.name })
          .from(companies)
          .where(inArray(companies.id, companyIdsNeeded))
          .all()
          .map((c) => [c.id, c.name])
      : [],
  )

  const lecturerContext =
    actor.role === 'lecturer' ? loadLecturerFileContext(db, actor.id, loadedCourses) : undefined

  const referenceCourse = filters?.sameCourseForId
    ? courseMap.get(filters.sameCourseForId)
    : undefined
  const filteredCourse = filters?.courseId ? courseMap.get(filters.courseId) : undefined

  return allRows
    .filter((row) => {
      if (filters?.courseId) {
        const directMatch = row.courseId === filters.courseId
        const inheritedTemplateMatch =
          Boolean(filteredCourse?.templateId) &&
          row.category === 'material' &&
          !row.courseId &&
          row.templateId === filteredCourse?.templateId
        if (!directMatch && !inheritedTemplateMatch) return false
      }
      const fileCourse = row.courseId ? courseMap.get(row.courseId) : undefined
      const fileTemplate = row.templateId ? templateMap.get(row.templateId) : undefined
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
      const owner = userMap.get(row.ownerUserId)
      return canActorViewFile(
        actor,
        row,
        owner?.role,
        owner?.isLecturer,
        fileCourse,
        fileTemplate,
        lecturerContext,
      )
    })
    .map((row) => {
      const course = row.courseId ? courseMap.get(row.courseId) : undefined
      const template = row.templateId ? templateMap.get(row.templateId) : undefined
      const companyId = course?.companyId ?? template?.companyId ?? row.companyId
      const owner = userMap.get(row.ownerUserId)
      return mapFileDto(
        actor,
        row,
        owner?.name ?? 'Unknown',
        owner?.avatarFileId ?? null,
        companyId ? (companyMap.get(companyId) ?? null) : null,
        course,
        template,
      )
    })
}

export function getFileRecordById(
  actor: SessionActor,
  fileId: string,
  db: AppDatabase = getDb().db,
): FileDto {
  const row = db.select().from(files).where(eq(files.id, fileId)).get()
  if (!row) throw new DaoError(404, 'FILE_NOT_FOUND', 'File not found')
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
    ? db.select(COURSE_REF_COLUMNS).from(courses).where(eq(courses.id, row.courseId)).get()
    : undefined
  const fileTemplate = row.templateId
    ? db
        .select({
          id: courseTemplates.id,
          title: courseTemplates.title,
          companyId: courseTemplates.companyId,
        })
        .from(courseTemplates)
        .where(eq(courseTemplates.id, row.templateId))
        .get()
    : undefined

  const lecturerContext =
    actor.role === 'lecturer' ? loadLecturerFileContext(db, actor.id) : undefined

  if (
    !canActorViewFile(
      actor,
      row,
      owner?.role,
      owner?.isLecturer,
      fileCourse,
      fileTemplate,
      lecturerContext,
    )
  ) {
    throw new DaoError(403, 'FORBIDDEN', 'You do not have permission to access this file')
  }

  const resolvedCompanyId = fileCourse?.companyId ?? fileTemplate?.companyId ?? row.companyId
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
    fileTemplate,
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
      if (!owner) throw new DaoError(404, 'USER_NOT_FOUND', 'File owner does not exist')

      const isAvatar = input.category === 'avatar'
      const targetCourseId = isAvatar ? null : (input.courseId ?? null)
      const targetTemplateId = isAvatar ? null : (input.templateId ?? null)
      let resolvedCompanyId: string | null =
        actor.role === 'company' ? actor.companyId : (input.companyId ?? owner.companyId ?? null)
      let courseRef: CourseRef | undefined
      let templateRef: TemplateRef | undefined

      if (targetTemplateId) {
        if (actor.role === 'lecturer') {
          throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot attach files to course templates')
        }
        templateRef = tx
          .select({
            id: courseTemplates.id,
            title: courseTemplates.title,
            companyId: courseTemplates.companyId,
          })
          .from(courseTemplates)
          .where(eq(courseTemplates.id, targetTemplateId))
          .get()
        if (!templateRef) {
          throw new DaoError(404, 'TEMPLATE_NOT_FOUND', 'Linked course template does not exist')
        }
        if (actor.role === 'company' && templateRef.companyId !== actor.companyId) {
          throw new DaoError(403, 'FORBIDDEN', 'Cannot attach file to another company template')
        }
        resolvedCompanyId = templateRef.companyId
      }

      if (targetCourseId) {
        courseRef = tx
          .select(COURSE_REF_COLUMNS)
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
      } else if (input.category === 'material' && courseRef) {
        notifyMaterialChangeInTx(
          tx,
          actor,
          'uploaded',
          row.originalName,
          courseRef,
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
          templateRef,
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
  let previousStoredName = ''
  let targetStoredName = ''
  const dto = db.transaction(
    (tx) => {
      const existing = tx.select().from(files).where(eq(files.id, fileId)).get()
      if (!existing) throw new DaoError(404, 'FILE_NOT_FOUND', 'File not found')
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
      const nextTemplateId =
        existing.category === 'avatar'
          ? null
          : input.templateId !== undefined
            ? input.templateId
            : existing.templateId
      let nextCompanyId = existing.companyId
      let courseRef: CourseRef | undefined
      let templateRef: TemplateRef | undefined

      if (nextTemplateId) {
        if (actor.role === 'lecturer' && input.templateId !== undefined) {
          throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot link files to course templates')
        }
        templateRef = tx
          .select({
            id: courseTemplates.id,
            title: courseTemplates.title,
            companyId: courseTemplates.companyId,
          })
          .from(courseTemplates)
          .where(eq(courseTemplates.id, nextTemplateId))
          .get()
        if (!templateRef) {
          throw new DaoError(404, 'TEMPLATE_NOT_FOUND', 'Linked course template does not exist')
        }
        if (actor.role === 'company' && templateRef.companyId !== actor.companyId) {
          throw new DaoError(403, 'FORBIDDEN', 'Cannot attach file to another company template')
        }
        nextCompanyId = templateRef.companyId
      }

      if (nextCourseId) {
        courseRef = tx
          .select(COURSE_REF_COLUMNS)
          .from(courses)
          .where(eq(courses.id, nextCourseId))
          .get()
        if (!courseRef) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Linked course does not exist')
        if (actor.role === 'company' && courseRef.companyId !== actor.companyId) {
          throw new DaoError(403, 'FORBIDDEN', 'Cannot attach file to another company course')
        }
        if (actor.role === 'lecturer' && courseRef.lecturerId !== actor.id) {
          throw new DaoError(403, 'FORBIDDEN', 'Cannot attach file to an unassigned course')
        }
        nextCompanyId = courseRef.companyId
      }

      const owner = tx
        .select({
          name: users.name,
          role: users.role,
          isLecturer: users.isLecturer,
          avatarFileId: users.avatarFileId,
        })
        .from(users)
        .where(eq(users.id, existing.ownerUserId))
        .get()
      previousStoredName = existing.storedName
      targetStoredName = buildCanonicalStoredPath({
        ownerUserId: existing.ownerUserId,
        isLecturerOwner: owner?.role === 'lecturer' || Boolean(owner?.isLecturer),
        companyId: nextCompanyId,
        category: nextCategory,
        fileName: existing.storedName,
      })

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
          templateId: updated.templateId,
        },
        nowIso: nowUtcIso(),
      })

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
        templateRef,
      )
    },
    { behavior: 'immediate' },
  )

  // Move physical file outside SQLite transaction (AGENTS.md invariant #3).
  if (
    filesDir &&
    previousStoredName &&
    targetStoredName &&
    previousStoredName !== targetStoredName
  ) {
    relocateStoredFile(filesDir, previousStoredName, targetStoredName)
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
      if (!canActorDeleteFile(actor, existing)) {
        throw new DaoError(403, 'FORBIDDEN', 'You can only delete your own files')
      }

      const courseRef = existing.courseId
        ? tx.select(COURSE_REF_COLUMNS).from(courses).where(eq(courses.id, existing.courseId)).get()
        : undefined

      tx.update(users).set({ avatarFileId: null }).where(eq(users.avatarFileId, fileId)).run()
      tx.update(companies).set({ logoFileId: null }).where(eq(companies.logoFileId, fileId)).run()
      tx.update(invoices).set({ fileId: null }).where(eq(invoices.fileId, fileId)).run()

      const deleted = tx.delete(files).where(eq(files.id, fileId)).returning().get()
      if (!deleted) throw new DaoError(404, 'FILE_NOT_FOUND', 'File not found')

      const nowIso = nowUtcIso()
      if (deleted.category === 'material' && courseRef) {
        notifyMaterialChangeInTx(
          tx,
          actor,
          'deleted',
          deleted.originalName,
          courseRef,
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
