import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DaoError } from '../../server/dao/audit.dao'
import type { SessionActor } from '../../server/dao/audit.dao'
import { createCompany } from '../../server/dao/companies.dao'
import {
  completeCourse,
  createCourse,
  deleteCoursesBulk,
  enqueueDueAccessReminders,
  publishDraftCoursesBulk,
  rejectLecturerFromCourse,
  updateCourse,
} from '../../server/dao/courses.dao'
import { createFileRecord } from '../../server/dao/files.dao'
import { exportCoursesAsZip, exportEntityData } from '../../server/dao/import-export.dao'
import { listJobs } from '../../server/dao/jobs.dao'
import { updateLecturerProfile } from '../../server/dao/lecturers.dao'
import { syncDatabaseSchema } from '../../server/dao/schema-sync.dao'
import { getSystemSettings, updateSystemSettings } from '../../server/dao/settings.dao'
import { createTemplate } from '../../server/dao/templates.dao'
import { createUser } from '../../server/dao/users.dao'
import { createDbClient } from '../../server/db/client'
import * as s from '../../server/db/schema'
import { clearAccessRemindersStore } from '../../server/utils/audit-file'
import {
  addBerlinDays,
  daysBetweenBerlinDates,
  formatBerlinDate,
  nowUtcIso,
} from '../../shared/utils/dates'

const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

async function setupWorld() {
  const dir = mkdtempSync(join(tmpdir(), 'lum-t3-bulk-'))
  tempDirs.push(dir)
  const dbPath = join(dir, 'luminovia.db')
  const client = createDbClient(dbPath)
  await syncDatabaseSchema(client.db)
  clearAccessRemindersStore(client.db)

  const pwHash = await Bun.password.hash('TestPw!2027', { algorithm: 'argon2id' })
  const admin: SessionActor = {
    id: 'usr-admin',
    email: 'admin@test.de',
    name: 'Admin',
    role: 'admin',
    companyId: null,
    isLecturer: false,
    canBookCourses: false,
  }
  const now = nowUtcIso()
  client.db
    .insert(s.users)
    .values({
      id: admin.id,
      email: admin.email,
      name: admin.name,
      role: 'admin',
      companyId: null,
      isLecturer: false,
      canBookCourses: false,
      passwordHash: pwHash,
      isActive: true,
      sessionVersion: 1,
      createdAt: now,
      updatedAt: now,
    })
    .run()

  const comp = createCompany(
    admin,
    {
      code: 'ACME',
      name: 'Acme GmbH',
      labelTone: 'blue',
      contactPerson: 'Max Mustermann',
      contactEmail: 'firma@test.de',
      phone: '040-1234',
      description: '',
      defaultHasCredentials: false,
    },
    client.db,
  )
  const compUser = createUser(
    admin,
    {
      email: 'comp@test.de',
      name: 'Acme User',
      role: 'company',
      companyId: comp.id,
      bio: '',
      isLecturer: false,
      canBookCourses: false,
    },
    pwHash,
    client.db,
  )
  const lecUser = createUser(
    admin,
    {
      email: 'lec@test.de',
      name: 'Dozent Eins',
      role: 'lecturer',
      companyId: null,
      bio: '',
      isLecturer: true,
      canBookCourses: true,
      payoutMode: 'fixed',
      payoutValue: 100000,
    },
    pwHash,
    client.db,
  )
  const compActor: SessionActor = {
    id: compUser.id,
    email: compUser.email,
    name: compUser.name,
    role: 'company',
    companyId: comp.id,
  }
  const lecActor: SessionActor = {
    id: lecUser.id,
    email: lecUser.email,
    name: lecUser.name,
    role: 'lecturer',
    companyId: null,
    isLecturer: true,
    canBookCourses: true,
  }

  return { dir, client, admin, comp, compActor, lecActor }
}

