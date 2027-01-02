import { randomUUID } from 'node:crypto'
import { and, asc, count, eq, gte, inArray, isNull, ne } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import {
  companies,
  companyLecturerBlocks,
  courses,
  courseSessions,
  files,
  invoices,
  lecturerProfiles,
  users,
} from '../db/schema'
import type { UserRow } from '../db/schema'
import type {
  CreateUserInput,
  UpdateAdminUserInput,
  UpdateBasicProfileInput,
} from '../../shared/schemas/auth'
import { isLecturerRole, isManagementRole } from '../../shared/schemas/common'
import type { PayoutModeType, UserRole } from '../../shared/schemas/common'
import { formatBerlinDate, nowUtcIso } from '../../shared/utils/dates'
import { defaultPayoutForRole } from '../../shared/utils/money'
import {
  DaoError,
  enqueueEmailInTx,
  enqueueEmailsInTx,
  getActiveManagementEmailsInTx,
  insertAuditLogInTx,
  generateIcsToken,
  isSqliteUniqueError,
  requireAdmin,
  requireManagement,
  safeJsonParse,
} from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'
import { purgeAccessRemindersForCourses } from '../utils/audit-file'
import { revokeInviteTokensForUsers } from '../utils/invite-tokens'
import {
  rejectLecturerPendingApplicationsInTx,
  stripLecturerFromCourseJsonInTx,
  unassignOpenSupportTicketsForUserInTx,
} from './cascade-cleanup.dao'
import { mapCompanyDto } from './companies.dao'
import type { CompanyDto } from './companies.dao'
import { purgeChangeRequestsForScope } from './change-requests.dao'

