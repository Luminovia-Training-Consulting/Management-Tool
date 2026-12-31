import { randomUUID } from 'node:crypto'
import { and, desc, eq, inArray, or } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, courses, ratings, users } from '../db/schema'
import type { RatingRow } from '../db/schema'
import type { CreateRatingInput, UpdateRatingInput } from '../../shared/schemas/finance'
import { nowUtcIso } from '../../shared/utils/dates'
import { DaoError, enqueueEmailInTx, insertAuditLogInTx } from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'

export interface RatingDto {
  id: string
  lecturerId: string
  lecturerName: string
  lecturerAvatarFileId: string | null
  companyId: string | null
  companyName: string | null
  courseId: string | null
  courseCode: string | null
  authorUserId: string | null
  authorName: string
  authorAvatarFileId: string | null
  stars: number
  comment: string
  createdAt: string
}

function loadRatingDtoInTx(tx: DbOrTx, row: RatingRow): RatingDto {
  const lec = tx
    .select({ name: users.name, avatarFileId: users.avatarFileId })
    .from(users)
    .where(eq(users.id, row.lecturerId))
    .get()
  const author = row.authorUserId
    ? tx
        .select({ avatarFileId: users.avatarFileId })
        .from(users)
        .where(eq(users.id, row.authorUserId))
        .get()
    : undefined
  const companyName = row.companyId
    ? (tx
        .select({ name: companies.name })
        .from(companies)
        .where(eq(companies.id, row.companyId))
        .get()?.name ?? null)
    : null
  const courseCode = row.courseId
    ? (tx
        .select({ courseCode: courses.courseCode })
        .from(courses)
        .where(eq(courses.id, row.courseId))
        .get()?.courseCode ?? null)
    : null
  return {
    id: row.id,
    lecturerId: row.lecturerId,
    lecturerName: lec?.name ?? 'Unknown',
    lecturerAvatarFileId: lec?.avatarFileId ?? null,
    companyId: row.companyId,
    companyName,
    courseId: row.courseId,
    courseCode,
    authorUserId: row.authorUserId,
    authorName: row.authorName,
    authorAvatarFileId: author?.avatarFileId ?? null,
    stars: row.stars,
    comment: row.comment,
    createdAt: row.createdAt,
  }
}

export function listRatings(
  actor: SessionActor,
  lecturerId?: string,
  db: AppDatabase = getDb().db,
): RatingDto[] {
  const conditions = []
  if (actor.role === 'lecturer') {
    conditions.push(eq(ratings.lecturerId, actor.id))
  } else if (actor.role === 'company' && !lecturerId) {
    if (!actor.companyId) return []
    conditions.push(eq(ratings.companyId, actor.companyId))
  }
  if (lecturerId) conditions.push(eq(ratings.lecturerId, lecturerId))

  const rows: RatingRow[] =
    conditions.length > 0
      ? db
          .select()
          .from(ratings)
          .where(and(...conditions))
          .orderBy(desc(ratings.createdAt))
          .all()
      : db.select().from(ratings).orderBy(desc(ratings.createdAt)).all()
  if (rows.length === 0) return []

  const userIds = [
    ...new Set(
      rows.flatMap((r) => [r.lecturerId, r.authorUserId]).filter((id): id is string => Boolean(id)),
    ),
  ]
  const companyIds = [
    ...new Set(rows.map((r) => r.companyId).filter((id): id is string => Boolean(id))),
  ]
  const courseIds = [
    ...new Set(rows.map((r) => r.courseId).filter((id): id is string => Boolean(id))),
  ]

  const userMap = new Map(
    userIds.length > 0
      ? db
          .select({ id: users.id, name: users.name, avatarFileId: users.avatarFileId })
          .from(users)
          .where(inArray(users.id, userIds))
          .all()
          .map((u) => [u.id, u])
      : [],
  )
  const companyMap = new Map(
    companyIds.length > 0
      ? db
          .select({ id: companies.id, name: companies.name })
          .from(companies)
          .where(inArray(companies.id, companyIds))
          .all()
          .map((c) => [c.id, c.name])
      : [],
  )
  const courseMap = new Map(
    courseIds.length > 0
      ? db
          .select({ id: courses.id, courseCode: courses.courseCode })
          .from(courses)
          .where(inArray(courses.id, courseIds))
          .all()
          .map((c) => [c.id, c.courseCode])
      : [],
  )

  return rows.map((r) => {
    const isRedacted =
      actor.role === 'company' &&
      Boolean(lecturerId) &&
      !(actor.companyId && r.companyId === actor.companyId)
    const lec = userMap.get(r.lecturerId)
    const author = r.authorUserId ? userMap.get(r.authorUserId) : undefined
    return {
      id: r.id,
      lecturerId: r.lecturerId,
      lecturerName: lec?.name ?? 'Unknown',
      lecturerAvatarFileId: lec?.avatarFileId ?? null,
      companyId: isRedacted ? null : r.companyId,
      companyName: isRedacted
        ? 'Verifiziertes Unternehmen'
        : r.companyId
          ? (companyMap.get(r.companyId) ?? null)
          : null,
      courseId: isRedacted ? null : r.courseId,
      courseCode: isRedacted ? null : r.courseId ? (courseMap.get(r.courseId) ?? null) : null,
      authorUserId: isRedacted ? null : r.authorUserId,
      authorName: isRedacted ? 'Verifiziertes Unternehmen' : r.authorName,
      authorAvatarFileId: isRedacted ? null : (author?.avatarFileId ?? null),
      stars: r.stars,
      comment: r.comment,
      createdAt: r.createdAt,
    }
  })
}

