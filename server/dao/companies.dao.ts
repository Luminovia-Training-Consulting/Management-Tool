import { randomUUID } from 'node:crypto'
import { and, asc, count, desc, eq, inArray, notInArray, or } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import {
  companies,
  companyLecturerBlocks,
  courseLabels,
  courses,
  courseSessions,
  courseTemplates,
  files,
  invoices,
  ratings,
  users,
} from '../db/schema'
import type { CompanyRow } from '../db/schema'
import type {
  BlockLecturerInput,
  CreateCompanyInput,
  UpdateCompanyInput,
} from '../../shared/schemas/auth'
import { isLecturerRole, isManagementRole, resolveAutoTone } from '../../shared/schemas/common'
import type { CoursePayoutMode, LuminoviaTone } from '../../shared/schemas/common'
import {
  COMPANY_DELETE_MIN_DAYS_BEFORE,
  daysBetweenBerlinDates,
  formatBerlinDate,
  nowUtcIso,
} from '../../shared/utils/dates'
import {
  DaoError,
  enqueueEmailsInTx,
  getActiveManagementEmailsInTx,
  insertAuditLogInTx,
  isLecturerUserSql,
  isSqliteUniqueError,
  requireAdmin,
  requireManagement,
} from './audit.dao'
import type { SessionActor } from './audit.dao'
import { purgeAccessRemindersForCourses } from '../utils/audit-file'
import { revokeInviteTokensForUsers } from '../utils/invite-tokens'
import { stripLabelsFromCoursesAndTemplatesInTx } from './cascade-cleanup.dao'
import { purgeChangeRequestsForScope } from './change-requests.dao'
import { reopenAssignedCourseInTx } from './course-rules.dao'

export interface CompanyDto {
  id: string
  code: string
  name: string
  labelTone: LuminoviaTone
  contactPerson: string
  contactEmail: string
  phone: string
  website: string | null
  address: string | null
  description: string
  logoFileId: string | null
  isActive: boolean
  defaultHasCredentials: boolean
  courseCount: number
  blockedLecturerIds?: string[]
  defaultLecturerPayoutMode?: CoursePayoutMode
  defaultLecturerPayoutValue?: number | null
  defaultSeniorPayoutValue?: number | null
  createdAt: string
  updatedAt: string
}

export interface CompanyBlockDto {
  id: string
  companyId: string
  companyName: string
  lecturerId: string
  lecturerName: string
  lecturerEmail: string
  reason: string
  createdByUserId: string | null
  createdAt: string
}

