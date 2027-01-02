import { and, asc, count, desc, eq, inArray, isNull, ne } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import {
  companies,
  companyLecturerBlocks,
  courses,
  files,
  invoices,
  lecturerProfiles,
  ratings,
  users,
} from '../db/schema'
import type { FileRow, LecturerProfileRow } from '../db/schema'
import type {
  UpdateLecturerPayoutInput,
  UpdateLecturerProfileInput,
} from '../../shared/schemas/auth'
import { isLecturerRole, isManagementRole, isSeniorLecturerRole } from '../../shared/schemas/common'
import type { PayoutModeType, UserRole } from '../../shared/schemas/common'
import { nowUtcIso } from '../../shared/utils/dates'
import { computeAvgRating, defaultPayoutForRole } from '../../shared/utils/money'
import {
  DaoError,
  enqueueEmailInTx,
  insertAuditLogInTx,
  isLecturerUserSql,
  requireManagement,
  safeJsonParse,
} from './audit.dao'
import type { SessionActor } from './audit.dao'
import { rejectLecturerPendingApplicationsInTx } from './cascade-cleanup.dao'
import type { CompanyBlockDto } from './companies.dao'
import { canActorDeleteFile, loadCompanyAffiliatedLecturerIds } from './file-access.dao'

export interface LecturerListItemDto {
  id: string
  email: string
  name: string
  role: UserRole
  isLecturer: boolean
  canBookCourses: boolean
  isActive: boolean
  avatarFileId: string | null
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
  courseTitle: string | null
  authorName: string
  authorAvatarFileId: string | null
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
  canDelete: boolean
  createdAt: string
}

export interface LecturerDetailDto extends LecturerListItemDto {
  ratings: LecturerDetailRatingDto[]
  files: LecturerDetailFileDto[]
  blocks?: CompanyBlockDto[]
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
    stripContactPii?: boolean
  },
): LecturerListItemDto {
  const defaults = defaultPayoutForRole(user.role)
  const maskPii = Boolean(stats.stripContactPii)
  const base: LecturerListItemDto = {
    id: user.id,
    email: maskPii ? '' : user.email,
    name: user.name,
    role: user.role,
    isLecturer: isLecturerRole(user.role) || user.isLecturer,
    canBookCourses: user.canBookCourses,
    isActive: user.isActive,
    avatarFileId: user.avatarFileId,
    headline: profile?.headline ?? '',
    bio: profile?.bio || user.bio || '',
    qualificationsText: profile?.qualificationsText ?? '',
    skills: safeJsonParse<string[]>(profile?.skillsJson ?? '[]', []),
    phone: maskPii ? '' : (profile?.phone ?? ''),
    city: profile?.city ?? '',
    website: profile?.website ?? '',
    avgRating: stats.avgRating,
    ratingCount: stats.ratingCount,
    assignedCoursesCount: stats.assignedCoursesCount,
    createdAt: user.createdAt,
  }

  if (isManagementRole(actor.role)) {
    base.payoutMode = profile?.payoutMode ?? defaults.mode
    base.payoutValue = profile?.payoutValue ?? defaults.value
    base.blockedByCompanyIds = stats.blockedByCompanyIds
  } else if (isLecturerRole(actor.role)) {
    base.payoutMode = profile?.payoutMode ?? defaults.mode
    base.payoutValue = profile?.payoutValue ?? defaults.value
  } else if (actor.role === 'company') {
    base.role = isSeniorLecturerRole(user.role) ? 'senior_lecturer' : 'lecturer'
    base.isBlockedByCompany = Boolean(stats.blockForCompany)
    base.blockReason = stats.blockForCompany?.reason ?? null
  }

  return base
}