export function createRating(
  actor: SessionActor,
  input: CreateRatingInput,
  db: AppDatabase = getDb().db,
): RatingDto {
  if (actor.role === 'lecturer') {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot submit ratings')
  }
  return db.transaction(
    (tx) => {
      const lecturer = tx
        .select({ id: users.id, name: users.name, email: users.email })
        .from(users)
        .where(
          and(
            eq(users.id, input.lecturerId),
            or(eq(users.role, 'lecturer'), eq(users.isLecturer, true)),
          ),
        )
        .get()
      if (!lecturer) throw new DaoError(404, 'LECTURER_NOT_FOUND', 'Lecturer not found')

      let resolvedCompanyId: string | null = actor.role === 'company' ? actor.companyId : null
      if (input.courseId) {
        const course = tx
          .select({ companyId: courses.companyId })
          .from(courses)
          .where(eq(courses.id, input.courseId))
          .get()
        if (!course) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
        if (actor.role === 'company' && course.companyId !== actor.companyId) {
          throw new DaoError(403, 'FORBIDDEN', 'You can only rate courses for your own company')
        }
        resolvedCompanyId = resolvedCompanyId ?? course.companyId
      }

      const id = randomUUID()
      const nowIso = nowUtcIso()
      const created = tx
        .insert(ratings)
        .values({
          id,
          lecturerId: input.lecturerId,
          companyId: resolvedCompanyId,
          courseId: input.courseId ?? null,
          authorUserId: actor.id,
          authorName: actor.name,
          stars: input.stars,
          comment: input.comment.trim(),
          createdAt: nowIso,
        })
        .returning()
        .get()
      if (!created) throw new DaoError(500, 'RATING_CREATE_FAILED', 'Failed to create rating')

      const dto = loadRatingDtoInTx(tx, created)
      enqueueEmailInTx(tx, {
        to: lecturer.email,
        subject: `[Luminovia] Neue Bewertung erhalten (${input.stars}/5 Sterne)`,
        text: `Hallo ${lecturer.name},\n\nSie haben eine neue Bewertung von ${actor.name}${dto.companyName ? ` (${dto.companyName})` : ''} erhalten:\nSterne: ${input.stars}/5\nKommentar: ${created.comment}`,
        nowIso,
        category: 'rating',
        link: '/profile',
      })
      insertAuditLogInTx(tx, {
        actor,
        action: 'rating.created',
        entityType: 'rating',
        entityId: id,
        summary: `Rated ${lecturer.name} ${input.stars}/5 stars`,
        details: { lecturerId: input.lecturerId, stars: input.stars, companyId: resolvedCompanyId },
        nowIso,
      })
      return dto
    },
    { behavior: 'immediate' },
  )
}

