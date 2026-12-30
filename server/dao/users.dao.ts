import { randomUUID } from 'node:crypto'
import { and, asc, count, desc, eq, inArray, notInArray } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import {
  companies,
  companyLecturerBlocks,
  courses,
  courseSessions,
  files,
  jobs,
  lecturerProfiles,
  ratings,
  users,
} from '../db/schema'
import type {
  CompanyRow,
  CourseSessionRow,
  FileRow,
  JobRow,
  LecturerProfileRow,
} from '../db/schema'
import type {
  BlockLecturerInput,
  CreateCompanyInput,
  CreateUserInput,
  UpdateCompanyInput,
  UpdateLecturerPayoutInput,
  UpdateLecturerProfileInput,
} from '../../shared/schemas/auth'
import type {
  CourseStatus,
  LuminoviaTone,
  PayoutModeType,
  UserRole,
} from '../../shared/schemas/common'
import { nowUtcIso } from '../../shared/utils/dates'
import {
  DaoError,
  enqueueEmailsInTx,
  getActiveAdminEmailsInTx,
  insertAuditLogInTx,
  isSqliteUniqueError,
  requireAdmin,
  safeJsonParse,
} from './audit.dao'
import type { SessionActor } from './audit.dao'

export interface AuthUserRecord {
  id: string
  email: string
  name: string
  role: UserRole
  companyId: string | null
  passwordHash: string
  isActive: boolean
  sessionVersion: number
}

export interface VerifiedSessionUser {
  id: string
  email: string
  name: string
  role: UserRole
  companyId: string | null
  sessionVersion: number
}

export interface SafeUserDto {
  id: string
  email: string
  name: string
  role: UserRole
  companyId: string | null
  companyName: string | null
  isActive: boolean
  sessionVersion: number
  icsToken?: string | null
  payoutMode?: PayoutModeType
  payoutValue?: number
  createdAt: string
  updatedAt: string
}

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
  defaultHasCredentials: boolean
  courseCount: number
  blockedLecturerIds?: string[]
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

export interface LecturerListItemDto {
  id: string
  email: string
  name: string
  isActive: boolean
  headline: string
  bio: string
  qualificationsText: string
  skills: string[]
  phone: string
  city: string
  website: string
  payoutMode?: PayoutModeType
  payoutValue?: number
  avgRating: number | null
  ratingCount: number
  assignedCoursesCount: number
  isBlockedByCompany?: boolean
  blockReason?: string | null
  blockedByCompanyIds?: string[]
  createdAt: string
}

export interface LecturerDetailRatingDto {
  id: string
  companyId: string | null
  courseId: string | null
  authorName: string
  stars: number
  comment: string
  createdAt: string
}

export interface LecturerDetailFileDto {
  id: string
  category: FileRow['category']
  label: string
  originalName: string
  mimeType: string
  sizeBytes: number
  courseId: string | null
  createdAt: string
}

