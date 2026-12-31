import { randomUUID } from 'node:crypto'
import { and, asc, count, desc, eq, inArray } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import {
  companies,
  companyLecturerBlocks,
  courses,
  courseSessions,
  courseTemplates,
  files,
  invoices,
  jobs,
  lecturerProfiles,
  ratings,
  supportMessages,
  supportTickets,
  users,
} from '../db/schema'
import type { CourseSessionRow, JobRow } from '../db/schema'
import type {
  CreateUserInput,
  UpdateAdminUserInput,
  UpdateBasicProfileInput,
} from '../../shared/schemas/auth'
import type { CourseStatus, PayoutModeType, UserRole } from '../../shared/schemas/common'
import { nowUtcIso } from '../../shared/utils/dates'
import {
  DaoError,
  insertAuditLogInTx,
  isSqliteUniqueError,
  requireAdmin,
  safeJsonParse,
} from './audit.dao'
import type { SessionActor } from './audit.dao'
import { mapCompanyDto } from './companies.dao'
import type { CompanyDto } from './companies.dao'

export interface AuthUserRecord {
  id: string
  email: string
  name: string
  role: UserRole
  companyId: string | null
  passwordHash: string
  bio: string
  avatarFileId: string | null
  isActive: boolean
  companyIsActive: boolean
  sessionVersion: number
}

export interface VerifiedSessionUser {
  id: string
  email: string
  name: string
  role: UserRole
  companyId: string | null
  bio: string
  avatarFileId: string | null
  sessionVersion: number
}

export interface SafeUserDto {
  id: string
  email: string
  name: string
  role: UserRole
  companyId: string | null
  companyName: string | null
  bio: string
  avatarFileId: string | null
  isActive: boolean
  sessionVersion: number
  icsToken?: string | null
  payoutMode?: PayoutModeType
  payoutValue?: number
  createdAt: string
  updatedAt: string
}

export interface JobDto {
  id: string
  type: string
  payload: unknown
  status: JobRow['status']
  attempts: number
  maxAttempts: number
  runAfter: string
  lockedUntil: string | null
  lastError: string | null
  createdAt: string
  updatedAt: string
}

export interface JobCountsDto {
  pending: number
  processing: number
  completed: number
  failed: number
  total: number
}

export interface IcsCourseDto {
  id: string
  courseCode: string
  title: string
  description: string
  status: CourseStatus
  companyName: string
  accessType: 'company_credentials' | 'meeting_link'
  meetingLink: string | null
  sessions: CourseSessionRow[]
}

function generateIcsToken(): string {
  return randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '').slice(0, 8)
}

export function findUserForLogin(
  email: string,
  db: AppDatabase = getDb().db,
): AuthUserRecord | null {
  const normalized = email.trim().toLowerCase()
  const row = db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      companyId: users.companyId,
      passwordHash: users.passwordHash,
      bio: users.bio,
      avatarFileId: users.avatarFileId,
      isActive: users.isActive,
      sessionVersion: users.sessionVersion,
    })
    .from(users)
    .where(eq(users.email, normalized))
    .get()

  if (!row) return null

  let companyIsActive = true
  if (row.companyId) {
    const comp = db
      .select({ isActive: companies.isActive })
      .from(companies)
      .where(eq(companies.id, row.companyId))
      .get()
    companyIsActive = comp ? comp.isActive : false
  }

  return { ...row, companyIsActive }
}

export function verifySessionUser(
  userId: string,
  sessionVersion: number,
  db: AppDatabase = getDb().db,
): VerifiedSessionUser | null {
  const row = db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      companyId: users.companyId,
      bio: users.bio,
      avatarFileId: users.avatarFileId,
      isActive: users.isActive,
      sessionVersion: users.sessionVersion,
    })
    .from(users)
    .where(eq(users.id, userId))
    .get()

  if (!row || !row.isActive || row.sessionVersion !== sessionVersion) {
    return null
  }

  if (row.companyId) {
    const comp = db
      .select({ isActive: companies.isActive })
      .from(companies)
      .where(eq(companies.id, row.companyId))
      .get()
    if (!comp || !comp.isActive) {
      return null
    }
  }

  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    companyId: row.companyId,
    bio: row.bio,
    avatarFileId: row.avatarFileId,
    sessionVersion: row.sessionVersion,
  }
}

