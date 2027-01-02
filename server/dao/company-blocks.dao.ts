import { randomUUID } from 'node:crypto'
import { and, desc, eq } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, companyLecturerBlocks, users } from '../db/schema'
import type { CompanyRow } from '../db/schema'
import type { BlockLecturerInput } from '../../shared/schemas/auth'
import { isLecturerRole } from '../../shared/schemas/common'
import { formatBerlinDate, nowUtcIso } from '../../shared/utils/dates'
import {
  DaoError,
  enqueueEmailsInTx,
  getActiveManagementEmailsInTx,
  insertAuditLogInTx,
  isLecturerUserSql,
} from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'
import {
  assertNoShortNoticeCompanyRemovalInTx,
  cleanupBlockedLecturerForCompanyInTx,
} from './cascade-cleanup.dao'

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

export function getBlockedCompanyIdsForLecturer(dbOrTx: DbOrTx, lecturerId: string): string[] {
  return dbOrTx
    .select({ companyId: companyLecturerBlocks.companyId })
    .from(companyLecturerBlocks)
    .where(eq(companyLecturerBlocks.lecturerId, lecturerId))
    .all()
    .map((b) => b.companyId)
}

export function getBlockedLecturerIdsForCompany(dbOrTx: DbOrTx, companyId: string): string[] {
  return dbOrTx
    .select({ lecturerId: companyLecturerBlocks.lecturerId })
    .from(companyLecturerBlocks)
    .where(eq(companyLecturerBlocks.companyId, companyId))
    .all()
    .map((b) => b.lecturerId)
}

export function insertCompanyBlockAndCleanupInTx(
  tx: DbOrTx,
  params: {
    company: CompanyRow | undefined
    companyId: string
    lecturerId: string
    reason: string
    createdByUserId: string | null
    nowIso: string
    todayBerlin?: string
  },
): {
  blockId: string
  alreadyBlocked: boolean
  reopenedCourses: ReturnType<typeof cleanupBlockedLecturerForCompanyInTx>['reopenedCourses']
} {
  const existing = tx
    .select()
    .from(companyLecturerBlocks)
    .where(
      and(
        eq(companyLecturerBlocks.companyId, params.companyId),
        eq(companyLecturerBlocks.lecturerId, params.lecturerId),
      ),
    )
    .get()
  if (existing) {
    return { blockId: existing.id, alreadyBlocked: true, reopenedCourses: [] }
  }
  const blockId = randomUUID()
  tx.insert(companyLecturerBlocks)
    .values({
      id: blockId,
      companyId: params.companyId,
      lecturerId: params.lecturerId,
      reason: params.reason,
      createdByUserId: params.createdByUserId,
      createdAt: params.nowIso,
    })
    .onConflictDoNothing()
    .run()
  const { reopenedCourses } = cleanupBlockedLecturerForCompanyInTx(
    tx,
    params.company,
    params.companyId,
    params.lecturerId,
    params.todayBerlin ?? formatBerlinDate(),
    params.nowIso,
  )
  return { blockId, alreadyBlocked: false, reopenedCourses }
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
        assertNoShortNoticeCompanyRemovalInTx(tx, companyId, input.lecturerId, formatBerlinDate())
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
      const reason = input.reason.trim()
      const { blockId, reopenedCourses: affectedCourses } = insertCompanyBlockAndCleanupInTx(tx, {
        company,
        companyId,
        lecturerId: input.lecturerId,
        reason,
        createdByUserId: actor.id,
        nowIso,
      })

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

      enqueueEmailsInTx(
        tx,
        getActiveManagementEmailsInTx(tx),
        `[Luminovia] Dozent gesperrt: ${lecturer.name} (${company.name})`,
        `Unternehmen: ${company.name}\nDozent: ${lecturer.name} (${lecturer.email})\nDurchgeführt von: ${actor.name} (${actor.email})\nGrund: ${reason || 'Nicht angegeben'}\n\nDer Dozent sieht ab sofort keine offenen Kurse dieses Unternehmens mehr.`,
        undefined,
        nowIso,
        { category: 'course', link: '/directory' },
      )
      for (const course of affectedCourses) {
        enqueueEmailsInTx(
          tx,
          [lecturer.email],
          `[Luminovia] Kurszuweisung aufgehoben: ${course.title} (${course.courseCode})`,
          `Ihre Zuweisung für den Kurs "${course.title}" (${course.courseCode}) bei ${company.name} wurde im Rahmen einer Sperre aufgehoben.`,
          undefined,
          nowIso,
          { category: 'course', link: '/board' },
        )
      }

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