export function listLecturers(
  actor: SessionActor,
  db: AppDatabase = getDb().db,
): LecturerListItemDto[] {
  const lecturerRows = isLecturerRole(actor.role)
    ? db
        .select()
        .from(users)
        .where(and(eq(users.id, actor.id), isLecturerUserSql()))
        .all()
    : actor.role === 'company'
      ? db
          .select()
          .from(users)
          .where(and(isLecturerUserSql(), eq(users.isActive, true)))
          .orderBy(asc(users.name))
          .all()
      : db.select().from(users).where(isLecturerUserSql()).orderBy(asc(users.name)).all()

  if (lecturerRows.length === 0) return []
  const lecturerIds = lecturerRows.map((u) => u.id)

  const profileMap = new Map(
    db
      .select()
      .from(lecturerProfiles)
      .where(inArray(lecturerProfiles.userId, lecturerIds))
      .all()
      .map((p) => [p.userId, p]),
  )

  const ratingsByLecturer = new Map<string, number[]>()
  for (const r of db
    .select({ lecturerId: ratings.lecturerId, stars: ratings.stars })
    .from(ratings)
    .where(inArray(ratings.lecturerId, lecturerIds))
    .all()) {
    const arr = ratingsByLecturer.get(r.lecturerId) ?? []
    arr.push(r.stars)
    ratingsByLecturer.set(r.lecturerId, arr)
  }

  const assignedCounts = new Map<string, number>()
  const assignedWhere =
    actor.role === 'company' && actor.companyId
      ? and(
          inArray(courses.lecturerId, lecturerIds),
          inArray(courses.status, ['assigned', 'completed']),
          isNull(courses.archivedAt),
          eq(courses.companyId, actor.companyId),
        )
      : and(
          inArray(courses.lecturerId, lecturerIds),
          inArray(courses.status, ['assigned', 'completed']),
          isNull(courses.archivedAt),
        )
  for (const c of db
    .select({ lecturerId: courses.lecturerId, cnt: count() })
    .from(courses)
    .where(assignedWhere)
    .groupBy(courses.lecturerId)
    .all()) {
    if (!c.lecturerId) continue
    assignedCounts.set(c.lecturerId, Number(c.cnt))
  }

  const blockedCompanyIdsByLecturer = new Map<string, string[]>()
  const companyBlockByLecturer = new Map<string, { reason: string }>()
  for (const b of db
    .select()
    .from(companyLecturerBlocks)
    .where(inArray(companyLecturerBlocks.lecturerId, lecturerIds))
    .all()) {
    const list = blockedCompanyIdsByLecturer.get(b.lecturerId) ?? []
    list.push(b.companyId)
    blockedCompanyIdsByLecturer.set(b.lecturerId, list)
    if (actor.role === 'company' && actor.companyId && b.companyId === actor.companyId) {
      companyBlockByLecturer.set(b.lecturerId, { reason: b.reason })
    }
  }

  const companyAffiliatedIds =
    actor.role === 'company' && actor.companyId
      ? loadCompanyAffiliatedLecturerIds(db, actor.companyId)
      : null

  return lecturerRows.map((user) => {
    const starsList = ratingsByLecturer.get(user.id) ?? []
    return mapLecturerItem(actor, user, profileMap.get(user.id), {
      avgRating: computeAvgRating(starsList),
      ratingCount: starsList.length,
      assignedCoursesCount: assignedCounts.get(user.id) ?? 0,
      blockedByCompanyIds: blockedCompanyIdsByLecturer.get(user.id) ?? [],
      blockForCompany: companyBlockByLecturer.get(user.id),
      stripContactPii:
        actor.role === 'company'
          ? !(companyAffiliatedIds && companyAffiliatedIds.has(user.id))
          : false,
    })
  })
}