export function mapCompanyDto(
  actor: SessionActor,
  row: CompanyRow,
  courseCount: number,
  blockedLecturerIds: string[],
  stripContactPii = false,
): CompanyDto {
  const dto: CompanyDto = {
    id: row.id,
    code: row.code,
    name: row.name,
    labelTone: row.labelTone,
    contactPerson: stripContactPii ? '' : row.contactPerson,
    contactEmail: stripContactPii ? '' : row.contactEmail,
    phone: stripContactPii ? '' : row.phone,
    website: stripContactPii ? null : row.website,
    address: stripContactPii ? null : row.address,
    description: stripContactPii ? '' : row.description,
    logoFileId: row.logoFileId,
    isActive: row.isActive,
    defaultHasCredentials: stripContactPii ? false : row.defaultHasCredentials,
    courseCount: stripContactPii ? 0 : courseCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
  if (isManagementRole(actor.role) || actor.role === 'company') {
    dto.blockedLecturerIds = blockedLecturerIds
  }
  if (isManagementRole(actor.role)) {
    dto.defaultLecturerPayoutMode = row.defaultLecturerPayoutMode
    dto.defaultLecturerPayoutValue = row.defaultLecturerPayoutValue
    dto.defaultSeniorPayoutValue = row.defaultSeniorPayoutValue
  }
  return dto
}

function getAffiliatedCompanyIdsForLecturer(db: AppDatabase, lecturerId: string): Set<string> {
  const rows = db
    .selectDistinct({ companyId: courses.companyId })
    .from(courses)
    .leftJoin(courseSessions, eq(courseSessions.courseId, courses.id))
    .where(
      and(
        inArray(courses.status, ['assigned', 'completed']),
        or(eq(courses.lecturerId, lecturerId), eq(courseSessions.lecturerId, lecturerId)),
      ),
    )
    .all()
  return new Set(rows.map((r) => r.companyId))
}

export function listCompanies(actor: SessionActor, db: AppDatabase = getDb().db): CompanyDto[] {
  let rows: CompanyRow[] = []

  if (isManagementRole(actor.role)) {
    rows = db.select().from(companies).orderBy(asc(companies.name)).all()
  } else if (actor.role === 'company') {
    if (!actor.companyId) return []
    rows = db.select().from(companies).where(eq(companies.id, actor.companyId)).all()
  } else {
    const blockedIds = db
      .select({ companyId: companyLecturerBlocks.companyId })
      .from(companyLecturerBlocks)
      .where(eq(companyLecturerBlocks.lecturerId, actor.id))
      .all()
      .map((b) => b.companyId)
    const whereClause =
      blockedIds.length > 0
        ? and(eq(companies.isActive, true), notInArray(companies.id, blockedIds))
        : eq(companies.isActive, true)
    rows = db.select().from(companies).where(whereClause).orderBy(asc(companies.name)).all()
  }

  if (rows.length === 0) return []
  const companyIds = rows.map((r) => r.id)
  const courseCounts = new Map(
    db
      .select({ companyId: courses.companyId, cnt: count() })
      .from(courses)
      .where(inArray(courses.companyId, companyIds))
      .groupBy(courses.companyId)
      .all()
      .map((r) => [r.companyId, Number(r.cnt)]),
  )

  const blocksByCompany = new Map<string, string[]>()
  if (isManagementRole(actor.role) || actor.role === 'company') {
    for (const b of db
      .select({
        companyId: companyLecturerBlocks.companyId,
        lecturerId: companyLecturerBlocks.lecturerId,
      })
      .from(companyLecturerBlocks)
      .where(inArray(companyLecturerBlocks.companyId, companyIds))
      .all()) {
      const list = blocksByCompany.get(b.companyId) ?? []
      list.push(b.lecturerId)
      blocksByCompany.set(b.companyId, list)
    }
  }
  const affiliatedIds = isLecturerRole(actor.role)
    ? getAffiliatedCompanyIdsForLecturer(db, actor.id)
    : null

  return rows.map((row) =>
    mapCompanyDto(
      actor,
      row,
      courseCounts.get(row.id) ?? 0,
      blocksByCompany.get(row.id) ?? [],
      affiliatedIds ? !affiliatedIds.has(row.id) : false,
    ),
  )
}

export function getCompanyById(
  actor: SessionActor,
  companyId: string,
  db: AppDatabase = getDb().db,
): CompanyDto {
  const row = db.select().from(companies).where(eq(companies.id, companyId)).get()
  if (!row) {
    throw new DaoError(404, 'COMPANY_NOT_FOUND', 'Company not found')
  }
  if (actor.role === 'company' && actor.companyId !== companyId) {
    throw new DaoError(403, 'FORBIDDEN', 'You can only view your own company')
  }
  let stripContactPii = false
  if (isLecturerRole(actor.role)) {
    const block = db
      .select({ id: companyLecturerBlocks.id })
      .from(companyLecturerBlocks)
      .where(
        and(
          eq(companyLecturerBlocks.companyId, companyId),
          eq(companyLecturerBlocks.lecturerId, actor.id),
        ),
      )
      .get()
    if (block || !row.isActive) {
      throw new DaoError(404, 'COMPANY_NOT_FOUND', 'Company not found')
    }
    stripContactPii = !getAffiliatedCompanyIdsForLecturer(db, actor.id).has(companyId)
  }

  const courseCount =
    db.select({ count: count() }).from(courses).where(eq(courses.companyId, companyId)).get()
      ?.count ?? 0

  const blockedLecturerIds =
    isManagementRole(actor.role) || actor.role === 'company'
      ? db
          .select({ lecturerId: companyLecturerBlocks.lecturerId })
          .from(companyLecturerBlocks)
          .where(eq(companyLecturerBlocks.companyId, companyId))
          .all()
          .map((b) => b.lecturerId)
      : []

  return mapCompanyDto(actor, row, Number(courseCount), blockedLecturerIds, stripContactPii)
}

export function createCompany(
  actor: SessionActor,
  input: CreateCompanyInput,
  db: AppDatabase = getDb().db,
): CompanyDto {
  requireManagement(actor)
  const normalizedCode = input.code.trim().toUpperCase()

  try {
    return db.transaction(
      (tx) => {
        const existing = tx
          .select({ id: companies.id })
          .from(companies)
          .where(eq(companies.code, normalizedCode))
          .get()
        if (existing) {
          throw new DaoError(409, 'COMPANY_CODE_EXISTS', 'Company code is already in use')
        }

        const nowIso = nowUtcIso()
        const id = randomUUID()
        const labelTone =
          input.labelTone ??
          resolveAutoTone(
            `${normalizedCode} ${input.name.trim()}`,
            tx
              .select({ labelTone: companies.labelTone })
              .from(companies)
              .all()
              .map((r) => r.labelTone),
          )
        const inserted = tx
          .insert(companies)
          .values({
            id,
            code: normalizedCode,
            name: input.name.trim(),
            labelTone,
            contactPerson: input.contactPerson.trim(),
            contactEmail: input.contactEmail.trim().toLowerCase(),
            phone: input.phone.trim(),
            website: input.website?.trim() || null,
            address: input.address?.trim() || null,
            description: input.description?.trim() ?? '',
            logoFileId: null,
            isActive: true,
            defaultHasCredentials: input.defaultHasCredentials,
            defaultLecturerPayoutMode: input.defaultLecturerPayoutMode ?? 'auto',
            defaultLecturerPayoutValue: input.defaultLecturerPayoutValue ?? null,
            defaultSeniorPayoutValue: input.defaultSeniorPayoutValue ?? null,
            createdAt: nowIso,
            updatedAt: nowIso,
          })
          .returning()
          .get()

        if (!inserted) {
          throw new DaoError(500, 'COMPANY_CREATE_FAILED', 'Failed to create company')
        }

        insertAuditLogInTx(tx, {
          actor,
          action: 'company.created',
          entityType: 'company',
          entityId: id,
          summary: `Created company ${inserted.name} (${inserted.code})`,
          details: { code: inserted.code },
          nowIso,
        })
        enqueueEmailsInTx(
          tx,
          [...getActiveManagementEmailsInTx(tx), inserted.contactEmail],
          `[Luminovia] Unternehmen angelegt: ${inserted.name} (${inserted.code})`,
          `Das Unternehmen "${inserted.name}" (${inserted.code}) wurde im Luminovia-Portal angelegt.`,
          undefined,
          nowIso,
          { category: 'system', link: '/directory' },
        )

        return mapCompanyDto(actor, inserted, 0, [])
      },
      { behavior: 'immediate' },
    )
  } catch (error) {
    if (error instanceof DaoError) throw error
    if (isSqliteUniqueError(error)) {
      throw new DaoError(409, 'COMPANY_CODE_EXISTS', 'Company code is already in use')
    }
    throw error
  }
}

export function updateCompany(
  actor: SessionActor,
  companyId: string,
  input: UpdateCompanyInput,
  db: AppDatabase = getDb().db,
): CompanyDto {
  if (isLecturerRole(actor.role)) {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot edit companies')
  }
  if (actor.role === 'company' && actor.companyId !== companyId) {
    throw new DaoError(403, 'FORBIDDEN', 'You can only edit your own company')
  }

  try {
    return db.transaction(
      (tx) => {
        const existing = tx.select().from(companies).where(eq(companies.id, companyId)).get()
        if (!existing) {
          throw new DaoError(404, 'COMPANY_NOT_FOUND', 'Company not found')
        }

        const nextCode =
          isManagementRole(actor.role) && input.code
            ? input.code.trim().toUpperCase()
            : existing.code
        if (nextCode !== existing.code) {
          const conflict = tx
            .select({ id: companies.id })
            .from(companies)
            .where(eq(companies.code, nextCode))
            .get()
          if (conflict && conflict.id !== companyId) {
            throw new DaoError(409, 'COMPANY_CODE_EXISTS', 'Company code is already in use')
          }
        }

        const nowIso = nowUtcIso()
        const isMgmt = isManagementRole(actor.role)
        const nextContactEmail = input.contactEmail
          ? input.contactEmail.trim().toLowerCase()
          : existing.contactEmail
        if (!isMgmt && nextContactEmail !== existing.contactEmail) {
          const conflictingUser = tx
            .select({ role: users.role })
            .from(users)
            .where(eq(users.email, nextContactEmail))
            .get()
          if (conflictingUser && conflictingUser.role !== 'company') {
            throw new DaoError(
              409,
              'EMAIL_CONFLICT',
              'Contact email belongs to a non-company account',
            )
          }
        }
        const updated = tx
          .update(companies)
          .set({
            code: nextCode,
            name: isMgmt && input.name ? input.name.trim() : existing.name,
            labelTone: isMgmt && input.labelTone ? input.labelTone : existing.labelTone,
            contactPerson: input.contactPerson
              ? input.contactPerson.trim()
              : existing.contactPerson,
            contactEmail: nextContactEmail,
            phone: input.phone !== undefined ? input.phone.trim() : existing.phone,
            website: input.website !== undefined ? input.website?.trim() || null : existing.website,
            address: input.address !== undefined ? input.address?.trim() || null : existing.address,
            description:
              input.description !== undefined ? input.description.trim() : existing.description,
            defaultHasCredentials:
              input.defaultHasCredentials !== undefined
                ? input.defaultHasCredentials
                : existing.defaultHasCredentials,
            defaultLecturerPayoutMode:
              isMgmt && input.defaultLecturerPayoutMode !== undefined
                ? input.defaultLecturerPayoutMode
                : existing.defaultLecturerPayoutMode,
            defaultLecturerPayoutValue:
              isMgmt && input.defaultLecturerPayoutValue !== undefined
                ? input.defaultLecturerPayoutValue
                : existing.defaultLecturerPayoutValue,
            defaultSeniorPayoutValue:
              isMgmt && input.defaultSeniorPayoutValue !== undefined
                ? input.defaultSeniorPayoutValue
                : existing.defaultSeniorPayoutValue,
            updatedAt: nowIso,
          })
          .where(eq(companies.id, companyId))
          .returning()
          .get()

        if (!updated) {
          throw new DaoError(500, 'COMPANY_UPDATE_FAILED', 'Failed to update company')
        }

        insertAuditLogInTx(tx, {
          actor,
          action: 'company.updated',
          entityType: 'company',
          entityId: companyId,
          summary: `Updated company ${updated.name}`,
          details: { fields: Object.keys(input) },
          nowIso,
        })
        enqueueEmailsInTx(
          tx,
          [...getActiveManagementEmailsInTx(tx), updated.contactEmail],
          `[Luminovia] Unternehmen aktualisiert: ${updated.name} (${updated.code})`,
          `Die Unternehmensdaten für "${updated.name}" (${updated.code}) wurden von ${actor.name} aktualisiert.`,
          undefined,
          nowIso,
          { category: 'system', link: '/directory' },
        )

        const courseCount =
          tx.select({ count: count() }).from(courses).where(eq(courses.companyId, companyId)).get()
            ?.count ?? 0
        const blockedIds = tx
          .select({ lecturerId: companyLecturerBlocks.lecturerId })
          .from(companyLecturerBlocks)
          .where(eq(companyLecturerBlocks.companyId, companyId))
          .all()
          .map((b) => b.lecturerId)

        return mapCompanyDto(actor, updated, Number(courseCount), blockedIds)
      },
      { behavior: 'immediate' },
    )
  } catch (error) {
    if (error instanceof DaoError) throw error
    if (isSqliteUniqueError(error)) {
      throw new DaoError(409, 'COMPANY_CODE_EXISTS', 'Company code is already in use')
    }
    throw error
  }
}

export function updateCompanyStatus(
  actor: SessionActor,
  companyId: string,
  isActive: boolean,
  db: AppDatabase = getDb().db,
): CompanyDto {
  requireManagement(actor)
  return db.transaction(
    (tx) => {
      const existing = tx.select().from(companies).where(eq(companies.id, companyId)).get()
      if (!existing) {
        throw new DaoError(404, 'COMPANY_NOT_FOUND', 'Company not found')
      }

      const nowIso = nowUtcIso()
      const updated = tx
        .update(companies)
        .set({ isActive, updatedAt: nowIso })
        .where(eq(companies.id, companyId))
        .returning()
        .get()
      if (!updated) {
        throw new DaoError(500, 'COMPANY_UPDATE_FAILED', 'Failed to update company status')
      }

      let revokedUsers = 0
      if (!isActive) {
        const companyUsers = tx
          .select({ id: users.id, sessionVersion: users.sessionVersion })
          .from(users)
          .where(eq(users.companyId, companyId))
          .all()
        for (const u of companyUsers) {
          tx.update(users)
            .set({ sessionVersion: u.sessionVersion + 1, updatedAt: nowIso })
            .where(eq(users.id, u.id))
            .run()
          revokedUsers += 1
        }
      }

      insertAuditLogInTx(tx, {
        actor,
        action: isActive ? 'company.activated' : 'company.deactivated',
        entityType: 'company',
        entityId: companyId,
        summary: `${isActive ? 'Unlocked' : 'Locked'} company ${updated.name} (${updated.code})`,
        details: { isActive, revokedUsers },
        nowIso,
      })
      enqueueEmailsInTx(
        tx,
        [...getActiveManagementEmailsInTx(tx), updated.contactEmail],
        `[Luminovia] Unternehmensstatus geändert: ${updated.name} (${isActive ? 'aktiv' : 'gesperrt'})`,
        `Das Unternehmen "${updated.name}" (${updated.code}) wurde ${isActive ? 'freigeschaltet' : 'gesperrt'}.`,
        undefined,
        nowIso,
        { category: 'system', link: '/directory' },
      )

      const courseCount =
        tx.select({ count: count() }).from(courses).where(eq(courses.companyId, companyId)).get()
          ?.count ?? 0
      const blockedIds = tx
        .select({ lecturerId: companyLecturerBlocks.lecturerId })
        .from(companyLecturerBlocks)
        .where(eq(companyLecturerBlocks.companyId, companyId))
        .all()
        .map((b) => b.lecturerId)

      return mapCompanyDto(actor, updated, Number(courseCount), blockedIds)
    },
    { behavior: 'immediate' },
  )
}

export function deleteCompanyCascading(
  actor: SessionActor,
  companyId: string,
  db: AppDatabase = getDb().db,
): { deletedCompanyId: string; storedFileNames: string[]; deletedUserIds: string[] } {
  requireAdmin(actor)

  const result = db.transaction(
    (tx) => {
      const company = tx.select().from(companies).where(eq(companies.id, companyId)).get()
      if (!company) throw new DaoError(404, 'COMPANY_NOT_FOUND', 'Company not found')

      const companyUserIds = tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.companyId, companyId))
        .all()
        .map((u) => u.id)
      const companyCourseIds = tx
        .select({ id: courses.id })
        .from(courses)
        .where(eq(courses.companyId, companyId))
        .all()
        .map((c) => c.id)
      const companyTemplateIds = tx
        .select({ id: courseTemplates.id })
        .from(courseTemplates)
        .where(eq(courseTemplates.companyId, companyId))
        .all()
        .map((t) => t.id)
      const companyLabelNames = tx
        .select({ name: courseLabels.name })
        .from(courseLabels)
        .where(eq(courseLabels.companyId, companyId))
        .all()
        .map((l) => l.name)

      const fileConditions = [eq(files.companyId, companyId)]
      if (companyCourseIds.length > 0)
        fileConditions.push(inArray(files.courseId, companyCourseIds))
      if (companyTemplateIds.length > 0)
        fileConditions.push(inArray(files.templateId, companyTemplateIds))
      if (companyUserIds.length > 0) fileConditions.push(inArray(files.ownerUserId, companyUserIds))
      const filesToDelete = tx
        .select({ id: files.id, storedName: files.storedName })
        .from(files)
        .where(or(...fileConditions))
        .all()
      const fileIds = filesToDelete.map((f) => f.id)
      const storedFileNames = [...new Set(filesToDelete.map((f) => f.storedName))]

      if (fileIds.length > 0) {
        tx.update(users)
          .set({ avatarFileId: null })
          .where(inArray(users.avatarFileId, fileIds))
          .run()
        tx.update(invoices).set({ fileId: null }).where(inArray(invoices.fileId, fileIds)).run()
      }
      if (companyCourseIds.length > 0) {
        tx.delete(invoices).where(inArray(invoices.courseId, companyCourseIds)).run()
        tx.delete(ratings).where(inArray(ratings.courseId, companyCourseIds)).run()
      }
      tx.delete(ratings).where(eq(ratings.companyId, companyId)).run()
      if (fileIds.length > 0) tx.delete(files).where(inArray(files.id, fileIds)).run()
      if (companyUserIds.length > 0) tx.delete(users).where(inArray(users.id, companyUserIds)).run()
      tx.delete(companies).where(eq(companies.id, companyId)).run()

      const nowIso = nowUtcIso()
      const strippedLabels = stripLabelsFromCoursesAndTemplatesInTx(tx, companyLabelNames, nowIso)
      insertAuditLogInTx(tx, {
        actor,
        action: 'company.deleted',
        entityType: 'company',
        entityId: companyId,
        summary: `Cascading delete of company ${company.name} (${company.code})`,
        details: {
          deletedUsers: companyUserIds.length,
          deletedCourses: companyCourseIds.length,
          deletedTemplates: companyTemplateIds.length,
          deletedFiles: fileIds.length,
          strippedLabelRefs: strippedLabels.updatedCourses + strippedLabels.updatedTemplates,
        },
        nowIso,
      })
      enqueueEmailsInTx(
        tx,
        [...getActiveManagementEmailsInTx(tx), company.contactEmail],
        `[Luminovia] Unternehmen gelöscht: ${company.name} (${company.code})`,
        `Das Unternehmen "${company.name}" (${company.code}) wurde von ${actor.name} vollständig gelöscht.`,
        undefined,
        nowIso,
        { category: 'system', link: '/directory' },
      )
      return { deletedCompanyId: companyId, storedFileNames, companyCourseIds, companyUserIds }
    },
    { behavior: 'immediate' },
  )
  purgeChangeRequestsForScope({ companyId, courseIds: result.companyCourseIds }, db)
  purgeAccessRemindersForCourses(result.companyCourseIds, db)
  revokeInviteTokensForUsers(result.companyUserIds)
  return {
    deletedCompanyId: result.deletedCompanyId,
    storedFileNames: result.storedFileNames,
    deletedUserIds: result.companyUserIds,
  }
}

