import { and, eq, gte, inArray, isNotNull, isNull, lte, or } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, courses, courseSessions, users } from '../db/schema'
import {
  addBerlinDays,
  daysBetweenBerlinDates,
  formatBerlinDate,
  nowUtcIso,
} from '../../shared/utils/dates'
import { readAccessRemindersMap, writeAccessRemindersMap } from '../utils/audit-file'
import {
  enqueueEmailInTx,
  enqueueEmailsInTx,
  getActiveManagementEmailsInTx,
  insertAuditLogInTx,
} from './audit.dao'

export function enqueueDueCourseReminders(
  nowIso = nowUtcIso(),
  db: AppDatabase = getDb().db,
): { enqueued: number; courseIds: string[] } {
  const todayBerlin = formatBerlinDate(new Date(nowIso))
  const windowEndBerlin = addBerlinDays(todayBerlin, 7)

  return db.transaction(
    (tx) => {
      const candidates = tx
        .select()
        .from(courses)
        .where(
          and(
            eq(courses.status, 'assigned'),
            isNull(courses.archivedAt),
            isNotNull(courses.lecturerId),
            gte(courses.firstStartDate, todayBerlin),
            lte(courses.firstStartDate, windowEndBerlin),
            or(
              isNull(courses.reminderSentAt),
              and(eq(courses.firstStartDate, todayBerlin), isNull(courses.startNotificationSentAt)),
            ),
          ),
        )
        .all()
      if (candidates.length === 0) return { enqueued: 0, courseIds: [] }

      const candidateIds = candidates.map((c) => c.id)
      const subRows = tx
        .select({ courseId: courseSessions.courseId, lecturerId: courseSessions.lecturerId })
        .from(courseSessions)
        .where(inArray(courseSessions.courseId, candidateIds))
        .all()
      const subsByCourse = new Map<string, Set<string>>()
      for (const s of subRows) {
        if (!s.lecturerId) continue
        const set = subsByCourse.get(s.courseId) ?? new Set<string>()
        set.add(s.lecturerId)
        subsByCourse.set(s.courseId, set)
      }

      const lecturerIds = [
        ...new Set([
          ...candidates.map((c) => c.lecturerId).filter((id): id is string => Boolean(id)),
          ...subRows.map((s) => s.lecturerId).filter((id): id is string => Boolean(id)),
        ]),
      ]
      const lecturersById = new Map(
        tx
          .select({ id: users.id, email: users.email, name: users.name, isActive: users.isActive })
          .from(users)
          .where(inArray(users.id, lecturerIds))
          .all()
          .map((u) => [u.id, u]),
      )

      const enqueuedCourseIds: string[] = []
      for (const course of candidates) {
        const daysUntil = daysBetweenBerlinDates(todayBerlin, course.firstStartDate)
        if (daysUntil < 0 || daysUntil > 7 || !course.lecturerId) continue
        const targetIds = new Set<string>([
          course.lecturerId,
          ...(subsByCourse.get(course.id) ?? []),
        ])
        const recipients = [...targetIds]
          .map((id) => lecturersById.get(id))
          .filter((u): u is NonNullable<typeof u> => Boolean(u && u.isActive))
        if (recipients.length === 0) continue

        const accessInfo =
          course.accessType === 'meeting_link'
            ? `Meeting-Link: ${course.meetingLink ?? 'Noch nicht hinterlegt'}`
            : course.credentialsProvided
              ? 'Zugangsdaten werden durch das Unternehmen bereitgestellt.'
              : 'Zugangsdaten sind noch offen — bitte rechtzeitig prüfen.'

        if (daysUntil >= 1 && daysUntil <= 7 && !course.reminderSentAt) {
          for (const recipient of recipients) {
            enqueueEmailInTx(tx, {
              to: recipient.email,
              subject: `[Luminovia] Erinnerung: Kurs startet in ${daysUntil} Tag(en) – ${course.title} (${course.courseCode})`,
              text: `Hallo ${recipient.name},\n\ndies ist Ihre Erinnerung für den bevorstehenden Kurs:\n\nKurs: ${course.title} (${course.courseCode})\nZeitraum: ${course.firstStartDate} bis ${course.lastEndDate} (${course.totalDays} Tage)\nZugang: ${accessInfo}\n\nBitte prüfen Sie, ob alle Kursunterlagen und Materialien vorbereitet sind. Fertige Skripte und Unterlagen können Sie direkt auf der Plattform unter /materials oder in der Kursansicht hochladen.\n\nVielen Dank und viel Erfolg!`,
              nowIso,
              category: 'course',
              link: '/materials',
            })
          }
          tx.update(courses)
            .set({ reminderSentAt: nowIso, updatedAt: nowIso })
            .where(eq(courses.id, course.id))
            .run()
          insertAuditLogInTx(tx, {
            actor: { id: null, email: 'scheduler@luminovia.system', role: 'system' },
            action: 'course.reminder_enqueued',
            entityType: 'course',
            entityId: course.id,
            summary: `Queued 7-day reminder for ${course.courseCode} to ${recipients.map((r) => r.email).join(', ')}`,
            details: { daysUntil, recipients: recipients.map((r) => r.email) },
            nowIso,
          })
          enqueuedCourseIds.push(course.id)
        } else if (daysUntil === 0 && !course.startNotificationSentAt) {
          for (const recipient of recipients) {
            enqueueEmailInTx(tx, {
              to: recipient.email,
              subject: `[Luminovia] Kursstart heute: ${course.title} (${course.courseCode})`,
              text: `Hallo ${recipient.name},\n\nIhr Kurs startet heute:\n\nKurs: ${course.title} (${course.courseCode})\nZeitraum: ${course.firstStartDate} bis ${course.lastEndDate} (${course.totalDays} Tage)\nZugang: ${accessInfo}\n\nViel Erfolg bei der Durchführung!`,
              nowIso,
              category: 'course',
              link: '/courses',
            })
          }
          tx.update(courses)
            .set({
              reminderSentAt: course.reminderSentAt ?? nowIso,
              startNotificationSentAt: nowIso,
              updatedAt: nowIso,
            })
            .where(eq(courses.id, course.id))
            .run()
          insertAuditLogInTx(tx, {
            actor: { id: null, email: 'scheduler@luminovia.system', role: 'system' },
            action: 'course.start_notification_enqueued',
            entityType: 'course',
            entityId: course.id,
            summary: `Queued start-day email for ${course.courseCode} to ${recipients.map((r) => r.email).join(', ')}`,
            details: {
              lecturerId: course.lecturerId,
              firstStartDate: course.firstStartDate,
              recipients: recipients.map((r) => r.email),
            },
            nowIso,
          })
          enqueuedCourseIds.push(course.id)
        }
      }
      return { enqueued: enqueuedCourseIds.length, courseIds: enqueuedCourseIds }
    },
    { behavior: 'immediate' },
  )
}

