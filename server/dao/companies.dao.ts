import { randomUUID } from 'node:crypto'
import { and, asc, count, eq, inArray, isNull, ne, notInArray, or } from 'drizzle-orm'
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
import type { CreateCompanyInput, UpdateCompanyInput } from '../../shared/schemas/auth'
import { isLecturerRole, isManagementRole, resolveAutoTone } from '../../shared/schemas/common'
import type { CoursePayoutMode, LuminoviaTone } from '../../shared/schemas/common'
import { nowUtcIso } from '../../shared/utils/dates'
import {
  DaoError,
  enqueueEmailsInTx,
  getActiveManagementEmailsInTx,
  insertAuditLogInTx,
  isSqliteUniqueError,
  requireAdmin,
  requireManagement,
  safeJsonParse,
} from './audit.dao'
import type { SessionActor } from './audit.dao'
import { purgeAccessRemindersForCourses } from '../utils/audit-file'
import { revokeInviteTokensForUsers } from '../utils/invite-tokens'
import { stripLabelsFromCoursesAndTemplatesInTx } from './cascade-cleanup.dao'
import { purgeChangeRequestsForScope } from './change-requests.dao'
import {
  getBlockedCompanyIdsForLecturer,
  getBlockedLecturerIdsForCompany,
  blockLecturerForCompany,
  listCompanyBlocks,
  unblockLecturerForCompany,
} from './company-blocks.dao'
import type { CompanyBlockDto } from './company-blocks.dao'

export { blockLecturerForCompany, listCompanyBlocks, unblockLecturerForCompany }
export type { CompanyBlockDto }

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
        isNull(courses.archivedAt),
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
    const blockedIds = getBlockedCompanyIdsForLecturer(db, actor.id)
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
      ? getBlockedLecturerIdsForCompany(db, companyId)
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
            .select({ role: users.role, companyId: users.companyId })
            .from(users)
            .where(eq(users.email, nextContactEmail))
            .get()
          if (
            conflictingUser &&
            (conflictingUser.role !== 'company' || conflictingUser.companyId !== companyId)
          ) {
            throw new DaoError(409, 'EMAIL_CONFLICT', 'Contact email belongs to another account')
          }
          const conflictingCompany = tx
            .select({ id: companies.id })
            .from(companies)
            .where(eq(companies.contactEmail, nextContactEmail))
            .get()
          if (conflictingCompany && conflictingCompany.id !== companyId) {
            throw new DaoError(
              409,
              'EMAIL_CONFLICT',
              'Contact email is already used by another company',
            )
          }
        }
        const nextDefMode =
          isMgmt && input.defaultLecturerPayoutMode !== undefined
            ? input.defaultLecturerPayoutMode
            : existing.defaultLecturerPayoutMode
        const nextDefVal =
          isMgmt && input.defaultLecturerPayoutValue !== undefined
            ? input.defaultLecturerPayoutValue
            : existing.defaultLecturerPayoutValue
        const nextDefSen =
          isMgmt && input.defaultSeniorPayoutValue !== undefined
            ? input.defaultSeniorPayoutValue
            : existing.defaultSeniorPayoutValue
        if (nextDefMode === 'percent' && ((nextDefVal ?? 0) > 10000 || (nextDefSen ?? 0) > 10000)) {
          throw new DaoError(
            400,
            'INVALID_PAYOUT_PERCENT',
            'Percentage payout values cannot exceed 100% (10000 bps)',
          )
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
  const { dto, revokedUserIds } = db.transaction(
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

      const revokedIds: string[] = []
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
          revokedIds.push(u.id)
        }
      }

      insertAuditLogInTx(tx, {
        actor,
        action: isActive ? 'company.activated' : 'company.deactivated',
        entityType: 'company',
        entityId: companyId,
        summary: `${isActive ? 'Unlocked' : 'Locked'} company ${updated.name} (${updated.code})`,
        details: { isActive, revokedUsers: revokedIds.length },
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
      const blockedIds = getBlockedLecturerIdsForCompany(tx, companyId)

      return {
        dto: mapCompanyDto(actor, updated, Number(courseCount), blockedIds),
        revokedUserIds: revokedIds,
      }
    },
    { behavior: 'immediate' },
  )
  if (revokedUserIds.length > 0) {
    revokeInviteTokensForUsers(revokedUserIds)
  }
  return dto
}