export function getLecturerDetail(
  actor: SessionActor,
  lecturerId: string,
  db: AppDatabase = getDb().db,
): LecturerDetailDto {
  if (isLecturerRole(actor.role) && actor.id !== lecturerId) {
    throw new DaoError(403, 'FORBIDDEN', 'You can only view your own lecturer profile')
  }

  const user = db
    .select()
    .from(users)
    .where(and(eq(users.id, lecturerId), isLecturerUserSql()))
    .get()
  if (!user || (actor.role === 'company' && !user.isActive)) {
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
        and(
          eq(courses.lecturerId, lecturerId),
          inArray(courses.status, ['assigned', 'completed']),
          isNull(courses.archivedAt),
          actor.role === 'company' && actor.companyId
            ? eq(courses.companyId, actor.companyId)
            : undefined,
        ),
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
  const companyAffiliated =
    actor.role === 'company'
      ? Boolean(
          actor.companyId && loadCompanyAffiliatedLecturerIds(db, actor.companyId).has(lecturerId),
        )
      : true

  const item = mapLecturerItem(actor, user, profile, {
    avgRating: computeAvgRating(allStars),
    ratingCount: allStars.length,
    assignedCoursesCount: Number(courseCount),
    blockedByCompanyIds: blockRows.map((b) => b.companyId),
    blockForCompany: companyBlock ? { reason: companyBlock.reason } : undefined,
    stripContactPii: actor.role === 'company' && !companyAffiliated,
  })

  // Exclude avatars from document lists; companies only see cv & qualification for affiliated unblocked lecturers.
  const fileQueryRows =
    actor.role === 'company'
      ? !companyAffiliated
        ? []
        : db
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
          .where(and(eq(files.ownerUserId, lecturerId), ne(files.category, 'avatar')))
          .orderBy(desc(files.createdAt))
          .all()

  const queryFileIds = fileQueryRows.map((f) => f.id)
  const linkedInvoiceFileIds = new Set(
    actor.role !== 'admin' && queryFileIds.length > 0
      ? db
          .select({ fileId: invoices.fileId })
          .from(invoices)
          .where(inArray(invoices.fileId, queryFileIds))
          .all()
          .map((i) => i.fileId)
          .filter((id): id is string => Boolean(id))
      : [],
  )

  const courseIds = [
    ...new Set(
      [...ratingRows.map((r) => r.courseId), ...fileQueryRows.map((f) => f.courseId)].filter(
        (id): id is string => Boolean(id),
      ),
    ),
  ]
  const courseMetaMap = new Map(
    courseIds.length > 0
      ? db
          .select({
            id: courses.id,
            title: courses.title,
            companyId: courses.companyId,
            archivedAt: courses.archivedAt,
          })
          .from(courses)
          .where(inArray(courses.id, courseIds))
          .all()
          .map((c) => [c.id, c])
      : [],
  )
  const authorIds = [
    ...new Set(ratingRows.map((r) => r.authorUserId).filter((id): id is string => Boolean(id))),
  ]
  const authorAvatarMap = new Map(
    authorIds.length > 0
      ? db
          .select({ id: users.id, avatarFileId: users.avatarFileId })
          .from(users)
          .where(inArray(users.id, authorIds))
          .all()
          .map((u) => [u.id, u.avatarFileId])
      : [],
  )

  const detail: LecturerDetailDto = {
    ...item,
    ratings: ratingRows.map((r) => {
      const redactForCompany =
        actor.role === 'company' && (!actor.companyId || r.companyId !== actor.companyId)
      return {
        id: r.id,
        companyId: redactForCompany ? null : r.companyId,
        courseId: redactForCompany ? null : r.courseId,
        courseTitle:
          redactForCompany || !r.courseId ? null : (courseMetaMap.get(r.courseId)?.title ?? null),
        authorName: redactForCompany ? 'Verifiziertes Unternehmen' : r.authorName,
        authorAvatarFileId:
          redactForCompany || !r.authorUserId
            ? null
            : (authorAvatarMap.get(r.authorUserId) ?? null),
        stars: r.stars,
        comment: r.comment,
        createdAt: r.createdAt,
      }
    }),
    files: fileQueryRows.map((f) => {
      const cMeta = f.courseId ? courseMetaMap.get(f.courseId) : undefined
      const redactCourse =
        actor.role === 'company' &&
        (!actor.companyId ||
          !cMeta ||
          Boolean(cMeta.archivedAt) ||
          cMeta.companyId !== actor.companyId)
      return {
        id: f.id,
        category: f.category,
        label: f.label,
        originalName: f.originalName,
        mimeType: f.mimeType,
        sizeBytes: f.sizeBytes,
        courseId: redactCourse ? null : f.courseId,
        canDelete:
          canActorDeleteFile(actor, f, user.role) &&
          (actor.role === 'admin' || !linkedInvoiceFileIds.has(f.id)),
        createdAt: f.createdAt,
      }
    }),
  }

  if (isManagementRole(actor.role)) {
    const blockCompanyIds = [...new Set(blockRows.map((b) => b.companyId))]
    const compMap = new Map(
      blockCompanyIds.length > 0
        ? db
            .select({ id: companies.id, name: companies.name })
            .from(companies)
            .where(inArray(companies.id, blockCompanyIds))
            .all()
            .map((c) => [c.id, c.name])
        : [],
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
  if (isLecturerRole(actor.role) && lecturerId !== actor.id) {
    throw new DaoError(403, 'FORBIDDEN', 'You can only edit your own profile')
  }

  db.transaction(
    (tx) => {
      const user = tx
        .select()
        .from(users)
        .where(and(eq(users.id, lecturerId), isLecturerUserSql()))
        .get()
      if (!user) {
        throw new DaoError(404, 'LECTURER_NOT_FOUND', 'Lecturer not found')
      }
      if (
        actor.role === 'manager' &&
        (user.role === 'admin' || (user.role === 'manager' && user.id !== actor.id))
      ) {
        throw new DaoError(
          403,
          'FORBIDDEN',
          'Management cannot modify admin or peer manager accounts',
        )
      }
      const existingProfile = tx
        .select()
        .from(lecturerProfiles)
        .where(eq(lecturerProfiles.userId, lecturerId))
        .get()
      const nextHeadline =
        input.headline !== undefined ? input.headline : (existingProfile?.headline ?? '')
      const nextBio = input.bio !== undefined ? input.bio : (existingProfile?.bio ?? user.bio ?? '')
      const nextQualifications =
        input.qualificationsText !== undefined
          ? input.qualificationsText
          : (existingProfile?.qualificationsText ?? '')
      const nextSkills =
        input.skills !== undefined
          ? [...new Set(input.skills.map((s) => s.trim()).filter(Boolean))]
          : safeJsonParse<string[]>(existingProfile?.skillsJson ?? '[]', [])
      const nextPhone = input.phone !== undefined ? input.phone : (existingProfile?.phone ?? '')
      const nextCity = input.city !== undefined ? input.city : (existingProfile?.city ?? '')
      const nextWebsite =
        input.website !== undefined ? input.website : (existingProfile?.website ?? '')

      const nowIso = nowUtcIso()
      if (
        actor.role === 'manager' &&
        user.id === actor.id &&
        input.canBookCourses !== undefined &&
        input.canBookCourses !== user.canBookCourses
      ) {
        throw new DaoError(403, 'FORBIDDEN', 'Managers cannot modify their own booking permissions')
      }
      const canUpdateBooking =
        (actor.role === 'admin' || (actor.role === 'manager' && user.id !== actor.id)) &&
        input.canBookCourses !== undefined
      const nextCanBook = canUpdateBooking ? input.canBookCourses : user.canBookCourses
      const bookingChanged = canUpdateBooking && nextCanBook !== user.canBookCourses

      tx.update(users)
        .set({
          name: input.name && input.name.trim() ? input.name.trim() : user.name,
          bio: nextBio.trim().slice(0, 1000),
          ...(canUpdateBooking ? { canBookCourses: nextCanBook } : {}),
          ...(bookingChanged ? { sessionVersion: user.sessionVersion + 1 } : {}),
          updatedAt: nowIso,
        })
        .where(eq(users.id, lecturerId))
        .run()

      if (bookingChanged) {
        if (!nextCanBook) rejectLecturerPendingApplicationsInTx(tx, lecturerId, nowIso)
        enqueueEmailInTx(tx, {
          to: user.email,
          subject: nextCanBook
            ? '[Luminovia] Kursbuchung freigeschaltet'
            : '[Luminovia] Kursbuchung pausiert',
          text: nextCanBook
            ? 'Ihr Dozentenkonto wurde für die direkte Kursbuchung im Job Board freigeschaltet.'
            : 'Die direkte Kursbuchung für Ihr Dozentenkonto wurde pausiert.',
          nowIso,
          category: 'system',
          link: '/board',
        })
      }

      if (existingProfile) {
        tx.update(lecturerProfiles)
          .set({
            headline: nextHeadline,
            bio: nextBio,
            qualificationsText: nextQualifications,
            skillsJson: JSON.stringify(nextSkills),
            phone: nextPhone,
            city: nextCity,
            website: nextWebsite,
            updatedAt: nowIso,
          })
          .where(eq(lecturerProfiles.userId, lecturerId))
          .run()
      } else {
        const defaults = defaultPayoutForRole(user.role)
        tx.insert(lecturerProfiles)
          .values({
            userId: lecturerId,
            headline: nextHeadline,
            bio: nextBio,
            qualificationsText: nextQualifications,
            skillsJson: JSON.stringify(nextSkills),
            phone: nextPhone,
            city: nextCity,
            website: nextWebsite,
            payoutMode: defaults.mode,
            payoutValue: defaults.value,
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
        details: {
          skillsCount: nextSkills.length,
          ...(canUpdateBooking ? { canBookCourses: nextCanBook } : {}),
        },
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
  requireManagement(actor)
  if (input.payoutMode === 'percent' && input.payoutValue > 10000) {
    throw new DaoError(400, 'INVALID_PAYOUT', 'Percent payout cannot exceed 100% (10000 bps)')
  }

  db.transaction(
    (tx) => {
      const user = tx
        .select()
        .from(users)
        .where(and(eq(users.id, lecturerId), isLecturerUserSql()))
        .get()
      if (!user) {
        throw new DaoError(404, 'LECTURER_NOT_FOUND', 'Lecturer not found')
      }
      if (actor.role === 'manager' && (user.role === 'admin' || user.role === 'manager')) {
        throw new DaoError(
          403,
          'FORBIDDEN',
          'Management cannot modify payout rules for admin or manager accounts',
        )
      }
      const nowIso = nowUtcIso()

      if (input.canBookCourses !== undefined && input.canBookCourses !== user.canBookCourses) {
        tx.update(users)
          .set({
            canBookCourses: input.canBookCourses,
            sessionVersion: user.sessionVersion + 1,
            updatedAt: nowIso,
          })
          .where(eq(users.id, lecturerId))
          .run()
        if (!input.canBookCourses) rejectLecturerPendingApplicationsInTx(tx, lecturerId, nowIso)
        enqueueEmailInTx(tx, {
          to: user.email,
          subject: input.canBookCourses
            ? '[Luminovia] Kursbuchung freigeschaltet'
            : '[Luminovia] Kursbuchung pausiert',
          text: input.canBookCourses
            ? 'Ihr Dozentenkonto wurde für die direkte Kursbuchung im Job Board freigeschaltet.'
            : 'Die direkte Kursbuchung für Ihr Dozentenkonto wurde pausiert.',
          nowIso,
          category: 'system',
          link: '/board',
        })
      }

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
        details: {
          payoutMode: input.payoutMode,
          payoutValue: input.payoutValue,
          ...(input.canBookCourses !== undefined ? { canBookCourses: input.canBookCourses } : {}),
        },
        nowIso,
      })
    },
    { behavior: 'immediate' },
  )

  return getLecturerDetail(actor, lecturerId, db)
}