export function getUserProfile(
  actor: SessionActor,
  db: AppDatabase = getDb().db,
): {
  user: SafeUserDto
  company: CompanyDto | null
  lecturerProfile: {
    headline: string
    bio: string
    qualificationsText: string
    skills: string[]
    phone: string
    city: string
    website: string
    payoutMode: PayoutModeType
    payoutValue: number
  } | null
} {
  const userRow = db.select().from(users).where(eq(users.id, actor.id)).get()
  if (!userRow) {
    throw new DaoError(404, 'USER_NOT_FOUND', 'User not found')
  }

  let companyDto: CompanyDto | null = null
  if (userRow.companyId) {
    const companyRow = db.select().from(companies).where(eq(companies.id, userRow.companyId)).get()
    if (companyRow) {
      const courseCount = db
        .select({ count: count() })
        .from(courses)
        .where(eq(courses.companyId, companyRow.id))
        .get()?.count
      const blocks = db
        .select({ lecturerId: companyLecturerBlocks.lecturerId })
        .from(companyLecturerBlocks)
        .where(eq(companyLecturerBlocks.companyId, companyRow.id))
        .all()
        .map((b) => b.lecturerId)
      companyDto = mapCompanyDto(actor, companyRow, Number(courseCount ?? 0), blocks)
    }
  }

  let profileDto: {
    headline: string
    bio: string
    qualificationsText: string
    skills: string[]
    phone: string
    city: string
    website: string
    payoutMode: PayoutModeType
    payoutValue: number
  } | null = null

  if (userRow.role === 'lecturer') {
    const profile = db
      .select()
      .from(lecturerProfiles)
      .where(eq(lecturerProfiles.userId, userRow.id))
      .get()
    profileDto = {
      headline: profile?.headline ?? '',
      bio: profile?.bio || userRow.bio || '',
      qualificationsText: profile?.qualificationsText ?? '',
      skills: safeJsonParse<string[]>(profile?.skillsJson ?? '[]', []),
      phone: profile?.phone ?? '',
      city: profile?.city ?? '',
      website: profile?.website ?? '',
      payoutMode: profile?.payoutMode ?? 'percent',
      payoutValue: profile?.payoutValue ?? 5000,
    }
  }

  return {
    user: {
      id: userRow.id,
      email: userRow.email,
      name: userRow.name,
      role: userRow.role,
      companyId: userRow.companyId,
      companyName: companyDto?.name ?? null,
      bio: userRow.bio,
      avatarFileId: userRow.avatarFileId,
      isActive: userRow.isActive,
      sessionVersion: userRow.sessionVersion,
      icsToken: userRow.icsToken,
      payoutMode: profileDto?.payoutMode,
      payoutValue: profileDto?.payoutValue,
      createdAt: userRow.createdAt,
      updatedAt: userRow.updatedAt,
    },
    company: companyDto,
    lecturerProfile: profileDto,
  }
}

export function updateOwnBasicProfile(
  actor: SessionActor,
  input: UpdateBasicProfileInput,
  db: AppDatabase = getDb().db,
): SafeUserDto {
  return db.transaction(
    (tx) => {
      const existing = tx.select().from(users).where(eq(users.id, actor.id)).get()
      if (!existing) {
        throw new DaoError(404, 'USER_NOT_FOUND', 'User not found')
      }
      const nowIso = nowUtcIso()
      const updated = tx
        .update(users)
        .set({
          name: input.name && input.name.trim() ? input.name.trim() : existing.name,
          bio: input.bio !== undefined ? input.bio.trim() : existing.bio,
          updatedAt: nowIso,
        })
        .where(eq(users.id, actor.id))
        .returning()
        .get()
      if (!updated) {
        throw new DaoError(500, 'USER_UPDATE_FAILED', 'Failed to update profile')
      }

      insertAuditLogInTx(tx, {
        actor,
        action: 'user.profile_updated',
        entityType: 'user',
        entityId: actor.id,
        summary: `Updated basic profile for ${updated.email}`,
        details: { fields: Object.keys(input) },
        nowIso,
      })

      return {
        id: updated.id,
        email: updated.email,
        name: updated.name,
        role: updated.role,
        companyId: updated.companyId,
        companyName: null,
        bio: updated.bio,
        avatarFileId: updated.avatarFileId,
        isActive: updated.isActive,
        sessionVersion: updated.sessionVersion,
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
      }
    },
    { behavior: 'immediate' },
  )
}

