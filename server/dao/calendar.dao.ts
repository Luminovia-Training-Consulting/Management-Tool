import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, gte, inArray, lte, or } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { calendarEvents, companies, courses, courseSessions, users } from '../db/schema'
import type { CalendarEventRow, CourseSessionRow } from '../db/schema'
import type {
  CreateCalendarEventInput,
  UpdateCalendarEventInput,
} from '../../shared/schemas/calendar'
import { isManagementRole } from '../../shared/schemas/common'
import type { CourseStatus, LuminoviaTone } from '../../shared/schemas/common'
import { nowUtcIso } from '../../shared/utils/dates'
import { DaoError, insertAuditLogInTx } from './audit.dao'
import type { SessionActor } from './audit.dao'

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

export interface CalendarEventDto {
  id: string
  userId: string
  title: string
  description: string
  startDate: string
  endDate: string
  startTime: string
  endTime: string
  tone: LuminoviaTone
  createdAt: string
  updatedAt: string
}

export interface CalendarEventFilters {
  from?: string
  to?: string
}

function mapCalendarEventDto(row: CalendarEventRow): CalendarEventDto {
  return {
    id: row.id,
    userId: row.userId,
    title: row.title,
    description: row.description,
    startDate: row.startDate,
    endDate: row.endDate,
    startTime: row.startTime,
    endTime: row.endTime,
    tone: row.tone,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

export function generateIcsToken(): string {
  return randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '').slice(0, 8)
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
      isLecturer: users.isLecturer,
      canBookCourses: users.canBookCourses,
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
    isLecturer: row.isLecturer,
    canBookCourses: row.canBookCourses,
  }
}

