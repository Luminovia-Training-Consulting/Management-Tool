import { and, eq, inArray, isNull, or } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, courses, courseSessions, courseTemplates, users } from '../db/schema'
import type { FileRow } from '../db/schema'
import { isLecturerRole, isManagementRole } from '../../shared/schemas/common'
import type { FileCategory } from '../../shared/schemas/common'
import {
  DaoError,
  enqueueEmailsInTx,
  getActiveManagementEmailsInTx,
  safeJsonParse,
} from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'
import {
  getBlockedCompanyIdsForLecturer,
  getBlockedLecturerIdsForCompany,
} from './company-blocks.dao'

export interface CourseRef {
  id: string
  courseCode: string
  title: string
  companyId: string
  templateId: string | null
  lecturerId: string | null
  status: string
  archivedAt?: string | null
  payoutSplitsJson?: string
}

export interface TemplateRef {
  id: string
  title: string
  companyId: string
}

export const COURSE_REF_COLUMNS = {
  id: courses.id,
  courseCode: courses.courseCode,
  title: courses.title,
  companyId: courses.companyId,
  templateId: courses.templateId,
  lecturerId: courses.lecturerId,
  status: courses.status,
  archivedAt: courses.archivedAt,
  payoutSplitsJson: courses.payoutSplitsJson,
}

export function loadLecturerFileContext(
  db: AppDatabase,
  userId: string,
): { blockedCompanyIds: Set<string>; takenCourses: CourseRef[] } {
  const blockedCompanyIds = new Set(getBlockedCompanyIdsForLecturer(db, userId))
  const subCourseIds = db
    .select({ courseId: courseSessions.courseId })
    .from(courseSessions)
    .where(eq(courseSessions.lecturerId, userId))
    .all()
    .map((s) => s.courseId)
  const ownerFilter =
    subCourseIds.length > 0
      ? or(eq(courses.lecturerId, userId), inArray(courses.id, subCourseIds))
      : eq(courses.lecturerId, userId)
  const takenCourses = db
    .select(COURSE_REF_COLUMNS)
    .from(courses)
    .where(
      and(
        isNull(courses.archivedAt),
        inArray(courses.status, ['assigned', 'completed']),
        ownerFilter,
      ),
    )
    .all()
  return { blockedCompanyIds, takenCourses }
}

export function loadCompanyAffiliatedLecturerIds(db: AppDatabase, companyId: string): Set<string> {
  const blocked = new Set(getBlockedLecturerIdsForCompany(db, companyId))
  const companyCourses = db
    .select({
      id: courses.id,
      lecturerId: courses.lecturerId,
      applicantsJson: courses.applicantsJson,
    })
    .from(courses)
    .where(and(eq(courses.companyId, companyId), isNull(courses.archivedAt)))
    .all()
  const affiliated = new Set<string>()
  const courseIds: string[] = []
  for (const c of companyCourses) {
    courseIds.push(c.id)
    if (c.lecturerId && !blocked.has(c.lecturerId)) affiliated.add(c.lecturerId)
    if (c.applicantsJson && c.applicantsJson !== '[]') {
      const apps = safeJsonParse<Array<{ lecturerId?: string; status?: string }>>(
        c.applicantsJson,
        [],
      )
      if (Array.isArray(apps)) {
        for (const a of apps) {
          if (a?.lecturerId && a.status === 'pending' && !blocked.has(a.lecturerId)) {
            affiliated.add(a.lecturerId)
          }
        }
      }
    }
  }
  if (courseIds.length > 0) {
    for (const s of db
      .select({ lecturerId: courseSessions.lecturerId })
      .from(courseSessions)
      .where(inArray(courseSessions.courseId, courseIds))
      .all()) {
      if (s.lecturerId && !blocked.has(s.lecturerId)) affiliated.add(s.lecturerId)
    }
  }
  return affiliated
}

export function areCoursesEquivalent(
  a: Pick<CourseRef, 'id' | 'companyId' | 'templateId' | 'title'>,
  b: Pick<CourseRef, 'id' | 'companyId' | 'templateId' | 'title'>,
): boolean {
  if (a.id === b.id) return true
  if (a.templateId !== null && b.templateId !== null) return a.templateId === b.templateId
  return (
    a.companyId === b.companyId && a.title.trim().toLowerCase() === b.title.trim().toLowerCase()
  )
}