export function listUsers(actor: SessionActor, db: AppDatabase = getDb().db): SafeUserDto[] {
  requireAdmin(actor)
  const userRows = db.select().from(users).orderBy(asc(users.role), asc(users.name)).all()
  const companyMap = new Map(
    db
      .select({ id: companies.id, name: companies.name })
      .from(companies)
      .all()
      .map((c) => [c.id, c.name]),
  )
  const profileMap = new Map(
    db
      .select()
      .from(lecturerProfiles)
      .all()
      .map((p) => [p.userId, p]),
  )

  return userRows.map((row) => {
    const profile = profileMap.get(row.id)
    const dto: SafeUserDto = {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      companyId: row.companyId,
      companyName: row.companyId ? (companyMap.get(row.companyId) ?? null) : null,
      bio: row.bio,
      avatarFileId: row.avatarFileId,
      isActive: row.isActive,
      sessionVersion: row.sessionVersion,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }
    if (row.role === 'lecturer') {
      dto.payoutMode = profile?.payoutMode ?? 'percent'
      dto.payoutValue = profile?.payoutValue ?? 5000
    }
    return dto
  })
}

export function createUser(
  actor: SessionActor,
  input: CreateUserInput,
  passwordHash: string,
  db: AppDatabase = getDb().db,
): SafeUserDto {
  requireAdmin(actor)
  const normalizedEmail = input.email.trim().toLowerCase()
  if (input.payoutMode === 'percent' && (input.payoutValue ?? 5000) > 10000) {
    throw new DaoError(400, 'INVALID_PAYOUT', 'Percent payout cannot exceed 100% (10000 bps)')
  }

  try {
    return db.transaction(
      (tx) => {
        const existing = tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.email, normalizedEmail))
          .get()
        if (existing) {
          throw new DaoError(409, 'EMAIL_EXISTS', 'A user with this email already exists')
        }

        let companyName: string | null = null
        let companyId: string | null = input.companyId ?? null
        if (input.role === 'company') {
          if (!companyId) {
            throw new DaoError(400, 'COMPANY_REQUIRED', 'Company users must be linked to a company')
          }
          const comp = tx.select().from(companies).where(eq(companies.id, companyId)).get()
          if (!comp) {
            throw new DaoError(404, 'COMPANY_NOT_FOUND', 'Selected company does not exist')
          }
          companyName = comp.name
        } else {
          companyId = null
        }

        const nowIso = nowUtcIso()
        const id = randomUUID()
        const bio = input.bio?.trim() ?? ''
        const inserted = tx
          .insert(users)
          .values({
            id,
            email: normalizedEmail,
            name: input.name.trim(),
            role: input.role,
            companyId,
            passwordHash,
            bio,
            avatarFileId: null,
            isActive: true,
            sessionVersion: 1,
            icsToken: generateIcsToken(),
            createdAt: nowIso,
            updatedAt: nowIso,
          })
          .returning()
          .get()

        if (!inserted) {
          throw new DaoError(500, 'USER_CREATE_FAILED', 'Failed to create user')
        }

        let payoutMode: PayoutModeType | undefined
        let payoutValue: number | undefined
        if (input.role === 'lecturer') {
          payoutMode = input.payoutMode ?? 'percent'
          payoutValue = input.payoutValue ?? 5000
          tx.insert(lecturerProfiles)
            .values({
              userId: id,
              headline: input.headline?.trim() ?? '',
              bio,
              qualificationsText: '',
              skillsJson: '[]',
              phone: input.phone?.trim() ?? '',
              city: '',
              website: '',
              payoutMode,
              payoutValue,
              createdAt: nowIso,
              updatedAt: nowIso,
            })
            .run()
        }

        insertAuditLogInTx(tx, {
          actor,
          action: 'user.created',
          entityType: 'user',
          entityId: id,
          summary: `Created ${input.role} account for ${normalizedEmail}`,
          details: { role: input.role, companyId },
          nowIso,
        })

        return {
          id: inserted.id,
          email: inserted.email,
          name: inserted.name,
          role: inserted.role,
          companyId: inserted.companyId,
          companyName,
          bio: inserted.bio,
          avatarFileId: inserted.avatarFileId,
          isActive: inserted.isActive,
          sessionVersion: inserted.sessionVersion,
          payoutMode,
          payoutValue,
          createdAt: inserted.createdAt,
          updatedAt: inserted.updatedAt,
        }
      },
      { behavior: 'immediate' },
    )
  } catch (error) {
    if (error instanceof DaoError) throw error
    if (isSqliteUniqueError(error)) {
      throw new DaoError(409, 'EMAIL_EXISTS', 'A user with this email already exists')
    }
    throw error
  }
}