export function deleteCompanyCascading(
  actor: SessionActor,
  companyId: string,
  db: AppDatabase = getDb().db,
): {
  deletedCompanyId: string
  storedFileNames: string[]
  deletedUserIds: string[]
  preservedStoredNames: string[]
} {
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
      const companyUserIdSet = new Set(companyUserIds)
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
      const candidateFiles = tx
        .select({
          id: files.id,
          ownerUserId: files.ownerUserId,
          category: files.category,
          storedName: files.storedName,
        })
        .from(files)
        .where(or(...fileConditions))
        .all()
      // Preserve lecturers' private documents (cv, qualification, avatar, invoice) while deleting company-owned files & materials.
      const filesToDelete = candidateFiles.filter(
        (f) => companyUserIdSet.has(f.ownerUserId) || f.category === 'material',
      )
      const filesToUnlink = candidateFiles.filter(
        (f) => !companyUserIdSet.has(f.ownerUserId) && f.category !== 'material',
      )
      const filesToUnlinkIds = filesToUnlink.map((f) => f.id)
      const preservedStoredNames = [...new Set(filesToUnlink.map((f) => f.storedName))]
      const fileIds = filesToDelete.map((f) => f.id)
      const storedFileNames = [...new Set(filesToDelete.map((f) => f.storedName))]

      if (filesToUnlinkIds.length > 0) {
        tx.update(files)
          .set({ companyId: null, courseId: null, templateId: null })
          .where(inArray(files.id, filesToUnlinkIds))
          .run()
      }
      if (fileIds.length > 0) {
        tx.update(users)
          .set({ avatarFileId: null })
          .where(inArray(users.avatarFileId, fileIds))
          .run()
        tx.update(companies)
          .set({ logoFileId: null })
          .where(inArray(companies.logoFileId, fileIds))
          .run()
        tx.update(invoices).set({ fileId: null }).where(inArray(invoices.fileId, fileIds)).run()
      }
      if (companyCourseIds.length > 0) {
        // Keep lecturer invoices intact for accounting history; unlink courseId only.
        tx.update(invoices)
          .set({ courseId: null })
          .where(inArray(invoices.courseId, companyCourseIds))
          .run()
        tx.delete(ratings).where(inArray(ratings.courseId, companyCourseIds)).run()
      }
      tx.delete(ratings).where(eq(ratings.companyId, companyId)).run()
      if (fileIds.length > 0) tx.delete(files).where(inArray(files.id, fileIds)).run()
      if (companyUserIds.length > 0) tx.delete(users).where(inArray(users.id, companyUserIds)).run()

      const nowIso = nowUtcIso()
      let sharedLabelNames = new Set<string>()
      if (companyLabelNames.length > 0) {
        const lowerTargets = new Set(companyLabelNames.map((n) => n.trim().toLowerCase()))
        const otherCourseLabels = tx
          .select({ labelsJson: courses.labelsJson })
          .from(courses)
          .where(and(ne(courses.companyId, companyId), ne(courses.labelsJson, '[]')))
          .all()
        const otherTplLabels = tx
          .select({ labelsJson: courseTemplates.labelsJson })
          .from(courseTemplates)
          .where(
            and(ne(courseTemplates.companyId, companyId), ne(courseTemplates.labelsJson, '[]')),
          )
          .all()
        for (const r of [...otherCourseLabels, ...otherTplLabels]) {
          for (const lbl of safeJsonParse<unknown[]>(r.labelsJson, [])) {
            if (typeof lbl === 'string' && lowerTargets.has(lbl.trim().toLowerCase())) {
              sharedLabelNames.add(lbl.trim().toLowerCase())
            }
          }
        }
        const sharedToPromote = companyLabelNames.filter((n) =>
          sharedLabelNames.has(n.trim().toLowerCase()),
        )
        if (sharedToPromote.length > 0) {
          tx.update(courseLabels)
            .set({ companyId: null })
            .where(
              and(
                eq(courseLabels.companyId, companyId),
                inArray(courseLabels.name, sharedToPromote),
              ),
            )
            .run()
        }
      }
      const unsharedLabels = companyLabelNames.filter(
        (n) => !sharedLabelNames.has(n.trim().toLowerCase()),
      )
      const strippedLabels = stripLabelsFromCoursesAndTemplatesInTx(
        tx,
        unsharedLabels,
        nowIso,
        companyId,
      )
      tx.delete(companies).where(eq(companies.id, companyId)).run()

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
          preservedLecturerFiles: filesToUnlinkIds.length,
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
      return {
        deletedCompanyId: companyId,
        storedFileNames,
        preservedStoredNames,
        companyCourseIds,
        companyUserIds,
      }
    },
    { behavior: 'immediate' },
  )
  purgeChangeRequestsForScope(
    { companyId, courseIds: result.companyCourseIds, userIds: result.companyUserIds },
    db,
  )
  purgeAccessRemindersForCourses(result.companyCourseIds, db)
  revokeInviteTokensForUsers(result.companyUserIds)
  return {
    deletedCompanyId: result.deletedCompanyId,
    storedFileNames: result.storedFileNames,
    deletedUserIds: result.companyUserIds,
    preservedStoredNames: result.preservedStoredNames,
  }
}