function makeCourseInput(
  companyId: string,
  overrides: Partial<Parameters<typeof createCourse>[1]> = {},
): Parameters<typeof createCourse>[1] {
  const start = addBerlinDays(formatBerlinDate(), 2)
  return {
    companyId,
    lecturerId: null,
    title: 'Musterkurs',
    description: 'Kursbeschreibung',
    className: '',
    labels: [],
    status: 'draft',
    requiresExam: false,
    requiresCertification: false,
    accessType: 'company_credentials',
    credentialsProvided: false,
    meetingLink: null,
    companyPriceCents: 250000,
    lecturerPayoutMode: 'auto',
    lecturerPayoutValue: null,
    internalNotes: '',
    saveAsTemplate: false,
    sessions: [
      {
        startDate: start,
        endDate: start,
        startTime: '09:00',
        endTime: '17:00',
        label: 'Tag 1',
      },
    ],
    ...overrides,
  }
}

describe('T-3 RAM/JSON access reminders, bulk course actions & audit fixes', () => {
  test('enqueueDueAccessReminders sends at <= 3d when missing creds/link, dedups, re-reminds on reschedule, and unlinks JSON when empty', async () => {
    const w = await setupWorld()
    try {
      const storePath = join(w.dir, 'logs', 'access-reminders.json')
      expect(existsSync(storePath)).toBe(false)

      const d1 = addBerlinDays(formatBerlinDate(), 1)
      const d2 = addBerlinDays(formatBerlinDate(), 2)
      const d3 = addBerlinDays(formatBerlinDate(), 3)
      const d5 = addBerlinDays(formatBerlinDate(), 5)

      const missingCreds = createCourse(
        w.admin,
        makeCourseInput(w.comp.id, {
          title: 'Fehlende Zugangsdaten',
          lecturerId: w.lecActor.id,
          status: 'assigned',
          accessType: 'company_credentials',
          credentialsProvided: false,
          sessions: [
            { startDate: d2, endDate: d2, startTime: '09:00', endTime: '17:00', label: '' },
          ],
        }),
        w.client.db,
      )
      createCourse(
        w.admin,
        makeCourseInput(w.comp.id, {
          title: 'Fehlender Link',
          lecturerId: null,
          status: 'published',
          accessType: 'meeting_link',
          meetingLink: null,
          sessions: [
            { startDate: d2, endDate: d2, startTime: '09:00', endTime: '17:00', label: '' },
          ],
        }),
        w.client.db,
      )
      createCourse(
        w.admin,
        makeCourseInput(w.comp.id, {
          title: 'Bereits bereit',
          lecturerId: w.lecActor.id,
          status: 'assigned',
          accessType: 'company_credentials',
          credentialsProvided: true,
          sessions: [
            { startDate: d1, endDate: d1, startTime: '09:00', endTime: '17:00', label: '' },
          ],
        }),
        w.client.db,
      )
      createCourse(
        w.admin,
        makeCourseInput(w.comp.id, {
          title: 'Zu weit in der Zukunft',
          lecturerId: w.lecActor.id,
          status: 'assigned',
          accessType: 'company_credentials',
          credentialsProvided: false,
          sessions: [
            { startDate: d5, endDate: d5, startTime: '09:00', endTime: '17:00', label: '' },
          ],
        }),
        w.client.db,
      )

      const first = enqueueDueAccessReminders(nowUtcIso(), w.client.db)
      expect(first.enqueued).toBe(1)
      expect(existsSync(storePath)).toBe(true)
      const persisted = JSON.parse(readFileSync(storePath, 'utf8')) as Array<{
        courseId: string
        firstStartDate: string
      }>
      expect(persisted.find((r) => r.courseId === missingCreds.id)?.firstStartDate).toBe(d2)

      const reminderJobs = listJobs(100, w.client.db).filter((j) =>
        String((j.payload as { subject?: string }).subject ?? '').includes('Zugangsdaten fehlen'),
      )
      const recipients = reminderJobs.map((j) => String((j.payload as { to?: string }).to ?? ''))
      expect(recipients).toContain('firma@test.de')
      expect(recipients).toContain('admin@test.de')

      // Second run deduplicates via RAM/JSON
      expect(enqueueDueAccessReminders(nowUtcIso(), w.client.db).enqueued).toBe(0)

      // Rescheduling firstStartDate triggers a fresh reminder
      updateCourse(
        w.admin,
        missingCreds.id,
        {
          sessions: [
            { startDate: d3, endDate: d3, startTime: '09:00', endTime: '17:00', label: '' },
          ],
        },
        w.client.db,
      )
      const rescheduled = enqueueDueAccessReminders(nowUtcIso(), w.client.db)
      expect(rescheduled.enqueued).toBe(1)

      // Providing credentials prunes the entry and unlinks the JSON file
      updateCourse(w.admin, missingCreds.id, { credentialsProvided: true }, w.client.db)
      expect(enqueueDueAccessReminders(nowUtcIso(), w.client.db).enqueued).toBe(0)
      expect(existsSync(storePath)).toBe(false)
    } finally {
      w.client.close()
    }
  })

  test('bulk publish, bulk delete RBAC/7d rollback, template-material preservation, and ids export filter', async () => {
    const w = await setupWorld()
    try {
      const d10 = addBerlinDays(formatBerlinDate(), 10)
      const d2 = addBerlinDays(formatBerlinDate(), 2)

      const tpl = createTemplate(
        w.compActor,
        {
          companyId: w.comp.id,
          title: 'Shared Template',
          description: 'Shared',
          className: '',
          labels: [],
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: true,
          meetingLink: null,
          companyPriceCents: 200000,
          lecturerPayoutOverrideMode: 'auto',
          lecturerPayoutOverrideValue: null,
          defaultSessions: [],
          internalNotes: '',
        },
        w.client.db,
      )
      const sharedFile = createFileRecord(
        w.compActor,
        {
          templateId: tpl.id,
          category: 'material',
          label: 'Shared PDF',
          originalName: 'shared.pdf',
          storedName: `companies/${w.comp.id}/material/shared.pdf`,
          mimeType: 'application/pdf',
          sizeBytes: 100,
        },
        w.client.db,
      )

      const c1 = createCourse(
        w.compActor,
        makeCourseInput(w.comp.id, {
          title: 'Draft One',
          templateId: tpl.id,
          sessions: [
            { startDate: d10, endDate: d10, startTime: '09:00', endTime: '17:00', label: '' },
          ],
        }),
        w.client.db,
      )
      const c2 = createCourse(
        w.compActor,
        makeCourseInput(w.comp.id, {
          title: 'Draft Two',
          sessions: [
            { startDate: d10, endDate: d10, startTime: '09:00', endTime: '17:00', label: '' },
          ],
        }),
        w.client.db,
      )
      const cSoon = createCourse(
        w.admin,
        makeCourseInput(w.comp.id, {
          title: 'Too Soon Published',
          status: 'published',
          sessions: [
            { startDate: d2, endDate: d2, startTime: '09:00', endTime: '17:00', label: '' },
          ],
        }),
        w.client.db,
      )

      // Export filtered by ids (JSON & ZIP)
      const exported = exportEntityData(w.admin, 'courses', w.client.db, [c1.id]) as {
        items: Array<{ id: string }>
      }
      expect(exported.items.map((i) => i.id)).toEqual([c1.id])
      const zipBytes = exportCoursesAsZip(w.admin, w.client.db, [c1.id])
      expect(zipBytes.length).toBeGreaterThan(20)

      // Bulk publish drafts
      const pubRes = publishDraftCoursesBulk(w.compActor, [c1.id, c2.id], w.client.db)
      expect(pubRes.published).toBe(2)
      expect(pubRes.courses.every((c) => c.status === 'published')).toBe(true)

      // Company bulk delete rejects transactionally if any course violates 7-day rule
      expect(() => deleteCoursesBulk(w.compActor, [c1.id, cSoon.id], w.client.db)).toThrow(DaoError)

      // Verify rollback: c1 still exists
      const stillExported = exportEntityData(w.admin, 'courses', w.client.db, [c1.id]) as {
        items: Array<{ id: string }>
      }
      expect(stillExported.items.length).toBe(1)

      // Re-attaching a template material to c1 and deleting c1 via bulk preserves it for the template
      const c1OnlyMat = createFileRecord(
        w.compActor,
        {
          courseId: c1.id,
          templateId: tpl.id,
          category: 'material',
          label: 'Exclusive Course Copy',
          originalName: 'exclusive.pdf',
          storedName: `companies/${w.comp.id}/material/exclusive.pdf`,
          mimeType: 'application/pdf',
          sizeBytes: 50,
        },
        w.client.db,
      )

      const delRes = deleteCoursesBulk(w.admin, [c1.id, c2.id, cSoon.id], w.client.db)
      expect(delRes.count).toBe(3)
      expect(delRes.storedFileNames).not.toContain(sharedFile.storedName)
      expect(
        w.client.db.query.files.findFirst({ where: (f, { eq }) => eq(f.id, c1OnlyMat.id) }).sync(),
      ).toBeDefined()
    } finally {
      w.client.close()
    }
  })

  test('UTC date math, partial settings/profile non-clobbering, and rejectLecturerFromCourse status guard', async () => {
    // DST transition weekend in Europe/Berlin (2027-03-28)
    expect(daysBetweenBerlinDates('2027-03-27', '2027-03-29')).toBe(2)
    expect(addBerlinDays('2027-03-27', 2)).toBe('2027-03-29')
    expect(daysBetweenBerlinDates('2027-10-30', '2027-11-01')).toBe(2)

    const w = await setupWorld()
    try {
      // Partial settings update preserves existing fields
      updateSystemSettings(
        w.admin,
        { smtpHost: 'smtp.example.org', defaultLocale: 'de' },
        w.client.db,
      )
      updateSystemSettings(w.admin, { defaultLocale: 'en' }, w.client.db)
      const afterPartial = getSystemSettings(w.admin, w.client.db)
      expect(afterPartial.smtpHost).toBe('smtp.example.org')
      expect(afterPartial.defaultLocale).toBe('en')

      // Partial lecturer profile update preserves headline/city
      updateLecturerProfile(
        w.lecActor,
        { headline: 'Senior Architect', city: 'Hamburg' },
        undefined,
        w.client.db,
      )
      const afterProfile = updateLecturerProfile(
        w.lecActor,
        { phone: '0170-111' },
        undefined,
        w.client.db,
      )
      expect(afterProfile.headline).toBe('Senior Architect')
      expect(afterProfile.city).toBe('Hamburg')
      expect(afterProfile.phone).toBe('0170-111')

      // Rejecting a lecturer from a completed course fails with 409 INVALID_STATUS
      const d10 = addBerlinDays(formatBerlinDate(), 10)
      const assigned = createCourse(
        w.admin,
        makeCourseInput(w.comp.id, {
          title: 'Completed Course',
          lecturerId: w.lecActor.id,
          status: 'assigned',
          sessions: [
            { startDate: d10, endDate: d10, startTime: '09:00', endTime: '17:00', label: '' },
          ],
        }),
        w.client.db,
      )
      completeCourse(w.admin, assigned.id, w.client.db)

      let caught: unknown
      try {
        rejectLecturerFromCourse(
          w.admin,
          assigned.id,
          { reason: 'Too late', blockLecturer: false },
          w.client.db,
        )
      } catch (err) {
        caught = err
      }
      expect(caught).toBeInstanceOf(DaoError)
      expect((caught as DaoError).statusCode).toBe(409)
      expect((caught as DaoError).code).toBe('INVALID_STATUS')
    } finally {
      w.client.close()
    }
  })
})