export function updateUserByAdmin(
  actor: SessionActor,
  userId: string,
  input: UpdateAdminUserInput,
  passwordHash?: string,
  db: AppDatabase = getDb().db,
): SafeUserDto {
  requireAdmin(actor)

  try {
    return db.transaction(
      (tx) => {
        const existing = tx.select().from(users).where(eq(users.id, userId)).get()
        if (!existing) {
          throw new DaoError(404, 'USER_NOT_FOUND', 'User not found')
        }

        const nextRole = input.role ?? existing.role
        if (actor.id === userId && nextRole !== 'admin') {
          throw new DaoError(409, 'CANNOT_DEMOTE_SELF', 'You cannot remove your own admin role')
        }

        const nextEmail =
          input.email !== undefined ? input.email.trim().toLowerCase() : existing.email
        if (nextEmail !== existing.email) {
          const conflict = tx
            .select({ id: users.id })
            .from(users)
            .where(eq(users.email, nextEmail))
            .get()
          if (conflict && conflict.id !== userId) {
            throw new DaoError(409, 'EMAIL_EXISTS', 'A user with this email already exists')
          }
        }

        let nextCompanyId: string | null = null
        let companyName: string | null = null
        if (nextRole === 'company') {
          nextCompanyId = input.companyId !== undefined ? input.companyId : existing.companyId
          if (!nextCompanyId) {
            throw new DaoError(400, 'COMPANY_REQUIRED', 'Company users must be linked to a company')
          }
          const comp = tx.select().from(companies).where(eq(companies.id, nextCompanyId)).get()
          if (!comp) {
            throw new DaoError(404, 'COMPANY_NOT_FOUND', 'Selected company does not exist')
          }
          companyName = comp.name
        }

        const nextName = input.name !== undefined ? input.name.trim() : existing.name
        const nextBio = input.bio !== undefined ? input.bio.trim() : existing.bio
        const shouldBumpSession =
          Boolean(passwordHash) ||
          nextRole !== existing.role ||
          nextCompanyId !== existing.companyId
        const nextSessionVersion = shouldBumpSession
          ? existing.sessionVersion + 1
          : existing.sessionVersion
        const nowIso = nowUtcIso()

        const updated = tx
          .update(users)
          .set({
            email: nextEmail,
            name: nextName,
            role: nextRole,
            companyId: nextCompanyId,
            bio: nextBio,
            ...(passwordHash ? { passwordHash } : {}),
            sessionVersion: nextSessionVersion,
            updatedAt: nowIso,
          })
          .where(eq(users.id, userId))
          .returning()
          .get()

        if (!updated) {
          throw new DaoError(500, 'USER_UPDATE_FAILED', 'Failed to update user')
        }

        let payoutMode: PayoutModeType | undefined
        let payoutValue: number | undefined
        if (nextRole === 'lecturer') {
          const existingProfile = tx
            .select()
            .from(lecturerProfiles)
            .where(eq(lecturerProfiles.userId, userId))
            .get()
          if (!existingProfile) {
            payoutMode = 'percent'
            payoutValue = 5000
            tx.insert(lecturerProfiles)
              .values({
                userId,
                headline: '',
                bio: nextBio,
                qualificationsText: '',
                skillsJson: '[]',
                phone: '',
                city: '',
                website: '',
                payoutMode,
                payoutValue,
                createdAt: nowIso,
                updatedAt: nowIso,
              })
              .run()
          } else {
            if (input.bio !== undefined) {
              tx.update(lecturerProfiles)
                .set({ bio: nextBio, updatedAt: nowIso })
                .where(eq(lecturerProfiles.userId, userId))
                .run()
            }
            payoutMode = existingProfile.payoutMode
            payoutValue = existingProfile.payoutValue
          }
        }

        insertAuditLogInTx(tx, {
          actor,
          action: 'user.updated',
          entityType: 'user',
          entityId: userId,
          summary: `Updated user ${updated.email} (${updated.role})`,
          details: {
            email: updated.email,
            role: updated.role,
            companyId: updated.companyId,
            passwordReset: Boolean(passwordHash),
            sessionBumped: shouldBumpSession,
          },
          nowIso,
        })

        return {
          id: updated.id,
          email: updated.email,
          name: updated.name,
          role: updated.role,
          companyId: updated.companyId,
          companyName,
          bio: updated.bio,
          avatarFileId: updated.avatarFileId,
          isActive: updated.isActive,
          sessionVersion: updated.sessionVersion,
          payoutMode,
          payoutValue,
          createdAt: updated.createdAt,
          updatedAt: updated.updatedAt,
        }
      },
      { behavior: 'immediate' },
    )
  } catch (error) {
    if (error instanceof DaoError) throw error
    if (isSqliteUniqueError(error)) {
      throw new DaoError(409, 'EMAIL_EXISTS', 'A user with this email already exists')
    }
    throw error
  }
}