export function canActorDeleteFile(actor: SessionActor, row: FileRow, ownerRole?: string): boolean {
  if (actor.role === 'admin') return true
  if (row.ownerUserId === actor.id) return true
  if (actor.role === 'manager') {
    if (row.category === 'material') return true
    if (ownerRole && !isManagementRole(ownerRole)) return true
  }
  return false
}

export function canActorViewFile(
  actor: SessionActor,
  row: FileRow,
  ownerRole: string | undefined,
  ownerIsLecturer: boolean | undefined,
  fileCourse: CourseRef | undefined,
  fileTemplate: TemplateRef | undefined,
  lecturerContext?: { blockedCompanyIds: Set<string>; takenCourses: CourseRef[] },
  ownerIsActive = true,
  companyAffiliatedLecturerIds?: Set<string>,
): boolean {
  if (isManagementRole(actor.role)) return true
  if (row.category === 'avatar') return true

  if (isLecturerRole(actor.role)) {
    if (row.ownerUserId === actor.id) return true
    if (row.category === 'material' && lecturerContext) {
      if (row.courseId && fileCourse) {
        if (fileCourse.archivedAt || fileCourse.status === 'draft') return false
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

  // Company role: NEVER invoices, NEVER material of other companies, NEVER unaffiliated/blocked/inactive lecturer CVs
  if (row.category === 'invoice') return false
  if (row.category === 'cv' || row.category === 'qualification') {
    if (!actor.companyId || ownerIsActive === false) return false
    if (!(isLecturerRole(ownerRole) || Boolean(ownerIsLecturer))) return false
    return Boolean(companyAffiliatedLecturerIds?.has(row.ownerUserId))
  }
  if (row.category === 'material') {
    if (!actor.companyId) return false
    if (row.courseId) {
      if (!fileCourse || fileCourse.archivedAt) return false
      return fileCourse.companyId === actor.companyId
    }
    if (row.templateId) return fileTemplate?.companyId === actor.companyId
    return row.companyId === actor.companyId
  }
  return false
}

export function redactFileRefsForActor(
  actor: SessionActor,
  refs: {
    companyId: string | null
    companyName: string | null
    course: CourseRef | undefined
    template: TemplateRef | undefined
  },
): {
  companyId: string | null
  companyName: string | null
  courseId: string | null
  courseCode: string | null
  courseTitle: string | null
  templateId: string | null
  templateTitle: string | null
} {
  if (actor.role !== 'company') {
    return {
      companyId: refs.companyId,
      companyName: refs.companyName,
      courseId: refs.course?.id ?? null,
      courseCode: refs.course?.courseCode ?? null,
      courseTitle: refs.course?.title ?? null,
      templateId: refs.template?.id ?? null,
      templateTitle: refs.template?.title ?? null,
    }
  }
  const ownCompany = Boolean(actor.companyId)
  const showCompany = ownCompany && refs.companyId === actor.companyId
  const showCourse =
    ownCompany &&
    Boolean(refs.course) &&
    !refs.course!.archivedAt &&
    refs.course!.companyId === actor.companyId
  const showTemplate =
    ownCompany && Boolean(refs.template) && refs.template!.companyId === actor.companyId
  return {
    companyId: showCompany ? refs.companyId : null,
    companyName: showCompany ? refs.companyName : null,
    courseId: showCourse ? refs.course!.id : null,
    courseCode: showCourse ? refs.course!.courseCode : null,
    courseTitle: showCourse ? refs.course!.title : null,
    templateId: showTemplate ? refs.template!.id : null,
    templateTitle: showTemplate ? refs.template!.title : null,
  }
}

export function canActorUseCourseRef(
  actor: SessionActor,
  course: CourseRef | undefined,
  lecturerContext?: { blockedCompanyIds: Set<string>; takenCourses: CourseRef[] },
): boolean {
  if (!course) return false
  if (isManagementRole(actor.role)) return true
  if (actor.role === 'company') {
    return Boolean(actor.companyId && !course.archivedAt && course.companyId === actor.companyId)
  }
  if (course.archivedAt || course.status === 'draft') return false
  if (lecturerContext?.blockedCompanyIds.has(course.companyId)) return false
  const isTaken = Boolean(lecturerContext?.takenCourses.some((m) => m.id === course.id))
  return isTaken || (course.status === 'published' && course.lecturerId === null)
}

export function resolveLinkedRefsInTx(
  tx: DbOrTx,
  actor: SessionActor,
  params: {
    templateId: string | null
    courseId: string | null
    category: FileCategory
    baseCompanyId: string | null
    checkTemplateRole?: boolean
    skipCourseAttachGuards?: boolean
  },
): { courseRef?: CourseRef; templateRef?: TemplateRef; resolvedCompanyId: string | null } {
  let courseRef: CourseRef | undefined
  let templateRef: TemplateRef | undefined
  let resolvedCompanyId = params.baseCompanyId
  if (params.templateId) {
    if (isLecturerRole(actor.role) && params.checkTemplateRole) {
      throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot link files to course templates')
    }
    templateRef = tx
      .select({
        id: courseTemplates.id,
        title: courseTemplates.title,
        companyId: courseTemplates.companyId,
      })
      .from(courseTemplates)
      .where(eq(courseTemplates.id, params.templateId))
      .get()
    if (!templateRef) {
      throw new DaoError(404, 'TEMPLATE_NOT_FOUND', 'Linked course template does not exist')
    }
    if (actor.role === 'company' && templateRef.companyId !== actor.companyId) {
      throw new DaoError(403, 'FORBIDDEN', 'Cannot attach file to another company template')
    }
    if (params.category === 'material') resolvedCompanyId = templateRef.companyId
  }
  if (params.courseId) {
    courseRef = tx
      .select(COURSE_REF_COLUMNS)
      .from(courses)
      .where(eq(courses.id, params.courseId))
      .get()
    if (!courseRef) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Linked course does not exist')
    if (actor.role === 'company' && courseRef.companyId !== actor.companyId) {
      throw new DaoError(403, 'FORBIDDEN', 'Cannot attach file to another company course')
    }
    if (!params.skipCourseAttachGuards) {
      if (!isManagementRole(actor.role) && courseRef.archivedAt) {
        throw new DaoError(409, 'COURSE_ARCHIVED', 'Cannot attach file to an archived course')
      }
      if (isLecturerRole(actor.role)) {
        if (courseRef.status !== 'assigned' && courseRef.status !== 'completed') {
          throw new DaoError(
            403,
            'FORBIDDEN',
            'Lecturers can only attach files to assigned or completed courses',
          )
        }
        if (params.category !== 'invoice') {
          const blockedCompanyIds = getBlockedCompanyIdsForLecturer(tx, actor.id)
          if (blockedCompanyIds.includes(courseRef.companyId)) {
            throw new DaoError(403, 'FORBIDDEN', 'Cannot attach file to a blocked company course')
          }
        }
        const isSub = tx
          .select({ id: courseSessions.id })
          .from(courseSessions)
          .where(
            and(eq(courseSessions.courseId, courseRef.id), eq(courseSessions.lecturerId, actor.id)),
          )
          .get()
        const isSplitRecipient =
          params.category === 'invoice' &&
          safeJsonParse<Array<{ lecturerId?: string }>>(
            courseRef.payoutSplitsJson ?? '[]',
            [],
          ).some((s) => s?.lecturerId === actor.id)
        if (courseRef.lecturerId !== actor.id && !isSub && !isSplitRecipient) {
          throw new DaoError(403, 'FORBIDDEN', 'Cannot attach file to an unassigned course')
        }
      }
    }
    if (params.category === 'material' || params.category === 'invoice') {
      resolvedCompanyId = courseRef.companyId
    }
  }
  if (courseRef && templateRef && courseRef.companyId !== templateRef.companyId) {
    throw new DaoError(
      400,
      'COMPANY_MISMATCH',
      'Linked course and course template must belong to the same company',
    )
  }
  return { courseRef, templateRef, resolvedCompanyId }
}

/**
 * Alerts stakeholders about course or template material changes (upload/update/delete),
 * including substitute co-lecturers and active courses inheriting a template, while suppressing self-emails.
 */
export function notifyMaterialChangeInTx(
  tx: DbOrTx,
  actor: SessionActor,
  action: 'uploaded' | 'updated' | 'deleted',
  fileName: string,
  course: CourseRef | undefined,
  template: TemplateRef | undefined,
  companyId: string | null,
  nowIso: string,
): void {
  if (!course && !template && !companyId) return
  const recipientSet = new Set<string>()
  const add = (email?: string | null) => {
    if (!email) return
    const norm = email.trim().toLowerCase()
    if (norm && norm !== actor.email.trim().toLowerCase()) recipientSet.add(email.trim())
  }

  for (const m of getActiveManagementEmailsInTx(tx)) add(m)
  const targetCompanyId = course?.companyId ?? template?.companyId ?? companyId
  if (targetCompanyId) {
    const comp = tx
      .select({ contactEmail: companies.contactEmail })
      .from(companies)
      .where(eq(companies.id, targetCompanyId))
      .get()
    add(comp?.contactEmail)
  }

  const lecIds = new Set<string>()
  if (course) {
    if (course.lecturerId) lecIds.add(course.lecturerId)
    for (const s of tx
      .select({ lecturerId: courseSessions.lecturerId })
      .from(courseSessions)
      .where(eq(courseSessions.courseId, course.id))
      .all()) {
      if (s.lecturerId) lecIds.add(s.lecturerId)
    }
  } else if (template) {
    const linkedCourses = tx
      .select({ id: courses.id, lecturerId: courses.lecturerId })
      .from(courses)
      .where(
        and(
          eq(courses.templateId, template.id),
          eq(courses.status, 'assigned'),
          isNull(courses.archivedAt),
        ),
      )
      .all()
    for (const lc of linkedCourses) if (lc.lecturerId) lecIds.add(lc.lecturerId)
    if (linkedCourses.length > 0) {
      for (const s of tx
        .select({ lecturerId: courseSessions.lecturerId })
        .from(courseSessions)
        .where(
          inArray(
            courseSessions.courseId,
            linkedCourses.map((lc) => lc.id),
          ),
        )
        .all()) {
        if (s.lecturerId) lecIds.add(s.lecturerId)
      }
    }
  }

  if (lecIds.size > 0) {
    const lecs = tx
      .select({ email: users.email, isActive: users.isActive })
      .from(users)
      .where(inArray(users.id, [...lecIds]))
      .all()
    for (const l of lecs) if (l.isActive) add(l.email)
  }

  const recipients = [...recipientSet]
  if (recipients.length === 0) return

  const verbMap = { uploaded: 'hinterlegt', updated: 'aktualisiert', deleted: 'entfernt' }
  const prefixMap = {
    uploaded: 'Neue Kursunterlage',
    updated: 'Kursunterlage aktualisiert',
    deleted: 'Kursunterlage entfernt',
  }
  const scopeLabel = course
    ? `${course.title} (${course.courseCode})`
    : template
      ? `Vorlage: ${template.title}`
      : 'Kursvorlage'
  enqueueEmailsInTx(
    tx,
    recipients,
    `[Luminovia] ${prefixMap[action]}: ${scopeLabel}`,
    `Die Unterlage "${fileName}" wurde von ${actor.name} für ${scopeLabel} ${verbMap[action]}.`,
    undefined,
    nowIso,
    { category: 'course', link: '/materials' },
  )
}

export interface UploadStorageTarget {
  ownerUserId: string
  isLecturerOwner: boolean
  companyId: string | null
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
  if (actor.role === 'company' && input.category !== 'material' && input.category !== 'avatar') {
    throw new DaoError(
      403,
      'FORBIDDEN',
      'Companies can only upload course material or profile avatar files',
    )
  }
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
  if (owner.role === 'company' && input.category !== 'material' && input.category !== 'avatar') {
    throw new DaoError(
      400,
      'INVALID_FILE_CATEGORY',
      'Company accounts can only own course material or avatar files',
    )
  }
  const baseCompanyId =
    actor.role === 'company' ? actor.companyId : (input.companyId ?? owner.companyId ?? null)
  const { resolvedCompanyId } = resolveLinkedRefsInTx(db, actor, {
    templateId: input.category === 'material' ? (input.templateId ?? null) : null,
    courseId:
      input.category === 'material' || input.category === 'invoice'
        ? (input.courseId ?? null)
        : null,
    category: input.category,
    baseCompanyId,
    checkTemplateRole: true,
  })
  return {
    ownerUserId: owner.id,
    isLecturerOwner: isLecturerRole(owner.role) || Boolean(owner.isLecturer),
    companyId: resolvedCompanyId,
  }
}
