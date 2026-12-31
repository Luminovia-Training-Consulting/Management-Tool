import { randomUUID } from 'node:crypto'
import { and, asc, count, eq, inArray } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import {
  companies,
  companyLecturerBlocks,
  courses,
  courseTemplates,
  files,
  invoices,
  lecturerProfiles,
  notifications,
  ratings,
  supportMessages,
  supportTickets,
  users,
} from '../db/schema'
import type { UserRow } from '../db/schema'
import type {
  CreateUserInput,
  UpdateAdminUserInput,
  UpdateBasicProfileInput,
} from '../../shared/schemas/auth'
import type { PayoutModeType, UserRole } from '../../shared/schemas/common'
import { nowUtcIso } from '../../shared/utils/dates'
import {
  DaoError,
  enqueueEmailInTx,
  insertAuditLogInTx,
  isSqliteUniqueError,
  requireAdmin,
  safeJsonParse,
} from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'
import { generateIcsToken } from './calendar.dao'
import { mapCompanyDto } from './companies.dao'
import type { CompanyDto } from './companies.dao'

export type { IcsCourseDto } from './calendar.dao'
export { findUserByIcsToken, listCoursesForIcs, rotateIcsToken } from './calendar.dao'
export type { JobCountsDto, JobDto } from './jobs.dao'
export { getJobCounts, listJobs } from './jobs.dao'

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

function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function isCompanyActive(dbOrTx: DbOrTx, companyId: string | null): boolean {
  if (!companyId) return true
  const comp = dbOrTx
    .select({ isActive: companies.isActive })
    .from(companies)
    .where(eq(companies.id, companyId))
    .get()
  return Boolean(comp?.isActive)
}

function requireCompanyForRole(
  tx: DbOrTx,
  role: UserRole,
  candidateId: string | null,
): { companyId: string | null; companyName: string | null } {
  if (role !== 'company') return { companyId: null, companyName: null }
  if (!candidateId) {
    throw new DaoError(400, 'COMPANY_REQUIRED', 'Company users must be linked to a company')
  }
  const comp = tx.select().from(companies).where(eq(companies.id, candidateId)).get()
  if (!comp) throw new DaoError(404, 'COMPANY_NOT_FOUND', 'Selected company does not exist')
  return { companyId: candidateId, companyName: comp.name }
}

function insertDefaultLecturerProfile(
  tx: DbOrTx,
  input: {
    userId: string
    headline: string
    bio: string
    phone: string
    payoutMode: PayoutModeType
    payoutValue: number
    nowIso: string
  },
): void {
  tx.insert(lecturerProfiles)
    .values({
      userId: input.userId,
      headline: input.headline,
      bio: input.bio,
      qualificationsText: '',
      skillsJson: '[]',
      phone: input.phone,
      city: '',
      website: '',
      payoutMode: input.payoutMode,
      payoutValue: input.payoutValue,
      createdAt: input.nowIso,
      updatedAt: input.nowIso,
    })
    .run()
}