export function updateUserStatus(
  actor: SessionActor,
  userId: string,
  isActive: boolean,
  db: AppDatabase = getDb().db,
): SafeUserDto {
  requireAdmin(actor)
  if (actor.id === userId && !isActive) {
    throw new DaoError(409, 'CANNOT_DEACTIVATE_SELF', 'You cannot deactivate your own account')
  }

  return db.transaction(
    (tx) => {
      const existing = tx.select().from(users).where(eq(users.id, userId)).get()
      if (!existing) {
        throw new DaoError(404, 'USER_NOT_FOUND', 'User not found')
      }
      const nowIso = nowUtcIso()
      const nextVersion = isActive ? existing.sessionVersion : existing.sessionVersion + 1
      const updated = tx
        .update(users)
        .set({
          isActive,
          sessionVersion: nextVersion,
          updatedAt: nowIso,
        })
        .where(eq(users.id, userId))
        .returning()
        .get()

      if (!updated) {
        throw new DaoError(500, 'USER_UPDATE_FAILED', 'Failed to update user status')
      }

      insertAuditLogInTx(tx, {
        actor,
        action: isActive ? 'user.activated' : 'user.deactivated',
        entityType: 'user',
        entityId: userId,
        summary: `${isActive ? 'Activated' : 'Deactivated'} user ${updated.email}`,
        details: { sessionVersion: nextVersion },
        nowIso,
      })

      return {
        id: updated.id,
        email: updated.email,
        name: updated.name,
        role: updated.role,
        companyId: updated.companyId,
        companyName: null,
        bio: updated.bio,
        avatarFileId: updated.avatarFileId,
        isActive: updated.isActive,
        sessionVersion: updated.sessionVersion,
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
      }
    },
    { behavior: 'immediate' },
  )
}

