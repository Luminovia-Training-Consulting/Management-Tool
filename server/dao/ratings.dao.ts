import { randomUUID } from 'node:crypto'
import { and, desc, eq } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, courses, courseSessions, ratings, users } from '../db/schema'
import type { RatingRow } from '../db/schema'
import type { CreateRatingInput, UpdateRatingInput } from '../../shared/schemas/finance'
import { isLecturerRole, isManagementRole } from '../../shared/schemas/common'
import { nowUtcIso } from '../../shared/utils/dates'
import { DaoError, enqueueEmailInTx, insertAuditLogInTx, isLecturerUserSql } from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'

export interface RatingDto {
  id: string
  lecturerId: string
  lecturerName: string
  lecturerEmail?: string
  lecturerAvatarFileId: string | null
  companyId: string | null
  companyName: string | null
  courseId: string | null
  courseCode: string | null
  courseTitle: string | null
  authorUserId: string | null
  authorName: string
  authorAvatarFileId: string | null
  stars: number
  comment: string
  createdAt: string
}

function loadRatingDtoInTx(tx: DbOrTx, row: RatingRow, includeEmail = false): RatingDto {
  const lec = tx
    .select({ name: users.name, email: users.email, avatarFileId: users.avatarFileId })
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
  const courseRef = row.courseId
    ? tx
        .select({ courseCode: courses.courseCode, title: courses.title })
        .from(courses)
        .where(eq(courses.id, row.courseId))
        .get()
    : undefined
  return {
    id: row.id,
    lecturerId: row.lecturerId,
    lecturerName: lec?.name ?? 'Unknown',
    ...(includeEmail ? { lecturerEmail: lec?.email ?? '' } : {}),
    lecturerAvatarFileId: lec?.avatarFileId ?? null,
    companyId: row.companyId,
    companyName,
    courseId: row.courseId,
    courseCode: courseRef?.courseCode ?? null,
    courseTitle: courseRef?.title ?? null,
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
  if (isLecturerRole(actor.role)) {
    conditions.push(eq(ratings.lecturerId, actor.id))
  } else if (actor.role === 'company') {
    if (lecturerId) {
      const targetLec = db
        .select({ isActive: users.isActive })
        .from(users)
        .where(and(eq(users.id, lecturerId), isLecturerUserSql()))
        .get()
      if (!targetLec?.isActive) return []
    } else {
      if (!actor.companyId) return []
      conditions.push(eq(ratings.companyId, actor.companyId))
    }
  }
  if (lecturerId) conditions.push(eq(ratings.lecturerId, lecturerId))

  const rows = db.query.ratings
    .findMany({
      where: conditions.length > 0 ? and(...conditions) : undefined,
      orderBy: [desc(ratings.createdAt)],
      with: {
        lecturer: { columns: { name: true, email: true, avatarFileId: true } },
        author: { columns: { avatarFileId: true } },
        company: { columns: { name: true } },
        course: { columns: { courseCode: true, title: true } },
      },
    })
    .sync()

  const isMgmt = isManagementRole(actor.role)
  return rows.map((r) => {
    const isRedacted =
      actor.role === 'company' &&
      Boolean(lecturerId) &&
      !(actor.companyId && r.companyId === actor.companyId)
    return {
      id: r.id,
      lecturerId: r.lecturerId,
      lecturerName: r.lecturer?.name ?? 'Unknown',
      ...(isMgmt ? { lecturerEmail: r.lecturer?.email ?? '' } : {}),
      lecturerAvatarFileId: r.lecturer?.avatarFileId ?? null,
      companyId: isRedacted ? null : r.companyId,
      companyName: isRedacted ? 'Verifiziertes Unternehmen' : (r.company?.name ?? null),
      courseId: isRedacted ? null : r.courseId,
      courseCode: isRedacted ? null : (r.course?.courseCode ?? null),
      courseTitle: isRedacted ? null : (r.course?.title ?? null),
      authorUserId: isRedacted ? null : r.authorUserId,
      authorName: isRedacted ? 'Verifiziertes Unternehmen' : r.authorName,
      authorAvatarFileId: isRedacted ? null : (r.author?.avatarFileId ?? null),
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
  if (isLecturerRole(actor.role)) {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot submit ratings')
  }
  if (actor.id === input.lecturerId) {
    throw new DaoError(403, 'FORBIDDEN', 'You cannot rate yourself')
  }
  return db.transaction(
    (tx) => {
      const lecturer = tx
        .select({ id: users.id, name: users.name, email: users.email })
        .from(users)
        .where(and(eq(users.id, input.lecturerId), isLecturerUserSql()))
        .get()
      if (!lecturer) throw new DaoError(404, 'LECTURER_NOT_FOUND', 'Lecturer not found')

      let resolvedCompanyId: string | null = actor.role === 'company' ? actor.companyId : null
      if (input.courseId) {
        const course = tx
          .select({
            companyId: courses.companyId,
            lecturerId: courses.lecturerId,
            status: courses.status,
            archivedAt: courses.archivedAt,
          })
          .from(courses)
          .where(eq(courses.id, input.courseId))
          .get()
        if (!course) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
        if (course.archivedAt) {
          throw new DaoError(409, 'COURSE_ARCHIVED', 'Archived courses cannot be rated')
        }
        if (course.status !== 'assigned' && course.status !== 'completed') {
          throw new DaoError(
            409,
            'INVALID_COURSE_STATUS',
            'Ratings can only be submitted for assigned or completed courses',
          )
        }
        if (actor.role === 'company' && course.companyId !== actor.companyId) {
          throw new DaoError(403, 'FORBIDDEN', 'You can only rate courses for your own company')
        }
        const isSubstitute =
          course.lecturerId !== input.lecturerId &&
          Boolean(
            tx
              .select({ id: courseSessions.id })
              .from(courseSessions)
              .where(
                and(
                  eq(courseSessions.courseId, input.courseId),
                  eq(courseSessions.lecturerId, input.lecturerId),
                ),
              )
              .get(),
          )
        if (course.lecturerId !== input.lecturerId && !isSubstitute) {
          throw new DaoError(
            400,
            'LECTURER_COURSE_MISMATCH',
            'The selected course is not assigned to this lecturer',
          )
        }
        resolvedCompanyId = resolvedCompanyId ?? course.companyId
        const existingRating = tx
          .select({ id: ratings.id })
          .from(ratings)
          .where(
            and(
              eq(ratings.courseId, input.courseId),
              eq(ratings.lecturerId, input.lecturerId),
              resolvedCompanyId
                ? eq(ratings.companyId, resolvedCompanyId)
                : eq(ratings.authorUserId, actor.id),
            ),
          )
          .get()
        if (existingRating) {
          throw new DaoError(
            409,
            'RATING_ALREADY_EXISTS',
            'A rating for this lecturer and course already exists',
          )
        }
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

      const dto = loadRatingDtoInTx(tx, created, isManagementRole(actor.role))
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
  if (isLecturerRole(actor.role)) {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot edit ratings')
  }
  return db.transaction(
    (tx) => {
      const existing = tx.select().from(ratings).where(eq(ratings.id, ratingId)).get()
      if (!existing) throw new DaoError(404, 'RATING_NOT_FOUND', 'Rating not found')
      if (actor.role !== 'admin' && existing.lecturerId === actor.id) {
        throw new DaoError(403, 'FORBIDDEN', 'You cannot edit ratings about yourself')
      }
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
      return loadRatingDtoInTx(tx, updated, isManagementRole(actor.role))
    },
    { behavior: 'immediate' },
  )
}

export function deleteRating(
  actor: SessionActor,
  ratingId: string,
  db: AppDatabase = getDb().db,
): { deleted: true; id: string } {
  if (isLecturerRole(actor.role) || actor.role === 'manager') {
    throw new DaoError(403, 'FORBIDDEN', 'Only admins or the owning company can delete ratings')
  }
  return db.transaction(
    (tx) => {
      const existing = tx.select().from(ratings).where(eq(ratings.id, ratingId)).get()
      if (!existing) throw new DaoError(404, 'RATING_NOT_FOUND', 'Rating not found')
      if (actor.role !== 'admin' && existing.lecturerId === actor.id) {
        throw new DaoError(403, 'FORBIDDEN', 'You cannot delete ratings about yourself')
      }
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