export function listCoursesForIcs(
  user: SessionActor,
  db: AppDatabase = getDb().db,
): IcsCourseDto[] {
  let courseRows: (typeof courses.$inferSelect)[] = []

  if (isManagementRole(user.role)) {
    courseRows = db
      .select()
      .from(courses)
      .where(inArray(courses.status, ['published', 'assigned', 'completed']))
      .orderBy(desc(courses.firstStartDate))
      .all()
  } else if (user.role === 'lecturer' || user.isLecturer) {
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

export function listCalendarEvents(
  actor: SessionActor,
  filters?: CalendarEventFilters,
  db: AppDatabase = getDb().db,
): CalendarEventDto[] {
  const conditions = [eq(calendarEvents.userId, actor.id)]
  if (filters?.from && filters?.to) {
    conditions.push(lte(calendarEvents.startDate, filters.to))
    conditions.push(gte(calendarEvents.endDate, filters.from))
  } else if (filters?.from) {
    conditions.push(gte(calendarEvents.endDate, filters.from))
  } else if (filters?.to) {
    conditions.push(lte(calendarEvents.startDate, filters.to))
  }

  const rows = db
    .select()
    .from(calendarEvents)
    .where(and(...conditions))
    .orderBy(asc(calendarEvents.startDate), asc(calendarEvents.startTime))
    .all()

  return rows.map(mapCalendarEventDto)
}

export function createCalendarEvent(
  actor: SessionActor,
  input: CreateCalendarEventInput,
  db: AppDatabase = getDb().db,
): CalendarEventDto {
  if (input.endDate < input.startDate) {
    throw new DaoError(400, 'INVALID_DATE_RANGE', 'End date must be on or after start date')
  }

  return db.transaction(
    (tx) => {
      const nowIso = nowUtcIso()
      const id = randomUUID()
      const inserted = tx
        .insert(calendarEvents)
        .values({
          id,
          userId: actor.id,
          title: input.title.trim(),
          description: input.description.trim(),
          startDate: input.startDate,
          endDate: input.endDate,
          startTime: input.startTime,
          endTime: input.endTime,
          tone: input.tone,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .returning()
        .get()

      if (!inserted) {
        throw new DaoError(500, 'EVENT_CREATE_FAILED', 'Failed to create calendar event')
      }

      insertAuditLogInTx(tx, {
        actor,
        action: 'calendar_event.created',
        entityType: 'calendar_event',
        entityId: id,
        summary: `Created personal calendar event "${inserted.title}"`,
        details: { startDate: inserted.startDate, endDate: inserted.endDate },
        nowIso,
      })

      return mapCalendarEventDto(inserted)
    },
    { behavior: 'immediate' },
  )
}

export function updateCalendarEvent(
  actor: SessionActor,
  id: string,
  input: UpdateCalendarEventInput,
  db: AppDatabase = getDb().db,
): CalendarEventDto {
  return db.transaction(
    (tx) => {
      const existing = tx.select().from(calendarEvents).where(eq(calendarEvents.id, id)).get()
      if (!existing) {
        throw new DaoError(404, 'EVENT_NOT_FOUND', 'Calendar event not found')
      }
      if (existing.userId !== actor.id) {
        throw new DaoError(403, 'FORBIDDEN', 'You can only edit your own calendar events')
      }

      const nextStartDate = input.startDate ?? existing.startDate
      const nextEndDate = input.endDate ?? existing.endDate
      if (nextEndDate < nextStartDate) {
        throw new DaoError(400, 'INVALID_DATE_RANGE', 'End date must be on or after start date')
      }

      const nowIso = nowUtcIso()
      const updated = tx
        .update(calendarEvents)
        .set({
          title: input.title !== undefined ? input.title.trim() : existing.title,
          description:
            input.description !== undefined ? input.description.trim() : existing.description,
          startDate: nextStartDate,
          endDate: nextEndDate,
          startTime: input.startTime ?? existing.startTime,
          endTime: input.endTime ?? existing.endTime,
          tone: input.tone ?? existing.tone,
          updatedAt: nowIso,
        })
        .where(and(eq(calendarEvents.id, id), eq(calendarEvents.userId, actor.id)))
        .returning()
        .get()

      if (!updated) {
        throw new DaoError(500, 'EVENT_UPDATE_FAILED', 'Failed to update calendar event')
      }

      return mapCalendarEventDto(updated)
    },
    { behavior: 'immediate' },
  )
}

export function deleteCalendarEvent(
  actor: SessionActor,
  id: string,
  db: AppDatabase = getDb().db,
): { deleted: true; id: string } {
  return db.transaction(
    (tx) => {
      const existing = tx.select().from(calendarEvents).where(eq(calendarEvents.id, id)).get()
      if (!existing) {
        throw new DaoError(404, 'EVENT_NOT_FOUND', 'Calendar event not found')
      }
      if (existing.userId !== actor.id && actor.role !== 'admin') {
        throw new DaoError(403, 'FORBIDDEN', 'You can only delete your own calendar events')
      }

      tx.delete(calendarEvents)
        .where(
          actor.role === 'admin'
            ? eq(calendarEvents.id, id)
            : and(eq(calendarEvents.id, id), eq(calendarEvents.userId, actor.id)),
        )
        .run()

      insertAuditLogInTx(tx, {
        actor,
        action: 'calendar_event.deleted',
        entityType: 'calendar_event',
        entityId: id,
        summary: `Deleted personal calendar event "${existing.title}"`,
        details: { ownerUserId: existing.userId },
      })

      return { deleted: true as const, id }
    },
    { behavior: 'immediate' },
  )
}

export function listCalendarEventsForUserInRange(
  userId: string,
  from: string,
  to: string,
  db: AppDatabase = getDb().db,
): CalendarEventRow[] {
  return db
    .select()
    .from(calendarEvents)
    .where(
      and(
        eq(calendarEvents.userId, userId),
        or(and(lte(calendarEvents.startDate, to), gte(calendarEvents.endDate, from))),
      ),
    )
    .orderBy(asc(calendarEvents.startDate), asc(calendarEvents.startTime))
    .all()
}