export function deleteUserCascading(
  actor: SessionActor,
  userId: string,
  db: AppDatabase = getDb().db,
): { deletedUserId: string; storedFileNames: string[] } {
  requireAdmin(actor)
  if (actor.id === userId) {
    throw new DaoError(409, 'CANNOT_DELETE_SELF', 'You cannot delete your own account')
  }

  return db.transaction(
    (tx) => {
      const existing = tx.select().from(users).where(eq(users.id, userId)).get()
      if (!existing) {
        throw new DaoError(404, 'USER_NOT_FOUND', 'User not found')
      }

      const nowIso = nowUtcIso()
      const ownedFiles = tx.select().from(files).where(eq(files.ownerUserId, userId)).all()
      const fileIds = ownedFiles.map((f) => f.id)
      const storedFileNames = ownedFiles.map((f) => f.storedName)

      if (fileIds.length > 0) {
        tx.update(companies)
          .set({ logoFileId: null })
          .where(inArray(companies.logoFileId, fileIds))
          .run()
        tx.update(invoices).set({ fileId: null }).where(inArray(invoices.fileId, fileIds)).run()
      }

      // Re-open currently assigned courses to the Job Board when their lecturer is deleted.
      tx.update(courses)
        .set({
          status: 'published',
          lecturerId: null,
          lecturerFeeCents: 0,
          termsConfirmedAt: null,
          reminderSentAt: null,
          updatedAt: nowIso,
        })
        .where(and(eq(courses.lecturerId, userId), eq(courses.status, 'assigned')))
        .run()
      tx.update(courses)
        .set({ lecturerId: null, updatedAt: nowIso })
        .where(eq(courses.lecturerId, userId))
        .run()

      const authoredTicketIds = tx
        .select({ id: supportTickets.id })
        .from(supportTickets)
        .where(eq(supportTickets.authorUserId, userId))
        .all()
        .map((t) => t.id)
      if (authoredTicketIds.length > 0) {
        tx.delete(supportMessages).where(inArray(supportMessages.ticketId, authoredTicketIds)).run()
        tx.delete(supportTickets).where(inArray(supportTickets.id, authoredTicketIds)).run()
      }
      tx.update(supportMessages)
        .set({ authorUserId: null })
        .where(eq(supportMessages.authorUserId, userId))
        .run()

      tx.delete(invoices).where(eq(invoices.lecturerId, userId)).run()
      tx.update(invoices).set({ paidByUserId: null }).where(eq(invoices.paidByUserId, userId)).run()

      tx.delete(ratings).where(eq(ratings.lecturerId, userId)).run()
      tx.update(ratings).set({ authorUserId: null }).where(eq(ratings.authorUserId, userId)).run()

      tx.delete(companyLecturerBlocks).where(eq(companyLecturerBlocks.lecturerId, userId)).run()
      tx.update(companyLecturerBlocks)
        .set({ createdByUserId: null })
        .where(eq(companyLecturerBlocks.createdByUserId, userId))
        .run()
      tx.update(courseTemplates)
        .set({ createdByUserId: null })
        .where(eq(courseTemplates.createdByUserId, userId))
        .run()

      tx.delete(files).where(eq(files.ownerUserId, userId)).run()
      tx.delete(lecturerProfiles).where(eq(lecturerProfiles.userId, userId)).run()
      tx.delete(users).where(eq(users.id, userId)).run()

      insertAuditLogInTx(tx, {
        actor,
        action: 'user.deleted',
        entityType: 'user',
        entityId: userId,
        summary: `Cascading delete of user ${existing.email} (${existing.role})`,
        details: { email: existing.email, role: existing.role, deletedFiles: fileIds.length },
        nowIso,
      })

      return { deletedUserId: userId, storedFileNames }
    },
    { behavior: 'immediate' },
  )
}

export function bumpSessionVersion(userId: string, db: AppDatabase = getDb().db): number {
  return db.transaction(
    (tx) => {
      const existing = tx
        .select({ sessionVersion: users.sessionVersion })
        .from(users)
        .where(eq(users.id, userId))
        .get()
      if (!existing) {
        throw new DaoError(404, 'USER_NOT_FOUND', 'User not found')
      }
      const nextVersion = existing.sessionVersion + 1
      const updated = tx
        .update(users)
        .set({ sessionVersion: nextVersion, updatedAt: nowUtcIso() })
        .where(eq(users.id, userId))
        .returning({ sessionVersion: users.sessionVersion })
        .get()
      if (!updated) {
        throw new DaoError(404, 'USER_NOT_FOUND', 'User not found')
      }
      return updated.sessionVersion
    },
    { behavior: 'immediate' },
  )
}

export function listJobs(limit = 100, db: AppDatabase = getDb().db): JobDto[] {
  const boundedLimit = Math.max(1, Math.min(1000, Math.floor(limit)))
  const rows = db.select().from(jobs).orderBy(desc(jobs.createdAt)).limit(boundedLimit).all()
  return rows.map((row) => ({
    id: row.id,
    type: row.type,
    payload: safeJsonParse<unknown>(row.payloadJson, {}),
    status: row.status,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    runAfter: row.runAfter,
    lockedUntil: row.lockedUntil,
    lastError: row.lastError,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }))
}