export function blockLecturerForCompany(
  actor: SessionActor,
  companyId: string,
  input: BlockLecturerInput,
  db: AppDatabase = getDb().db,
): { blocked: true; alreadyBlocked: boolean; block: CompanyBlockDto } {
  if (isLecturerRole(actor.role)) {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot manage company blocks')
  }
  if (actor.role === 'company' && actor.companyId !== companyId) {
    throw new DaoError(403, 'FORBIDDEN', 'You can only manage blocks for your own company')
  }

  return db.transaction(
    (tx) => {
      const company = tx.select().from(companies).where(eq(companies.id, companyId)).get()
      if (!company) {
        throw new DaoError(404, 'COMPANY_NOT_FOUND', 'Company not found')
      }
      const lecturer = tx
        .select()
        .from(users)
        .where(and(eq(users.id, input.lecturerId), isLecturerUserSql()))
        .get()
      if (!lecturer) {
        throw new DaoError(404, 'LECTURER_NOT_FOUND', 'Lecturer not found')
      }

      if (actor.role === 'company') {
        const todayBerlin = formatBerlinDate()
        const activeCourses = tx
          .select({ firstStartDate: courses.firstStartDate, lastEndDate: courses.lastEndDate })
          .from(courses)
          .where(
            and(
              eq(courses.companyId, companyId),
              eq(courses.lecturerId, input.lecturerId),
              eq(courses.status, 'assigned'),
            ),
          )
          .all()
        const hasSoonCourse = activeCourses.some(
          (c) =>
            c.lastEndDate >= todayBerlin &&
            daysBetweenBerlinDates(todayBerlin, c.firstStartDate) < COMPANY_DELETE_MIN_DAYS_BEFORE,
        )
        if (hasSoonCourse) {
          throw new DaoError(
            409,
            'BLOCK_DEADLINE_PASSED',
            'Dieser Dozent unterrichtet einen Kurs Ihres Unternehmens mit Start in weniger als 7 Tagen. Bitte stellen Sie einen Änderungsantrag an das Management.',
          )
        }
      }

      const existing = tx
        .select()
        .from(companyLecturerBlocks)
        .where(
          and(
            eq(companyLecturerBlocks.companyId, companyId),
            eq(companyLecturerBlocks.lecturerId, input.lecturerId),
          ),
        )
        .get()

      if (existing) {
        return {
          blocked: true as const,
          alreadyBlocked: true,
          block: {
            id: existing.id,
            companyId: existing.companyId,
            companyName: company.name,
            lecturerId: existing.lecturerId,
            lecturerName: lecturer.name,
            lecturerEmail: lecturer.email,
            reason: existing.reason,
            createdByUserId: existing.createdByUserId,
            createdAt: existing.createdAt,
          },
        }
      }

      const nowIso = nowUtcIso()
      const blockId = randomUUID()
      const reason = input.reason.trim()

      tx.insert(companyLecturerBlocks)
        .values({
          id: blockId,
          companyId,
          lecturerId: input.lecturerId,
          reason,
          createdByUserId: actor.id,
          createdAt: nowIso,
        })
        .onConflictDoNothing()
        .run()

      const todayBerlin = formatBerlinDate()
      const affectedCourses = tx
        .select()
        .from(courses)
        .where(
          and(
            eq(courses.companyId, companyId),
            eq(courses.lecturerId, input.lecturerId),
            eq(courses.status, 'assigned'),
          ),
        )
        .all()
        .filter((c) => c.lastEndDate >= todayBerlin)
      for (const c of affectedCourses) {
        reopenAssignedCourseInTx(tx, c, company, nowIso, input.lecturerId)
      }
      const companyAssignedIds = tx
        .select({ id: courses.id })
        .from(courses)
        .where(and(eq(courses.companyId, companyId), eq(courses.status, 'assigned')))
        .all()
        .filter((c) => c.id)
        .map((c) => c.id)
      if (companyAssignedIds.length > 0) {
        tx.update(courseSessions)
          .set({ lecturerId: null })
          .where(
            and(
              inArray(courseSessions.courseId, companyAssignedIds),
              eq(courseSessions.lecturerId, input.lecturerId),
            ),
          )
          .run()
      }

      insertAuditLogInTx(tx, {
        actor,
        action: 'company.lecturer_blocked',
        entityType: 'company_lecturer_block',
        entityId: blockId,
        summary: `Blocked lecturer ${lecturer.name} for ${company.name}`,
        details: {
          companyId,
          lecturerId: input.lecturerId,
          reason,
          reopenedCourses: affectedCourses.length,
        },
        nowIso,
      })

      const managementEmails = getActiveManagementEmailsInTx(tx)
      enqueueEmailsInTx(
        tx,
        managementEmails,
        `[Luminovia] Dozent gesperrt: ${lecturer.name} (${company.name})`,
        `Unternehmen: ${company.name}\nDozent: ${lecturer.name} (${lecturer.email})\nDurchgeführt von: ${actor.name} (${actor.email})\nGrund: ${reason || 'Nicht angegeben'}\n\nDer Dozent sieht ab sofort keine offenen Kurse dieses Unternehmens mehr.`,
        undefined,
        nowIso,
        { category: 'course', link: '/directory' },
      )

      return {
        blocked: true as const,
        alreadyBlocked: false,
        block: {
          id: blockId,
          companyId,
          companyName: company.name,
          lecturerId: input.lecturerId,
          lecturerName: lecturer.name,
          lecturerEmail: lecturer.email,
          reason,
          createdByUserId: actor.id,
          createdAt: nowIso,
        },
      }
    },
    { behavior: 'immediate' },
  )
}

