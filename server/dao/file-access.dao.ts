import { and, eq, inArray, isNull, or } from 'drizzle-orm'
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

export function resolveLinkedRefsInTx(
  tx: DbOrTx,
  actor: SessionActor,
  params: {
    templateId: string | null
    courseId: string | null
    category: FileCategory
    baseCompanyId: string | null
    checkTemplateRole?: boolean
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
    if (!isManagementRole(actor.role) && courseRef.archivedAt) {
      throw new DaoError(409, 'COURSE_ARCHIVED', 'Cannot attach file to an archived course')
    }
    if (actor.role === 'company' && courseRef.companyId !== actor.companyId) {
      throw new DaoError(403, 'FORBIDDEN', 'Cannot attach file to another company course')
    }
    if (isLecturerRole(actor.role)) {
      if (courseRef.status !== 'assigned' && courseRef.status !== 'completed') {
        throw new DaoError(
          403,
          'FORBIDDEN',
          'Lecturers can only attach files to assigned or completed courses',
        )
      }
      const blockedCompanyIds = getBlockedCompanyIdsForLecturer(tx, actor.id)
      if (blockedCompanyIds.includes(courseRef.companyId)) {
        throw new DaoError(403, 'FORBIDDEN', 'Cannot attach file to a blocked company course')
      }
      const isSub = tx
        .select({ id: courseSessions.id })
        .from(courseSessions)
        .where(
          and(eq(courseSessions.courseId, courseRef.id), eq(courseSessions.lecturerId, actor.id)),
        )
        .get()
      if (courseRef.lecturerId !== actor.id && !isSub) {
        throw new DaoError(403, 'FORBIDDEN', 'Cannot attach file to an unassigned course')
      }
    }
    if (params.category === 'material') resolvedCompanyId = courseRef.companyId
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