export function getJobCounts(db: AppDatabase = getDb().db): JobCountsDto {
  const rows = db
    .select({
      status: jobs.status,
      count: count(),
    })
    .from(jobs)
    .groupBy(jobs.status)
    .all()

  const counts: JobCountsDto = { pending: 0, processing: 0, completed: 0, failed: 0, total: 0 }
  for (const row of rows) {
    const c = Number(row.count)
    counts[row.status] = c
    counts.total += c
  }
  return counts
}

export function rotateIcsToken(
  actor: SessionActor,
  db: AppDatabase = getDb().db,
): { icsToken: string } {
  const nextToken = generateIcsToken()
  return db.transaction(
    (tx) => {
      const updated = tx
        .update(users)
        .set({ icsToken: nextToken, updatedAt: nowUtcIso() })
        .where(eq(users.id, actor.id))
        .returning({ icsToken: users.icsToken })
        .get()
      if (!updated) {
        throw new DaoError(404, 'USER_NOT_FOUND', 'User not found')
      }
      insertAuditLogInTx(tx, {
        actor,
        action: 'user.ics_token_rotated',
        entityType: 'user',
        entityId: actor.id,
        summary: `Rotated ICS calendar feed token for ${actor.email}`,
      })
      return { icsToken: nextToken }
    },
    { behavior: 'immediate' },
  )
}

export function findUserByIcsToken(
  token: string,
  db: AppDatabase = getDb().db,
): SessionActor | null {
  const cleaned = token.trim()
  if (!cleaned) return null
  const row = db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      companyId: users.companyId,
      isActive: users.isActive,
    })
    .from(users)
    .where(eq(users.icsToken, cleaned))
    .get()

  if (!row || !row.isActive) return null
  if (row.companyId) {
    const comp = db
      .select({ isActive: companies.isActive })
      .from(companies)
      .where(eq(companies.id, row.companyId))
      .get()
    if (!comp || !comp.isActive) return null
  }
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    companyId: row.companyId,
  }
}

export function listCoursesForIcs(
  user: SessionActor,
  db: AppDatabase = getDb().db,
): IcsCourseDto[] {
  let courseRows: (typeof courses.$inferSelect)[] = []

  if (user.role === 'admin') {
    courseRows = db
      .select()
      .from(courses)
      .where(inArray(courses.status, ['published', 'assigned', 'completed']))
      .orderBy(desc(courses.firstStartDate))
      .all()
  } else if (user.role === 'lecturer') {
    courseRows = db
      .select()
      .from(courses)
      .where(
        and(eq(courses.lecturerId, user.id), inArray(courses.status, ['assigned', 'completed'])),
      )
      .orderBy(desc(courses.firstStartDate))
      .all()
  } else if (user.role === 'company' && user.companyId) {
    courseRows = db
      .select()
      .from(courses)
      .where(
        and(
          eq(courses.companyId, user.companyId),
          inArray(courses.status, ['published', 'assigned', 'completed']),
        ),
      )
      .orderBy(desc(courses.firstStartDate))
      .all()
  }

  if (courseRows.length === 0) return []

  const companyMap = new Map(
    db
      .select({ id: companies.id, name: companies.name })
      .from(companies)
      .all()
      .map((c) => [c.id, c.name]),
  )

  const courseIds = courseRows.map((c) => c.id)
  const sessions = db
    .select()
    .from(courseSessions)
    .where(inArray(courseSessions.courseId, courseIds))
    .orderBy(asc(courseSessions.sortOrder), asc(courseSessions.startDate))
    .all()

  const sessionsByCourse = new Map<string, CourseSessionRow[]>()
  for (const s of sessions) {
    const arr = sessionsByCourse.get(s.courseId) ?? []
    arr.push(s)
    sessionsByCourse.set(s.courseId, arr)
  }

  return courseRows.map((c) => ({
    id: c.id,
    courseCode: c.courseCode,
    title: c.title,
    description: c.description,
    status: c.status,
    companyName: companyMap.get(c.companyId) ?? 'Luminovia',
    accessType: c.accessType,
    meetingLink: c.meetingLink,
    sessions: sessionsByCourse.get(c.id) ?? [],
  }))
}
