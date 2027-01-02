import { randomUUID, timingSafeEqual } from 'node:crypto'
import { and, asc, desc, eq, gte, inArray, lte, or } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { calendarEvents, companies, courses, courseSessions, users } from '../db/schema'
import type { CalendarEventRow, CourseSessionRow } from '../db/schema'
import type {
  CreateCalendarEventInput,
  UpdateCalendarEventInput,
} from '../../shared/schemas/courses'
import { isLecturerRole, isManagementRole, resolveAutoTone } from '../../shared/schemas/common'
import type { CalendarEventKind, CourseStatus, LuminoviaTone } from '../../shared/schemas/common'
import { nowUtcIso } from '../../shared/utils/dates'
import { DaoError, insertAuditLogInTx } from './audit.dao'
import type { SessionActor } from './audit.dao'
import { getBlockedCompanyIdsForLecturer } from './company-blocks.dao'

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
  kind: CalendarEventKind
  isBlackout: boolean
  createdAt: string
  updatedAt: string
}

export interface CalendarEventFilters {
  from?: string
  to?: string
  kind?: CalendarEventKind
}

function resolveKind(input: { kind?: CalendarEventKind; isBlackout?: boolean }): CalendarEventKind {
  if (input.kind) return input.kind
  if (input.isBlackout === true) return 'blackout'
  return 'personal'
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
    kind: row.kind,
    isBlackout: row.kind === 'blackout',
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

export function findUserByIcsToken(
  token: string,
  db: AppDatabase = getDb().db,
): SessionActor | null {
  const cleaned = token.trim().toLowerCase()
  if (!/^[0-9a-f]{48}$/.test(cleaned)) return null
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
      icsToken: users.icsToken,
    })
    .from(users)
    .where(eq(users.icsToken, cleaned))
    .get()

  if (!row || !row.isActive || !row.icsToken) return null
  if (row.role === 'company' && !row.companyId) return null
  const a = Buffer.from(cleaned, 'utf8')
  const b = Buffer.from(row.icsToken.toLowerCase(), 'utf8')
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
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
  const isLec = isLecturerRole(user.role)
  const actsAsLec = isLec || Boolean(user.isLecturer)
  const substituteCourseIds = actsAsLec
    ? db
        .select({ courseId: courseSessions.courseId })
        .from(courseSessions)
        .where(eq(courseSessions.lecturerId, user.id))
        .all()
        .map((r) => r.courseId)
    : []

  const whereClause = isManagementRole(user.role)
    ? inArray(courses.status, ['published', 'assigned', 'completed'])
    : isLec
      ? and(
          inArray(courses.status, ['assigned', 'completed']),
          substituteCourseIds.length > 0
            ? or(eq(courses.lecturerId, user.id), inArray(courses.id, substituteCourseIds))
            : eq(courses.lecturerId, user.id),
        )
      : user.role === 'company' && user.companyId
        ? and(
            eq(courses.companyId, user.companyId),
            inArray(courses.status, ['published', 'assigned', 'completed']),
          )
        : null
  if (!whereClause) return []

  const courseRows = db.query.courses
    .findMany({
      where: whereClause,
      orderBy: [desc(courses.firstStartDate)],
      with: {
        company: { columns: { name: true } },
        sessions: { orderBy: [asc(courseSessions.sortOrder), asc(courseSessions.startDate)] },
      },
    })
    .sync()

  const blockedCompanyIds = isLec
    ? new Set(getBlockedCompanyIdsForLecturer(db, user.id))
    : new Set<string>()
  return courseRows
    .filter((c) => !c.archivedAt)
    .map((c) => ({
      id: c.id,
      courseCode: c.courseCode,
      title: c.title,
      description: c.description,
      status: c.status,
      companyName: c.company?.name ?? 'Luminovia',
      accessType: c.accessType,
      meetingLink: blockedCompanyIds.has(c.companyId) ? null : c.meetingLink,
      sessions: isLec
        ? c.sessions.filter((s) => (s.lecturerId ?? c.lecturerId) === user.id)
        : c.sessions,
    }))
    .filter((c) => c.sessions.length > 0)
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
  if (filters?.kind) {
    conditions.push(eq(calendarEvents.kind, filters.kind))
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
  if (input.endDate === input.startDate && input.endTime <= input.startTime) {
    throw new DaoError(400, 'INVALID_DATE_RANGE', 'End time must be after start time')
  }

  return db.transaction(
    (tx) => {
      const nowIso = nowUtcIso()
      const id = randomUUID()
      const kind = resolveKind(input)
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
          tone: input.tone ?? (kind === 'blackout' ? 'pink' : resolveAutoTone(input.title.trim())),
          kind,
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
        action: kind === 'blackout' ? 'calendar_blackout.created' : 'calendar_event.created',
        entityType: 'calendar_event',
        entityId: id,
        summary:
          kind === 'blackout'
            ? `Created blackout window "${inserted.title}"`
            : `Created personal calendar event "${inserted.title}"`,
        details: { startDate: inserted.startDate, endDate: inserted.endDate, kind },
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
      const nextStartTime = input.startTime ?? existing.startTime
      const nextEndTime = input.endTime ?? existing.endTime
      if (nextEndDate < nextStartDate) {
        throw new DaoError(400, 'INVALID_DATE_RANGE', 'End date must be on or after start date')
      }
      if (nextEndDate === nextStartDate && nextEndTime <= nextStartTime) {
        throw new DaoError(400, 'INVALID_DATE_RANGE', 'End time must be after start time')
      }
      const nextKind: CalendarEventKind =
        input.kind ??
        (input.isBlackout !== undefined
          ? input.isBlackout
            ? 'blackout'
            : 'personal'
          : existing.kind)

      const nowIso = nowUtcIso()
      const updated = tx
        .update(calendarEvents)
        .set({
          title: input.title !== undefined ? input.title.trim() : existing.title,
          description:
            input.description !== undefined ? input.description.trim() : existing.description,
          startDate: nextStartDate,
          endDate: nextEndDate,
          startTime: nextStartTime,
          endTime: nextEndTime,
          kind: nextKind,
          tone:
            input.tone ??
            (nextKind === 'blackout'
              ? 'pink'
              : input.title !== undefined
                ? resolveAutoTone(input.title.trim())
                : existing.tone),
          updatedAt: nowIso,
        })
        .where(and(eq(calendarEvents.id, id), eq(calendarEvents.userId, actor.id)))
        .returning()
        .get()

      if (!updated) {
        throw new DaoError(500, 'EVENT_UPDATE_FAILED', 'Failed to update calendar event')
      }

      insertAuditLogInTx(tx, {
        actor,
        action: nextKind === 'blackout' ? 'calendar_blackout.updated' : 'calendar_event.updated',
        entityType: 'calendar_event',
        entityId: id,
        summary: `Updated calendar event "${updated.title}"`,
        details: { startDate: updated.startDate, endDate: updated.endDate, kind: nextKind },
        nowIso,
      })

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
        details: { ownerUserId: existing.userId, kind: existing.kind },
      })

      return { deleted: true as const, id }
    },
    { behavior: 'immediate' },
  )
}