export function updateRating(
  actor: SessionActor,
  ratingId: string,
  input: UpdateRatingInput,
  db: AppDatabase = getDb().db,
): RatingDto {
  if (actor.role === 'lecturer') {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot edit ratings')
  }
  return db.transaction(
    (tx) => {
      const existing = tx.select().from(ratings).where(eq(ratings.id, ratingId)).get()
      if (!existing) throw new DaoError(404, 'RATING_NOT_FOUND', 'Rating not found')
      if (
        actor.role === 'company' &&
        (!actor.companyId || existing.companyId !== actor.companyId)
      ) {
        throw new DaoError(403, 'FORBIDDEN', 'You can only edit your own company ratings')
      }
      const updated = tx
        .update(ratings)
        .set({ stars: input.stars, comment: input.comment.trim() })
        .where(eq(ratings.id, ratingId))
        .returning()
        .get()
      if (!updated) throw new DaoError(500, 'RATING_UPDATE_FAILED', 'Failed to update rating')

      const nowIso = nowUtcIso()
      insertAuditLogInTx(tx, {
        actor,
        action: 'rating.updated',
        entityType: 'rating',
        entityId: ratingId,
        summary: `Updated rating ${ratingId} to ${updated.stars}/5 stars`,
        details: {
          lecturerId: updated.lecturerId,
          previousStars: existing.stars,
          stars: updated.stars,
        },
        nowIso,
      })
      const lec = tx
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, updated.lecturerId))
        .get()
      if (lec) {
        enqueueEmailInTx(tx, {
          to: lec.email,
          subject: `[Luminovia] Bewertung aktualisiert (${updated.stars}/5 Sterne)`,
          text: `Eine Bewertung in Ihrem Dozentenprofil wurde auf ${updated.stars}/5 Sterne aktualisiert.`,
          nowIso,
          category: 'rating',
          link: '/profile',
        })
      }
      return loadRatingDtoInTx(tx, updated)
    },
    { behavior: 'immediate' },
  )
}

export function deleteRating(
  actor: SessionActor,
  ratingId: string,
  db: AppDatabase = getDb().db,
): { deleted: true; id: string } {
  if (actor.role === 'lecturer' || actor.role === 'manager') {
    throw new DaoError(403, 'FORBIDDEN', 'Only admins or the owning company can delete ratings')
  }
  return db.transaction(
    (tx) => {
      const existing = tx.select().from(ratings).where(eq(ratings.id, ratingId)).get()
      if (!existing) throw new DaoError(404, 'RATING_NOT_FOUND', 'Rating not found')
      if (
        actor.role === 'company' &&
        (!actor.companyId || existing.companyId !== actor.companyId)
      ) {
        throw new DaoError(403, 'FORBIDDEN', 'You can only delete your own company ratings')
      }
      const nowIso = nowUtcIso()
      tx.delete(ratings).where(eq(ratings.id, ratingId)).run()
      insertAuditLogInTx(tx, {
        actor,
        action: 'rating.deleted',
        entityType: 'rating',
        entityId: ratingId,
        summary: `Deleted rating ${ratingId}`,
        details: { lecturerId: existing.lecturerId },
        nowIso,
      })
      const lec = tx
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, existing.lecturerId))
        .get()
      if (lec) {
        enqueueEmailInTx(tx, {
          to: lec.email,
          subject: '[Luminovia] Bewertung entfernt',
          text: 'Eine Bewertung wurde aus Ihrem Dozentenprofil entfernt.',
          nowIso,
          category: 'rating',
          link: '/profile',
        })
      }
      return { deleted: true as const, id: ratingId }
    },
    { behavior: 'immediate' },
  )
}