export interface LecturerDetailDto extends LecturerListItemDto {
  ratings: LecturerDetailRatingDto[]
  files: LecturerDetailFileDto[]
  blocks?: CompanyBlockDto[]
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

function computeAvgRating(starsList: number[]): number | null {
  if (starsList.length === 0) return null
  const sum = starsList.reduce((acc, s) => acc + s, 0)
  return Math.round((sum / starsList.length) * 10) / 10
}

function mapLecturerItem(
  actor: SessionActor,
  user: typeof users.$inferSelect,
  profile: LecturerProfileRow | undefined,
  stats: {
    avgRating: number | null
    ratingCount: number
    assignedCoursesCount: number
    blockedByCompanyIds: string[]
    blockForCompany?: { reason: string } | undefined
  },
): LecturerListItemDto {
  const base: LecturerListItemDto = {
    id: user.id,
    email: user.email,
    name: user.name,
    isActive: user.isActive,
    headline: profile?.headline ?? '',
    bio: profile?.bio ?? '',
    qualificationsText: profile?.qualificationsText ?? '',
    skills: safeJsonParse<string[]>(profile?.skillsJson ?? '[]', []),
    phone: profile?.phone ?? '',
    city: profile?.city ?? '',
    website: profile?.website ?? '',
    avgRating: stats.avgRating,
    ratingCount: stats.ratingCount,
    assignedCoursesCount: stats.assignedCoursesCount,
    createdAt: user.createdAt,
  }

  if (actor.role === 'admin') {
    base.payoutMode = profile?.payoutMode ?? 'percent'
    base.payoutValue = profile?.payoutValue ?? 5000
    base.blockedByCompanyIds = stats.blockedByCompanyIds
  } else if (actor.role === 'lecturer') {
    base.payoutMode = profile?.payoutMode ?? 'percent'
    base.payoutValue = profile?.payoutValue ?? 5000
  } else if (actor.role === 'company') {
    // Strip payoutMode / payoutValue strictly for company role
    base.isBlockedByCompany = Boolean(stats.blockForCompany)
    base.blockReason = stats.blockForCompany?.reason ?? null
  }

  return base
}

function mapCompanyDto(
  actor: SessionActor,
  row: CompanyRow,
  courseCount: number,
  blockedLecturerIds: string[],
): CompanyDto {
  const dto: CompanyDto = {
    id: row.id,
    code: row.code,
    name: row.name,
    labelTone: row.labelTone,
    contactPerson: row.contactPerson,
    contactEmail: row.contactEmail,
    phone: row.phone,
    website: row.website,
    address: row.address,
    defaultHasCredentials: row.defaultHasCredentials,
    courseCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
  if (actor.role === 'admin' || actor.role === 'company') {
    dto.blockedLecturerIds = blockedLecturerIds
  }
  return dto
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
      isActive: users.isActive,
      sessionVersion: users.sessionVersion,
    })
    .from(users)
    .where(eq(users.email, normalized))
    .get()