export function unblockLecturerForCompany(
  actor: SessionActor,
  companyId: string,
  lecturerId: string,
  db: AppDatabase = getDb().db,
): { unblocked: boolean } {
  if (isLecturerRole(actor.role)) {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot manage company blocks')
  }
  if (actor.role === 'company' && actor.companyId !== companyId) {
    throw new DaoError(403, 'FORBIDDEN', 'You can only manage blocks for your own company')
  }

  return db.transaction(
    (tx) => {
      const deleted = tx
        .delete(companyLecturerBlocks)
        .where(
          and(
            eq(companyLecturerBlocks.companyId, companyId),
            eq(companyLecturerBlocks.lecturerId, lecturerId),
          ),
        )
        .returning()
        .get()

      if (deleted) {
        const nowIso = nowUtcIso()
        const comp = tx
          .select({ name: companies.name, contactEmail: companies.contactEmail })
          .from(companies)
          .where(eq(companies.id, companyId))
          .get()
        const lec = tx
          .select({ name: users.name, email: users.email })
          .from(users)
          .where(eq(users.id, lecturerId))
          .get()
        insertAuditLogInTx(tx, {
          actor,
          action: 'company.lecturer_unblocked',
          entityType: 'company_lecturer_block',
          entityId: deleted.id,
          summary: `Unblocked lecturer ${lecturerId} for company ${companyId}`,
          details: { companyId, lecturerId },
          nowIso,
        })
        enqueueEmailsInTx(
          tx,
          [
            ...getActiveManagementEmailsInTx(tx),
            ...(comp ? [comp.contactEmail] : []),
            ...(lec ? [lec.email] : []),
          ],
          `[Luminovia] Sperre aufgehoben: ${lec?.name ?? lecturerId}`,
          `Die Sperre für Dozent ${lec?.name ?? lecturerId} bei ${comp?.name ?? companyId} wurde aufgehoben.`,
          undefined,
          nowIso,
          { category: 'course', link: '/directory' },
        )
      }

      return { unblocked: Boolean(deleted) }
    },
    { behavior: 'immediate' },
  )
}

