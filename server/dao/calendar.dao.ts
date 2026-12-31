import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, inArray } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, courses, courseSessions, users } from '../db/schema'
import type { CourseSessionRow } from '../db/schema'
import type { CourseStatus } from '../../shared/schemas/common'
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