  return row ?? null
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
      isActive: users.isActive,
      sessionVersion: users.sessionVersion,
    })
    .from(users)
    .where(eq(users.id, userId))
    .get()

  if (!row || !row.isActive || row.sessionVersion !== sessionVersion) {
    return null
  }

  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    companyId: row.companyId,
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
      bio: profile?.bio ?? '',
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
        const inserted = tx
          .insert(users)
          .values({
            id,
            email: normalizedEmail,
            name: input.name.trim(),
            role: input.role,
            companyId,
            passwordHash,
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
              bio: '',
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
        isActive: updated.isActive,
        sessionVersion: updated.sessionVersion,
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
      }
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
        .set({
          sessionVersion: nextVersion,
          updatedAt: nowUtcIso(),
        })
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

export function listLecturers(
  actor: SessionActor,
  db: AppDatabase = getDb().db,
): LecturerListItemDto[] {
  const lecturerRows =
    actor.role === 'lecturer'
      ? db
          .select()
          .from(users)
          .where(and(eq(users.id, actor.id), eq(users.role, 'lecturer')))
          .all()
      : actor.role === 'company'
        ? db
            .select()
            .from(users)
            .where(and(eq(users.role, 'lecturer'), eq(users.isActive, true)))
            .orderBy(asc(users.name))
            .all()
        : db.select().from(users).where(eq(users.role, 'lecturer')).orderBy(asc(users.name)).all()

  if (lecturerRows.length === 0) return []

  const profileMap = new Map(
    db
      .select()
      .from(lecturerProfiles)
      .all()
      .map((p) => [p.userId, p]),
  )

  const allRatings = db
    .select({ lecturerId: ratings.lecturerId, stars: ratings.stars })
    .from(ratings)
    .all()
  const ratingsByLecturer = new Map<string, number[]>()
  for (const r of allRatings) {
    const arr = ratingsByLecturer.get(r.lecturerId) ?? []
    arr.push(r.stars)
    ratingsByLecturer.set(r.lecturerId, arr)
  }

  const assignedCounts = new Map<string, number>()
  const courseRows = db
    .select({ lecturerId: courses.lecturerId, status: courses.status })
    .from(courses)
    .where(inArray(courses.status, ['assigned', 'completed']))
    .all()
  for (const c of courseRows) {
    if (!c.lecturerId) continue
    assignedCounts.set(c.lecturerId, (assignedCounts.get(c.lecturerId) ?? 0) + 1)
  }

  const allBlocks = db.select().from(companyLecturerBlocks).all()
  const blockedCompanyIdsByLecturer = new Map<string, string[]>()
  const companyBlockByLecturer = new Map<string, { reason: string }>()
  for (const b of allBlocks) {
    const list = blockedCompanyIdsByLecturer.get(b.lecturerId) ?? []
    list.push(b.companyId)
    blockedCompanyIdsByLecturer.set(b.lecturerId, list)
    if (actor.role === 'company' && actor.companyId && b.companyId === actor.companyId) {
      companyBlockByLecturer.set(b.lecturerId, { reason: b.reason })
    }
  }

  return lecturerRows.map((user) => {
    const starsList = ratingsByLecturer.get(user.id) ?? []
    return mapLecturerItem(actor, user, profileMap.get(user.id), {
      avgRating: computeAvgRating(starsList),
      ratingCount: starsList.length,
      assignedCoursesCount: assignedCounts.get(user.id) ?? 0,
      blockedByCompanyIds: blockedCompanyIdsByLecturer.get(user.id) ?? [],
      blockForCompany: companyBlockByLecturer.get(user.id),
    })
  })
}

export function getLecturerDetail(
  actor: SessionActor,
  lecturerId: string,
  db: AppDatabase = getDb().db,
): LecturerDetailDto {
  if (actor.role === 'lecturer' && actor.id !== lecturerId) {
    throw new DaoError(403, 'FORBIDDEN', 'You can only view your own lecturer profile')
  }

  const user = db
    .select()
    .from(users)
    .where(and(eq(users.id, lecturerId), eq(users.role, 'lecturer')))
    .get()
  if (!user) {
    throw new DaoError(404, 'LECTURER_NOT_FOUND', 'Lecturer not found')
  }

  const profile = db
    .select()
    .from(lecturerProfiles)
    .where(eq(lecturerProfiles.userId, lecturerId))
    .get()

  const ratingRows = db
    .select()
    .from(ratings)
    .where(eq(ratings.lecturerId, lecturerId))
    .orderBy(desc(ratings.createdAt))
    .all()

  const allStars = ratingRows.map((r) => r.stars)

  const courseCount =
    db
      .select({ count: count() })
      .from(courses)
      .where(
        and(eq(courses.lecturerId, lecturerId), inArray(courses.status, ['assigned', 'completed'])),
      )
      .get()?.count ?? 0

  const blockRows = db
    .select()
    .from(companyLecturerBlocks)
    .where(eq(companyLecturerBlocks.lecturerId, lecturerId))
    .all()

  const companyBlock =
    actor.role === 'company' && actor.companyId
      ? blockRows.find((b) => b.companyId === actor.companyId)
      : undefined

  const item = mapLecturerItem(actor, user, profile, {
    avgRating: computeAvgRating(allStars),
    ratingCount: allStars.length,
    assignedCoursesCount: Number(courseCount),
    blockedByCompanyIds: blockRows.map((b) => b.companyId),
    blockForCompany: companyBlock ? { reason: companyBlock.reason } : undefined,
  })

  // Files visibility: company ONLY sees cv & qualification files
  const fileQueryRows =
    actor.role === 'company'
      ? db
          .select()
          .from(files)
          .where(
            and(
              eq(files.ownerUserId, lecturerId),
              inArray(files.category, ['cv', 'qualification']),
            ),
          )
          .orderBy(desc(files.createdAt))
          .all()
      : db
          .select()
          .from(files)
          .where(eq(files.ownerUserId, lecturerId))
          .orderBy(desc(files.createdAt))
          .all()

  const detail: LecturerDetailDto = {
    ...item,
    ratings: ratingRows.map((r) => {
      const redactForCompany =
        actor.role === 'company' && (!actor.companyId || r.companyId !== actor.companyId)
      return {
        id: r.id,
        companyId: redactForCompany ? null : r.companyId,
        courseId: redactForCompany ? null : r.courseId,
        authorName: redactForCompany ? 'Verifiziertes Unternehmen' : r.authorName,
        stars: r.stars,
        comment: r.comment,
        createdAt: r.createdAt,
      }
    }),
    files: fileQueryRows.map((f) => ({
      id: f.id,
      category: f.category,
      label: f.label,
      originalName: f.originalName,
      mimeType: f.mimeType,
      sizeBytes: f.sizeBytes,
      courseId: f.courseId,
      createdAt: f.createdAt,
    })),
  }

  if (actor.role === 'admin') {
    const compMap = new Map(
      db
        .select({ id: companies.id, name: companies.name })
        .from(companies)
        .all()
        .map((c) => [c.id, c.name]),
    )
    detail.blocks = blockRows.map((b) => ({
      id: b.id,
      companyId: b.companyId,
      companyName: compMap.get(b.companyId) ?? 'Unknown',
      lecturerId: b.lecturerId,
      lecturerName: user.name,
      lecturerEmail: user.email,
      reason: b.reason,
      createdByUserId: b.createdByUserId,
      createdAt: b.createdAt,
    }))
  }

  return detail
}

export function updateLecturerProfile(
  actor: SessionActor,
  input: UpdateLecturerProfileInput,
  targetLecturerId?: string,
  db: AppDatabase = getDb().db,
): LecturerDetailDto {
  const lecturerId = targetLecturerId ?? actor.id
  if (actor.role === 'company') {
    throw new DaoError(403, 'FORBIDDEN', 'Companies cannot edit lecturer profiles')
  }
  if (actor.role === 'lecturer' && lecturerId !== actor.id) {
    throw new DaoError(403, 'FORBIDDEN', 'You can only edit your own profile')
  }

  db.transaction(
    (tx) => {
      const user = tx
        .select()
        .from(users)
        .where(and(eq(users.id, lecturerId), eq(users.role, 'lecturer')))
        .get()
      if (!user) {
        throw new DaoError(404, 'LECTURER_NOT_FOUND', 'Lecturer not found')
      }
      const nowIso = nowUtcIso()

      if (input.name && input.name.trim()) {
        tx.update(users)
          .set({ name: input.name.trim(), updatedAt: nowIso })
          .where(eq(users.id, lecturerId))
          .run()
      }

      const existingProfile = tx
        .select()
        .from(lecturerProfiles)
        .where(eq(lecturerProfiles.userId, lecturerId))
        .get()

      if (existingProfile) {
        tx.update(lecturerProfiles)
          .set({
            headline: input.headline,
            bio: input.bio,
            qualificationsText: input.qualificationsText,
            skillsJson: JSON.stringify(input.skills),
            phone: input.phone,
            city: input.city,
            website: input.website,
            updatedAt: nowIso,
          })
          .where(eq(lecturerProfiles.userId, lecturerId))
          .run()
      } else {
        tx.insert(lecturerProfiles)
          .values({
            userId: lecturerId,
            headline: input.headline,
            bio: input.bio,
            qualificationsText: input.qualificationsText,
            skillsJson: JSON.stringify(input.skills),
            phone: input.phone,
            city: input.city,
            website: input.website,
            payoutMode: 'percent',
            payoutValue: 5000,
            createdAt: nowIso,
            updatedAt: nowIso,
          })
          .run()
      }

      insertAuditLogInTx(tx, {
        actor,
        action: 'lecturer.profile_updated',
        entityType: 'user',
        entityId: lecturerId,
        summary: `Updated profile for ${user.email}`,
        details: { skillsCount: input.skills.length },
        nowIso,
      })
    },
    { behavior: 'immediate' },
  )

  return getLecturerDetail(actor, lecturerId, db)
}

export function updateLecturerPayout(
  actor: SessionActor,
  lecturerId: string,
  input: UpdateLecturerPayoutInput,
  db: AppDatabase = getDb().db,
): LecturerDetailDto {
  requireAdmin(actor)
  if (input.payoutMode === 'percent' && input.payoutValue > 10000) {
    throw new DaoError(400, 'INVALID_PAYOUT', 'Percent payout cannot exceed 100% (10000 bps)')
  }

  db.transaction(
    (tx) => {
      const user = tx
        .select()
        .from(users)
        .where(and(eq(users.id, lecturerId), eq(users.role, 'lecturer')))
        .get()
      if (!user) {
        throw new DaoError(404, 'LECTURER_NOT_FOUND', 'Lecturer not found')
      }
      const nowIso = nowUtcIso()
      const existing = tx
        .select()
        .from(lecturerProfiles)
        .where(eq(lecturerProfiles.userId, lecturerId))
        .get()

      if (existing) {
        tx.update(lecturerProfiles)
          .set({
            payoutMode: input.payoutMode,
            payoutValue: input.payoutValue,
            updatedAt: nowIso,
          })
          .where(eq(lecturerProfiles.userId, lecturerId))
          .run()
      } else {
        tx.insert(lecturerProfiles)
          .values({
            userId: lecturerId,
            headline: '',
            bio: '',
            qualificationsText: '',
            skillsJson: '[]',
            phone: '',
            city: '',
            website: '',
            payoutMode: input.payoutMode,
            payoutValue: input.payoutValue,
            createdAt: nowIso,
            updatedAt: nowIso,
          })
          .run()
      }

      insertAuditLogInTx(tx, {
        actor,
        action: 'lecturer.payout_updated',
        entityType: 'user',
        entityId: lecturerId,
        summary: `Updated payout rule for ${user.email} to ${input.payoutMode}:${input.payoutValue}`,
        details: { payoutMode: input.payoutMode, payoutValue: input.payoutValue },
        nowIso,
      })
    },
    { behavior: 'immediate' },
  )

  return getLecturerDetail(actor, lecturerId, db)
}

export function listCompanies(actor: SessionActor, db: AppDatabase = getDb().db): CompanyDto[] {
  let rows: CompanyRow[] = []

  if (actor.role === 'admin') {
    rows = db.select().from(companies).orderBy(asc(companies.name)).all()
  } else if (actor.role === 'company') {
    if (!actor.companyId) return []
    rows = db.select().from(companies).where(eq(companies.id, actor.companyId)).all()
  } else {
    // Lecturer MUST NOT see companies that blocked them
    const blockedIds = db
      .select({ companyId: companyLecturerBlocks.companyId })
      .from(companyLecturerBlocks)
      .where(eq(companyLecturerBlocks.lecturerId, actor.id))
      .all()
      .map((b) => b.companyId)

    rows =
      blockedIds.length > 0
        ? db
            .select()
            .from(companies)
            .where(notInArray(companies.id, blockedIds))
            .orderBy(asc(companies.name))
            .all()
        : db.select().from(companies).orderBy(asc(companies.name)).all()
  }

  const courseCounts = new Map<string, number>()
  const allCourses = db.select({ companyId: courses.companyId }).from(courses).all()
  for (const c of allCourses) {
    courseCounts.set(c.companyId, (courseCounts.get(c.companyId) ?? 0) + 1)
  }

  const blocksByCompany = new Map<string, string[]>()
  if (actor.role === 'admin' || actor.role === 'company') {
    const blocks = db.select().from(companyLecturerBlocks).all()
    for (const b of blocks) {
      const list = blocksByCompany.get(b.companyId) ?? []
      list.push(b.lecturerId)
      blocksByCompany.set(b.companyId, list)
    }
  }

  return rows.map((row) =>
    mapCompanyDto(actor, row, courseCounts.get(row.id) ?? 0, blocksByCompany.get(row.id) ?? []),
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

  if (actor.role === 'lecturer') {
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
    if (block) {
      throw new DaoError(404, 'COMPANY_NOT_FOUND', 'Company not found')
    }
  }

  const courseCount =
    db.select({ count: count() }).from(courses).where(eq(courses.companyId, companyId)).get()
      ?.count ?? 0

  const blockedLecturerIds =
    actor.role === 'admin' || actor.role === 'company'
      ? db
          .select({ lecturerId: companyLecturerBlocks.lecturerId })
          .from(companyLecturerBlocks)
          .where(eq(companyLecturerBlocks.companyId, companyId))
          .all()
          .map((b) => b.lecturerId)
      : []

  return mapCompanyDto(actor, row, Number(courseCount), blockedLecturerIds)
}

export function createCompany(
  actor: SessionActor,
  input: CreateCompanyInput,
  db: AppDatabase = getDb().db,
): CompanyDto {
  requireAdmin(actor)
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
        const inserted = tx
          .insert(companies)
          .values({
            id,
            code: normalizedCode,
            name: input.name.trim(),
            labelTone: input.labelTone,
            contactPerson: input.contactPerson.trim(),
            contactEmail: input.contactEmail.trim().toLowerCase(),
            phone: input.phone.trim(),
            website: input.website?.trim() || null,
            address: input.address?.trim() || null,
            defaultHasCredentials: input.defaultHasCredentials,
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
  if (actor.role === 'lecturer') {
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
          actor.role === 'admin' && input.code ? input.code.trim().toUpperCase() : existing.code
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
        const updated = tx
          .update(companies)
          .set({
            code: nextCode,
            name: actor.role === 'admin' && input.name ? input.name.trim() : existing.name,
            labelTone:
              actor.role === 'admin' && input.labelTone ? input.labelTone : existing.labelTone,
            contactPerson: input.contactPerson
              ? input.contactPerson.trim()
              : existing.contactPerson,
            contactEmail: input.contactEmail
              ? input.contactEmail.trim().toLowerCase()
              : existing.contactEmail,
            phone: input.phone !== undefined ? input.phone.trim() : existing.phone,
            website: input.website !== undefined ? input.website?.trim() || null : existing.website,
            address: input.address !== undefined ? input.address?.trim() || null : existing.address,
            defaultHasCredentials:
              input.defaultHasCredentials !== undefined
                ? input.defaultHasCredentials
                : existing.defaultHasCredentials,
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

export function blockLecturerForCompany(
  actor: SessionActor,
  companyId: string,
  input: BlockLecturerInput,
  db: AppDatabase = getDb().db,
): { blocked: true; alreadyBlocked: boolean; block: CompanyBlockDto } {
  if (actor.role === 'lecturer') {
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
        .where(and(eq(users.id, input.lecturerId), eq(users.role, 'lecturer')))
        .get()
      if (!lecturer) {
        throw new DaoError(404, 'LECTURER_NOT_FOUND', 'Lecturer not found')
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

      insertAuditLogInTx(tx, {
        actor,
        action: 'company.lecturer_blocked',
        entityType: 'company_lecturer_block',
        entityId: blockId,
        summary: `Blocked lecturer ${lecturer.name} for ${company.name}`,
        details: { companyId, lecturerId: input.lecturerId, reason },
        nowIso,
      })

      const adminEmails = getActiveAdminEmailsInTx(tx)
      enqueueEmailsInTx(
        tx,
        adminEmails,
        `[Luminovia] Dozent gesperrt: ${lecturer.name} (${company.name})`,
        `Unternehmen: ${company.name}\nDozent: ${lecturer.name} (${lecturer.email})\nDurchgeführt von: ${actor.name} (${actor.email})\nGrund: ${reason || 'Nicht angegeben'}\n\nDer Dozent sieht ab sofort keine offenen Kurse dieses Unternehmens mehr.`,
        undefined,
        nowIso,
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
  if (actor.role === 'lecturer') {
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
        insertAuditLogInTx(tx, {
          actor,
          action: 'company.lecturer_unblocked',
          entityType: 'company_lecturer_block',
          entityId: deleted.id,
          summary: `Unblocked lecturer ${lecturerId} for company ${companyId}`,
          details: { companyId, lecturerId },
        })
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
  if (actor.role === 'lecturer') {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot list company blocks')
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