export function listCompanyBlocks(
  actor: SessionActor,
  companyId?: string,
  db: AppDatabase = getDb().db,
): CompanyBlockDto[] {
  if (isLecturerRole(actor.role)) {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot list company blocks')
  }
  if (actor.role === 'company' && companyId !== undefined && actor.companyId !== companyId) {
    throw new DaoError(403, 'FORBIDDEN', 'You can only view blocks for your own company')
  }
  const targetCompanyId = actor.role === 'company' ? actor.companyId : companyId
  if (actor.role === 'company' && !targetCompanyId) return []

  const rows = targetCompanyId
    ? db
        .select()
        .from(companyLecturerBlocks)
        .where(eq(companyLecturerBlocks.companyId, targetCompanyId))
        .orderBy(desc(companyLecturerBlocks.createdAt))
        .all()
    : db.select().from(companyLecturerBlocks).orderBy(desc(companyLecturerBlocks.createdAt)).all()

  const compMap = new Map(
    db
      .select({ id: companies.id, name: companies.name })
      .from(companies)
      .all()
      .map((c) => [c.id, c.name]),
  )
  const userMap = new Map(
    db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .all()
      .map((u) => [u.id, u]),
  )

  return rows.map((b) => ({
    id: b.id,
    companyId: b.companyId,
    companyName: compMap.get(b.companyId) ?? 'Unknown',
    lecturerId: b.lecturerId,
    lecturerName: userMap.get(b.lecturerId)?.name ?? 'Unknown',
    lecturerEmail: userMap.get(b.lecturerId)?.email ?? '',
    reason: b.reason,
    createdByUserId: b.createdByUserId,
    createdAt: b.createdAt,
  }))
}