function mapSessionUser(row: UserRow): VerifiedSessionUser {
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

function mapSafeUserDto(
  row: UserRow,
  extra: {
    companyName?: string | null
    icsToken?: string | null
    payoutMode?: PayoutModeType
    payoutValue?: number
  } = {},
): SafeUserDto {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    companyId: row.companyId,
    companyName: extra.companyName ?? null,
    bio: row.bio,
    avatarFileId: row.avatarFileId,
    isActive: row.isActive,
    sessionVersion: row.sessionVersion,
    ...(extra.icsToken !== undefined ? { icsToken: extra.icsToken } : {}),
    ...(extra.payoutMode !== undefined ? { payoutMode: extra.payoutMode } : {}),
    ...(extra.payoutValue !== undefined ? { payoutValue: extra.payoutValue } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

export function findUserForLogin(
  email: string,
  db: AppDatabase = getDb().db,
): AuthUserRecord | null {
  const row = db.select().from(users).where(eq(users.email, email.trim().toLowerCase())).get()
  if (!row) return null
  return {
    ...mapSessionUser(row),
    passwordHash: row.passwordHash,
    isActive: row.isActive,
    companyIsActive: isCompanyActive(db, row.companyId),
  }
}

export function verifySessionUser(
  userId: string,
  sessionVersion: number,
  db: AppDatabase = getDb().db,
): VerifiedSessionUser | null {
  const row = db.select().from(users).where(eq(users.id, userId)).get()
  if (!row || !row.isActive || row.sessionVersion !== sessionVersion) return null
  if (!isCompanyActive(db, row.companyId)) return null
  return mapSessionUser(row)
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
    user: mapSafeUserDto(userRow, {
      companyName: companyDto?.name ?? null,
      icsToken: userRow.icsToken,
      payoutMode: profileDto?.payoutMode,
      payoutValue: profileDto?.payoutValue,
    }),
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
      if (!existing) throw new DaoError(404, 'USER_NOT_FOUND', 'User not found')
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
      if (!updated) throw new DaoError(500, 'USER_UPDATE_FAILED', 'Failed to update profile')
      insertAuditLogInTx(tx, {
        actor,
        action: 'user.profile_updated',
        entityType: 'user',
        entityId: actor.id,
        summary: `Updated basic profile for ${updated.email}`,
        details: { fields: Object.keys(input) },
        nowIso,
      })
      return mapSafeUserDto(updated)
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
    return mapSafeUserDto(row, {
      companyName: row.companyId ? (companyMap.get(row.companyId) ?? null) : null,
      ...(row.role === 'lecturer'
        ? {
            payoutMode: profile?.payoutMode ?? 'percent',
            payoutValue: profile?.payoutValue ?? 5000,
          }
        : {}),
    })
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

        const { companyId, companyName } = requireCompanyForRole(
          tx,
          input.role,
          input.companyId ?? null,
        )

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
        if (!inserted) throw new DaoError(500, 'USER_CREATE_FAILED', 'Failed to create user')

        let payoutMode: PayoutModeType | undefined
        let payoutValue: number | undefined
        if (input.role === 'lecturer') {
          payoutMode = input.payoutMode ?? 'percent'
          payoutValue = input.payoutValue ?? 5000
          insertDefaultLecturerProfile(tx, {
            userId: id,
            headline: input.headline?.trim() ?? '',
            bio,
            phone: input.phone?.trim() ?? '',
            payoutMode,
            payoutValue,
            nowIso,
          })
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
        return mapSafeUserDto(inserted, { companyName, payoutMode, payoutValue })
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
        if (!existing) throw new DaoError(404, 'USER_NOT_FOUND', 'User not found')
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
        const { companyId: nextCompanyId, companyName } = requireCompanyForRole(
          tx,
          nextRole,
          input.companyId !== undefined ? input.companyId : existing.companyId,
        )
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
        if (!updated) throw new DaoError(500, 'USER_UPDATE_FAILED', 'Failed to update user')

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
            insertDefaultLecturerProfile(tx, {
              userId,
              headline: '',
              bio: nextBio,
              phone: '',
              payoutMode,
              payoutValue,
              nowIso,
            })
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

        return mapSafeUserDto(updated, { companyName, payoutMode, payoutValue })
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

      return mapSafeUserDto(updated)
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
      tx.delete(notifications).where(eq(notifications.userId, userId)).run()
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

export function getInviteTargetUser(
  actor: SessionActor,
  userId: string,
  db: AppDatabase = getDb().db,
): { id: string; email: string; name: string; role: UserRole; isActive: boolean } {
  requireAdmin(actor)
  const row = db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      isActive: users.isActive,
    })
    .from(users)
    .where(eq(users.id, userId))
    .get()
  if (!row) {
    throw new DaoError(404, 'USER_NOT_FOUND', 'Benutzer wurde nicht gefunden.')
  }
  return row
}

export function enqueueInviteEmail(
  actor: SessionActor,
  userId: string,
  inviteUrl: string,
  hasDefaultPassword: boolean,
  db: AppDatabase = getDb().db,
): void {
  requireAdmin(actor)
  db.transaction(
    (tx) => {
      const target = tx
        .select({ id: users.id, email: users.email, name: users.name, role: users.role })
        .from(users)
        .where(eq(users.id, userId))
        .get()
      if (!target) {
        throw new DaoError(404, 'USER_NOT_FOUND', 'Benutzer wurde nicht gefunden.')
      }
      const nowIso = nowUtcIso()
      const defaultPwNoteText = hasDefaultPassword
        ? 'Hinweis: Alternativ wurde ein vorläufiges Startpasswort eingerichtet. Sie können Ihr Passwort jederzeit über den Link unten selbst festlegen.'
        : 'Bitte legen Sie über den folgenden Link Ihr persönliches Passwort fest, um Ihren Zugang zu aktivieren.'
      const text = [
        `Hallo ${target.name},`,
        '',
        'willkommen im Luminovia Portal 2027! Ihr Konto wurde für Sie angelegt.',
        defaultPwNoteText,
        '',
        `Aktivierungslink (72 Stunden gültig): ${inviteUrl}`,
        '',
        'Viele Grüße',
        'Ihr Luminovia Team',
      ].join('\n')
      const safeName = escapeHtml(target.name)
      const safeEmail = escapeHtml(target.email)
      const safeUrl = escapeHtml(inviteUrl)
      const html = `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #18181b; line-height: 1.5; max-width: 560px;">
        <h2 style="margin: 0 0 12px; color: #0758ff;">Willkommen im Luminovia Portal 2027</h2>
        <p>Hallo ${safeName},</p>
        <p>Ihr Konto (${safeEmail}) wurde erfolgreich angelegt. ${defaultPwNoteText}</p>
        <p style="margin: 20px 0;"><a href="${safeUrl}" style="background: #0758ff; color: #fff; padding: 10px 18px; border-radius: 8px; text-decoration: none; display: inline-block;">Konto aktivieren &amp; Passwort festlegen</a></p>
        <p style="font-size: 13px; color: #71717a;">Dieser Link ist 72 Stunden gültig. Falls der Button nicht funktioniert, kopieren Sie diese URL:<br>${safeUrl}</p>
      </div>`

      enqueueEmailInTx(tx, {
        to: target.email,
        subject: 'Willkommen im Luminovia Portal – Konto aktivieren',
        text,
        html,
        nowIso,
      })
      insertAuditLogInTx(tx, {
        actor,
        action: 'user.invite_sent',
        entityType: 'user',
        entityId: target.id,
        summary: `Einladungs-E-Mail an ${target.email} eingereiht`,
        details: { role: target.role, hasDefaultPassword },
        nowIso,
      })
    },
    { behavior: 'immediate' },
  )
}

export function getPublicInviteUser(
  userId: string,
  db: AppDatabase = getDb().db,
): { id: string; email: string; name: string; role: UserRole } | null {
  const row = db.select().from(users).where(eq(users.id, userId)).get()
  if (!row || !row.isActive || !isCompanyActive(db, row.companyId)) return null
  return { id: row.id, email: row.email, name: row.name, role: row.role }
}

export function activateUserWithPassword(
  userId: string,
  passwordHash: string,
  name?: string,
  db: AppDatabase = getDb().db,
): VerifiedSessionUser {
  return db.transaction(
    (tx) => {
      const existing = tx.select().from(users).where(eq(users.id, userId)).get()
      if (!existing || !existing.isActive) {
        throw new DaoError(404, 'INVITE_USER_INVALID', 'Benutzerkonto ist nicht aktiv.')
      }
      if (!isCompanyActive(tx, existing.companyId)) {
        throw new DaoError(403, 'COMPANY_INACTIVE', 'Zugehöriges Unternehmen ist deaktiviert.')
      }
      const nowIso = nowUtcIso()
      const nextName = name && name.trim().length >= 2 ? name.trim() : existing.name
      const nextVersion = existing.sessionVersion + 1
      const updated = tx
        .update(users)
        .set({ passwordHash, name: nextName, sessionVersion: nextVersion, updatedAt: nowIso })
        .where(eq(users.id, userId))
        .returning()
        .get()
      if (!updated)
        throw new DaoError(500, 'USER_UPDATE_FAILED', 'Kontoaktivierung fehlgeschlagen.')
      insertAuditLogInTx(tx, {
        actor: { id: updated.id, email: updated.email, role: updated.role },
        action: 'user.activated_invite',
        entityType: 'user',
        entityId: updated.id,
        summary: `Konto ${updated.email} per Einladungslink aktiviert`,
        details: { sessionVersion: nextVersion },
        nowIso,
      })
      return mapSessionUser(updated)
    },
    { behavior: 'immediate' },
  )
}

export function changeOwnPassword(
  actor: SessionActor,
  newPasswordHash: string,
  db: AppDatabase = getDb().db,
): { sessionVersion: number } {
  return db.transaction(
    (tx) => {
      const existing = tx.select().from(users).where(eq(users.id, actor.id)).get()
      if (!existing) throw new DaoError(404, 'USER_NOT_FOUND', 'Benutzer wurde nicht gefunden.')
      const nowIso = nowUtcIso()
      const nextVersion = existing.sessionVersion + 1
      tx.update(users)
        .set({ passwordHash: newPasswordHash, sessionVersion: nextVersion, updatedAt: nowIso })
        .where(eq(users.id, actor.id))
        .run()
      insertAuditLogInTx(tx, {
        actor,
        action: 'user.password_changed',
        entityType: 'user',
        entityId: actor.id,
        summary: `Passwort für ${existing.email} geändert`,
        details: { sessionVersion: nextVersion },
        nowIso,
      })
      return { sessionVersion: nextVersion }
    },
    { behavior: 'immediate' },
  )
}