interface AuthUserRecord {
  id: string
  email: string
  name: string
  role: UserRole
  companyId: string | null
  isLecturer: boolean
  canBookCourses: boolean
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
  isLecturer: boolean
  canBookCourses: boolean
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
  isLecturer: boolean
  canBookCourses: boolean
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

export function isCompanyActive(dbOrTx: DbOrTx, companyId: string | null): boolean {
  if (!companyId) return true
  const comp = dbOrTx
    .select({ isActive: companies.isActive })
    .from(companies)
    .where(eq(companies.id, companyId))
    .get()
  return Boolean(comp?.isActive)
}

export function isCompanyIdActive(companyId: string | null, db: AppDatabase = getDb().db): boolean {
  return isCompanyActive(db, companyId)
}

export function isUserAndCompanyActive(
  dbOrTx: DbOrTx,
  user: { role: UserRole; companyId: string | null; isActive: boolean },
): boolean {
  if (!user.isActive) return false
  if (user.role === 'company' && !user.companyId) return false
  return isCompanyActive(dbOrTx, user.companyId)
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

export function mapSessionUser(row: UserRow): VerifiedSessionUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    companyId: row.companyId,
    isLecturer: isLecturerRole(row.role) || row.isLecturer,
    canBookCourses: row.canBookCourses,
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
    isLecturer: isLecturerRole(row.role) || row.isLecturer,
    canBookCourses: row.canBookCourses,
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
  const joined = db
    .select({ user: users, companyIsActive: companies.isActive })
    .from(users)
    .leftJoin(companies, eq(users.companyId, companies.id))
    .where(eq(users.email, email.trim().toLowerCase()))
    .get()
  if (!joined) return null
  return {
    ...mapSessionUser(joined.user),
    passwordHash: joined.user.passwordHash,
    isActive: joined.user.isActive,
    companyIsActive:
      joined.user.role === 'company'
        ? Boolean(joined.user.companyId && joined.companyIsActive)
        : joined.user.companyId
          ? Boolean(joined.companyIsActive)
          : true,
  }
}

export function verifySessionUser(
  userId: string,
  sessionVersion: number,
  db: AppDatabase = getDb().db,
): VerifiedSessionUser | null {
  const joined = db
    .select({ user: users, companyIsActive: companies.isActive })
    .from(users)
    .leftJoin(companies, eq(users.companyId, companies.id))
    .where(eq(users.id, userId))
    .get()
  if (!joined || !joined.user.isActive || joined.user.sessionVersion !== sessionVersion) return null
  if (joined.user.role === 'company' && !joined.user.companyId) return null
  if (joined.user.companyId && !joined.companyIsActive) return null
  return mapSessionUser(joined.user)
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

  if (isLecturerRole(userRow.role) || userRow.isLecturer) {
    const profile = db
      .select()
      .from(lecturerProfiles)
      .where(eq(lecturerProfiles.userId, userRow.id))
      .get()
    const defaults = defaultPayoutForRole(userRow.role)
    profileDto = {
      headline: profile?.headline ?? '',
      bio: profile?.bio || userRow.bio || '',
      qualificationsText: profile?.qualificationsText ?? '',
      skills: safeJsonParse<string[]>(profile?.skillsJson ?? '[]', []),
      phone: profile?.phone ?? '',
      city: profile?.city ?? '',
      website: profile?.website ?? '',
      payoutMode: profile?.payoutMode ?? defaults.mode,
      payoutValue: profile?.payoutValue ?? defaults.value,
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
      const nextBio = input.bio !== undefined ? input.bio.trim() : existing.bio
      const updated = tx
        .update(users)
        .set({
          name: input.name && input.name.trim() ? input.name.trim() : existing.name,
          bio: nextBio,
          updatedAt: nowIso,
        })
        .where(eq(users.id, actor.id))
        .returning()
        .get()
      if (!updated) throw new DaoError(500, 'USER_UPDATE_FAILED', 'Failed to update profile')
      if ((isLecturerRole(updated.role) || updated.isLecturer) && input.bio !== undefined) {
        const existingProfile = tx
          .select({ userId: lecturerProfiles.userId })
          .from(lecturerProfiles)
          .where(eq(lecturerProfiles.userId, actor.id))
          .get()
        if (existingProfile) {
          tx.update(lecturerProfiles)
            .set({ bio: nextBio, updatedAt: nowIso })
            .where(eq(lecturerProfiles.userId, actor.id))
            .run()
        }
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
      return mapSafeUserDto(updated)
    },
    { behavior: 'immediate' },
  )
}

export function listUsers(actor: SessionActor, db: AppDatabase = getDb().db): SafeUserDto[] {
  requireManagement(actor)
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
      .select({
        userId: lecturerProfiles.userId,
        payoutMode: lecturerProfiles.payoutMode,
        payoutValue: lecturerProfiles.payoutValue,
      })
      .from(lecturerProfiles)
      .all()
      .map((p) => [p.userId, p]),
  )
  return userRows.map((row) => {
    const profile = profileMap.get(row.id)
    const actsAsLecturer = isLecturerRole(row.role) || row.isLecturer
    const defaults = defaultPayoutForRole(row.role)
    return mapSafeUserDto(row, {
      companyName: row.companyId ? (companyMap.get(row.companyId) ?? null) : null,
      ...(actsAsLecturer
        ? {
            payoutMode: profile?.payoutMode ?? defaults.mode,
            payoutValue: profile?.payoutValue ?? defaults.value,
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
  requireManagement(actor)
  if (actor.role !== 'admin' && isManagementRole(input.role)) {
    throw new DaoError(403, 'FORBIDDEN', 'Only admins can create admin or manager accounts')
  }
  const normalizedEmail = input.email.trim().toLowerCase()
  const roleDefaults = defaultPayoutForRole(input.role)
  if (input.payoutMode === 'percent' && (input.payoutValue ?? roleDefaults.value) > 10000) {
    throw new DaoError(400, 'INVALID_PAYOUT', 'Percent payout cannot exceed 100% (10000 bps)')
  }

  const isDualRoleLecturer = isManagementRole(input.role) && Boolean(input.isLecturer)
  const nextIsLecturer = isLecturerRole(input.role) || isDualRoleLecturer
  const nextCanBookCourses = nextIsLecturer ? (input.canBookCourses ?? true) : false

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
            isLecturer: nextIsLecturer,
            canBookCourses: nextCanBookCourses,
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
        if (nextIsLecturer) {
          payoutMode = input.payoutMode ?? roleDefaults.mode
          payoutValue = input.payoutValue ?? roleDefaults.value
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
          details: {
            role: input.role,
            companyId,
            isLecturer: nextIsLecturer,
            canBookCourses: nextCanBookCourses,
          },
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
  requireManagement(actor)
  try {
    const result = db.transaction(
      (tx) => {
        const existing = tx.select().from(users).where(eq(users.id, userId)).get()
        if (!existing) throw new DaoError(404, 'USER_NOT_FOUND', 'User not found')
        const nextRole = input.role ?? existing.role
        if (actor.role !== 'admin') {
          if (existing.role === 'admin' || nextRole === 'admin') {
            throw new DaoError(403, 'FORBIDDEN', 'Only admins can modify admin accounts or roles')
          }
          if (existing.role === 'manager' && actor.id !== existing.id) {
            throw new DaoError(403, 'FORBIDDEN', 'Management cannot modify other manager accounts')
          }
          if (actor.id === existing.id && nextRole !== existing.role) {
            throw new DaoError(403, 'FORBIDDEN', 'Managers cannot change their own role')
          }
          if (
            actor.id === existing.id &&
            ((input.isLecturer !== undefined && input.isLecturer !== existing.isLecturer) ||
              (input.canBookCourses !== undefined &&
                input.canBookCourses !== existing.canBookCourses))
          ) {
            throw new DaoError(
              403,
              'FORBIDDEN',
              'Managers cannot modify their own lecturer or booking permissions',
            )
          }
          if (nextRole !== existing.role && nextRole === 'manager') {
            throw new DaoError(403, 'FORBIDDEN', 'Only admins can grant the manager role')
          }
        }
        if (actor.id === userId && actor.role === 'admin' && nextRole !== 'admin') {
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
        const nextIsLecturer = isLecturerRole(nextRole)
          ? true
          : isManagementRole(nextRole)
            ? (input.isLecturer ?? (!isLecturerRole(existing.role) ? existing.isLecturer : false))
            : false
        const isDualRoleLecturer = isManagementRole(nextRole) && nextIsLecturer
        const nextCanBookCourses = !nextIsLecturer
          ? false
          : input.canBookCourses !== undefined
            ? input.canBookCourses
            : isDualRoleLecturer && !existing.isLecturer
              ? true
              : existing.canBookCourses

        const shouldBumpSession =
          Boolean(passwordHash) ||
          nextEmail !== existing.email ||
          nextRole !== existing.role ||
          nextCompanyId !== existing.companyId ||
          nextIsLecturer !== existing.isLecturer ||
          nextCanBookCourses !== existing.canBookCourses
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
            isLecturer: nextIsLecturer,
            canBookCourses: nextCanBookCourses,
            bio: nextBio,
            ...(passwordHash ? { passwordHash } : {}),
            ...(shouldBumpSession ? { icsToken: generateIcsToken() } : {}),
            sessionVersion: nextSessionVersion,
            updatedAt: nowIso,
          })
          .where(eq(users.id, userId))
          .returning()
          .get()
        if (!updated) throw new DaoError(500, 'USER_UPDATE_FAILED', 'Failed to update user')

        if (!nextIsLecturer || !nextCanBookCourses) {
          rejectLecturerPendingApplicationsInTx(tx, userId, nowIso)
        }
        if (isManagementRole(existing.role) && !isManagementRole(nextRole)) {
          unassignOpenSupportTicketsForUserInTx(tx, userId, nowIso)
        }

        let payoutMode: PayoutModeType | undefined
        let payoutValue: number | undefined
        if (nextIsLecturer) {
          const existingProfile = tx
            .select()
            .from(lecturerProfiles)
            .where(eq(lecturerProfiles.userId, userId))
            .get()
          if (!existingProfile) {
            const defaults = defaultPayoutForRole(nextRole)
            payoutMode = defaults.mode
            payoutValue = defaults.value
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
            isLecturer: updated.isLecturer,
            canBookCourses: updated.canBookCourses,
            passwordReset: Boolean(passwordHash),
            sessionBumped: shouldBumpSession,
          },
          nowIso,
        })
        if (existing.canBookCourses !== updated.canBookCourses && updated.isLecturer) {
          enqueueEmailInTx(tx, {
            to: updated.email,
            subject: updated.canBookCourses
              ? '[Luminovia] Kursbuchung freigeschaltet'
              : '[Luminovia] Kursbuchung pausiert',
            text: updated.canBookCourses
              ? 'Ihr Dozentenkonto wurde für die direkte Kursbuchung im Job Board freigeschaltet.'
              : 'Die direkte Kursbuchung für Ihr Dozentenkonto wurde pausiert.',
            nowIso,
            category: 'system',
            link: '/board',
          })
        }

        const out = mapSafeUserDto(updated, { companyName, payoutMode, payoutValue })
        return { out, shouldRevokeInvite: Boolean(passwordHash) || nextEmail !== existing.email }
      },
      { behavior: 'immediate' },
    )
    if (result.shouldRevokeInvite) revokeInviteTokensForUsers([userId])
    return result.out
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
  requireManagement(actor)
  if (actor.id === userId && !isActive) {
    throw new DaoError(409, 'CANNOT_DEACTIVATE_SELF', 'You cannot deactivate your own account')
  }
  const dto = db.transaction(
    (tx) => {
      const existing = tx.select().from(users).where(eq(users.id, userId)).get()
      if (!existing) throw new DaoError(404, 'USER_NOT_FOUND', 'User not found')
      if (actor.role !== 'admin') {
        if (existing.role === 'admin') {
          throw new DaoError(
            403,
            'FORBIDDEN',
            'Only admins can activate or deactivate admin accounts',
          )
        }
        if (existing.role === 'manager' && actor.id !== existing.id) {
          throw new DaoError(403, 'FORBIDDEN', 'Management cannot modify other manager accounts')
        }
      }
      const nowIso = nowUtcIso()
      const nextVersion = isActive ? existing.sessionVersion : existing.sessionVersion + 1
      const updated = tx
        .update(users)
        .set({ isActive, sessionVersion: nextVersion, updatedAt: nowIso })
        .where(eq(users.id, userId))
        .returning()
        .get()
      if (!updated) throw new DaoError(500, 'USER_UPDATE_FAILED', 'Failed to update user status')

      if (!isActive) {
        rejectLecturerPendingApplicationsInTx(tx, userId, nowIso)
        unassignOpenSupportTicketsForUserInTx(tx, userId, nowIso)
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
      enqueueEmailInTx(tx, {
        to: updated.email,
        subject: `[Luminovia] Kontostatus aktualisiert (${isActive ? 'aktiv' : 'gesperrt'})`,
        text: `Ihr Luminovia-Konto (${updated.email}) wurde ${isActive ? 'freigeschaltet' : 'gesperrt'}.`,
        nowIso,
        category: 'system',
        link: '/profile',
        allowInactiveRecipient: !isActive,
      })
      return mapSafeUserDto(updated)
    },
    { behavior: 'immediate' },
  )
  if (!isActive) revokeInviteTokensForUsers([userId])
  return dto
}

export function deleteUserCascading(
  actor: SessionActor,
  userId: string,
  db: AppDatabase = getDb().db,
): { deletedUserId: string; storedFileNames: string[] } {
  requireAdmin(actor)
  if (actor.id === userId)
    throw new DaoError(409, 'CANNOT_DELETE_SELF', 'You cannot delete your own account')
  const result = db.transaction(
    (tx) => {
      const existing = tx.select().from(users).where(eq(users.id, userId)).get()
      if (!existing) throw new DaoError(404, 'USER_NOT_FOUND', 'User not found')
      const nowIso = nowUtcIso()
      const ownedFiles = tx.select().from(files).where(eq(files.ownerUserId, userId)).all()
      const fileIds = ownedFiles.map((f) => f.id)
      const storedFileNames = ownedFiles.map((f) => f.storedName)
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
      // Re-open currently assigned non-archived active/upcoming courses to the Job Board when their lecturer is deleted.
      const todayBerlin = formatBerlinDate()
      const reopenedCourseIds = tx
        .update(courses)
        .set({
          status: 'published',
          lecturerId: null,
          lecturerFeeCents: 0,
          payoutSplitsJson: '[]',
          termsConfirmedAt: null,
          reminderSentAt: null,
          startNotificationSentAt: null,
          updatedAt: nowIso,
        })
        .where(
          and(
            eq(courses.lecturerId, userId),
            eq(courses.status, 'assigned'),
            isNull(courses.archivedAt),
            gte(courses.lastEndDate, todayBerlin),
          ),
        )
        .returning({ id: courses.id })
        .all()
        .map((c) => c.id)
      if (reopenedCourseIds.length > 0) {
        tx.update(courseSessions)
          .set({ lecturerId: null })
          .where(inArray(courseSessions.courseId, reopenedCourseIds))
          .run()
      }
      tx.update(courses)
        .set({ lecturerId: null, lecturerFeeCents: 0, payoutSplitsJson: '[]', updatedAt: nowIso })
        .where(and(eq(courses.lecturerId, userId), eq(courses.status, 'draft')))
        .run()
      tx.update(courses)
        .set({ lecturerId: null, updatedAt: nowIso })
        .where(and(eq(courses.lecturerId, userId), ne(courses.status, 'completed')))
        .run()
      const { updatedCourses: cleanedReferenceCourses } = stripLecturerFromCourseJsonInTx(
        tx,
        userId,
        nowIso,
      )
      tx.delete(users).where(eq(users.id, userId)).run()
      insertAuditLogInTx(tx, {
        actor,
        action: 'user.deleted',
        entityType: 'user',
        entityId: userId,
        summary: `Cascading delete of user ${existing.email} (${existing.role})`,
        details: {
          email: existing.email,
          role: existing.role,
          deletedFiles: fileIds.length,
          reopenedCourses: reopenedCourseIds.length,
          cleanedReferenceCourses,
        },
        nowIso,
      })
      enqueueEmailsInTx(
        tx,
        [...getActiveManagementEmailsInTx(tx), existing.email],
        `[Luminovia] Benutzerkonto gelöscht: ${existing.email}`,
        `Das Konto ${existing.name} (${existing.email}) wurde von ${actor.name} vollständig gelöscht.`,
        undefined,
        nowIso,
        { category: 'system', link: '/directory' },
      )
      return { deletedUserId: userId, storedFileNames, reopenedCourseIds }
    },
    { behavior: 'immediate' },
  )
  purgeChangeRequestsForScope({ userId }, db)
  purgeAccessRemindersForCourses(result.reopenedCourseIds, db)
  revokeInviteTokensForUsers([userId])
  return { deletedUserId: result.deletedUserId, storedFileNames: result.storedFileNames }
}

export function rotateIcsToken(
  actor: SessionActor,
  db: AppDatabase = getDb().db,
): { icsToken: string } {
  const nextToken = generateIcsToken()
  return db.transaction(
    (tx) => {
      const nowIso = nowUtcIso()
      const updated = tx
        .update(users)
        .set({ icsToken: nextToken, updatedAt: nowIso })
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
        nowIso,
      })
      return { icsToken: nextToken }
    },
    { behavior: 'immediate' },
  )
}