export function enqueueDueAccessReminders(
  nowIso = nowUtcIso(),
  db: AppDatabase = getDb().db,
): { enqueued: number; courseIds: string[] } {
  const todayBerlin = formatBerlinDate(new Date(nowIso))
  const windowEndBerlin = addBerlinDays(todayBerlin, 3)
  const ramMap = readAccessRemindersMap(db)
  let mapDirty = false

  for (const [courseId, record] of ramMap.entries()) {
    if (record.firstStartDate < todayBerlin) {
      ramMap.delete(courseId)
      mapDirty = true
    }
  }

  const windowCourses = db
    .select({
      id: courses.id,
      courseCode: courses.courseCode,
      title: courses.title,
      companyId: courses.companyId,
      lecturerId: courses.lecturerId,
      accessType: courses.accessType,
      credentialsProvided: courses.credentialsProvided,
      meetingLink: courses.meetingLink,
      firstStartDate: courses.firstStartDate,
      lastEndDate: courses.lastEndDate,
    })
    .from(courses)
    .where(
      and(
        eq(courses.status, 'assigned'),
        isNull(courses.archivedAt),
        gte(courses.firstStartDate, todayBerlin),
        lte(courses.firstStartDate, windowEndBerlin),
      ),
    )
    .all()

  const windowIds = new Set(windowCourses.map((c) => c.id))
  const missingByCourseId = new Map<string, (typeof windowCourses)[number]>()
  for (const c of windowCourses) {
    const missing =
      (c.accessType === 'company_credentials' && !c.credentialsProvided) ||
      (c.accessType === 'meeting_link' && !c.meetingLink?.trim())
    if (missing) {
      missingByCourseId.set(c.id, c)
    } else if (ramMap.delete(c.id)) {
      mapDirty = true
    }
  }

  for (const [courseId, record] of ramMap.entries()) {
    if (record.firstStartDate <= windowEndBerlin && !windowIds.has(courseId)) {
      ramMap.delete(courseId)
      mapDirty = true
    }
  }

  const due = [...missingByCourseId.values()].filter((c) => {
    const prev = ramMap.get(c.id)
    return !prev || prev.firstStartDate !== c.firstStartDate || prev.accessType !== c.accessType
  })
  if (due.length === 0) {
    if (mapDirty) writeAccessRemindersMap(db, ramMap)
    return { enqueued: 0, courseIds: [] }
  }

  const enqueuedCourseIds = db.transaction(
    (tx) => {
      const compIds = [...new Set(due.map((c) => c.companyId))]
      const compMap = new Map(
        tx
          .select({ id: companies.id, name: companies.name, contactEmail: companies.contactEmail })
          .from(companies)
          .where(inArray(companies.id, compIds))
          .all()
          .map((c) => [c.id, c]),
      )
      const lecIds = [
        ...new Set(due.map((c) => c.lecturerId).filter((id): id is string => Boolean(id))),
      ]
      const lecMap = new Map(
        lecIds.length > 0
          ? tx
              .select({ id: users.id, name: users.name, email: users.email })
              .from(users)
              .where(inArray(users.id, lecIds))
              .all()
              .map((u) => [u.id, u])
          : [],
      )
      const managementEmails = getActiveManagementEmailsInTx(tx)
      const ids: string[] = []

      for (const c of due) {
        const company = compMap.get(c.companyId)
        const lecturer = c.lecturerId ? lecMap.get(c.lecturerId) : undefined
        const daysUntil = daysBetweenBerlinDates(todayBerlin, c.firstStartDate)
        const missingLabel =
          c.accessType === 'meeting_link'
            ? 'Meeting-Link fehlt noch'
            : 'Unternehmens-Zugangsdaten fehlen noch'
        const recipients = company?.contactEmail
          ? [company.contactEmail, ...managementEmails]
          : managementEmails
        if (recipients.length === 0) continue
        enqueueEmailsInTx(
          tx,
          recipients,
          `[Luminovia] Zugangsdaten fehlen (Start in ${daysUntil} Tag(en)): ${c.title} (${c.courseCode})`,
          `Für den bevorstehenden Kurs "${c.title}" (${c.courseCode}) fehlen noch Zugangsdaten:\n\nStatus: ${missingLabel}\nUnternehmen: ${company?.name ?? c.companyId}\nDozent: ${lecturer?.name ?? 'Zugewiesen'}\nZeitraum: ${c.firstStartDate} bis ${c.lastEndDate}\n\nBitte hinterlegen Sie den Meeting-Link bzw. bestätigen Sie die Übermittlung der Unternehmens-Zugangsdaten direkt in der Kursansicht.`,
          undefined,
          nowIso,
          { category: 'course', link: '/courses' },
        )
        insertAuditLogInTx(tx, {
          actor: { id: null, email: 'scheduler@luminovia.system', role: 'system' },
          action: 'course.access_reminder_enqueued',
          entityType: 'course',
          entityId: c.id,
          summary: `Queued T-${daysUntil} missing-access reminder for ${c.courseCode} (${missingLabel})`,
          details: { daysUntil, accessType: c.accessType, firstStartDate: c.firstStartDate },
          nowIso,
        })
        ids.push(c.id)
      }
      return ids
    },
    { behavior: 'immediate' },
  )

  for (const id of enqueuedCourseIds) {
    const c = missingByCourseId.get(id)!
    ramMap.set(id, {
      courseId: id,
      firstStartDate: c.firstStartDate,
      accessType: c.accessType,
      sentAt: nowIso,
    })
    mapDirty = true
  }
  if (mapDirty) writeAccessRemindersMap(db, ramMap)
  return { enqueued: enqueuedCourseIds.length, courseIds: enqueuedCourseIds }
}
