import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ical from 'ical-generator'
import { formatApiError } from '../../app/utils/error'
import { DaoError } from '../../server/dao/audit.dao'
import type { SessionActor } from '../../server/dao/audit.dao'
import { createCompany } from '../../server/dao/companies.dao'
import { createCourse } from '../../server/dao/courses.dao'
import { createInvoice, updateInvoiceByAdmin } from '../../server/dao/finance.dao'
import { syncDatabaseSchema } from '../../server/dao/schema-sync.dao'
import { createUser } from '../../server/dao/users.dao'
import { createDbClient } from '../../server/db/client'
import type { DbClient } from '../../server/db/client'
import { users } from '../../server/db/schema'
import { addBerlinDays, BERLIN_TIMEZONE, countInclusiveDays } from '../../shared/utils/dates'

let client: DbClient
let tempDir: string

const adminActor: SessionActor = {
  id: 'usr-admin-maint',
  email: 'admin@maint.local',
  name: 'Admin Maint',
  role: 'admin',
  companyId: null,
  isLecturer: false,
  canBookCourses: true,
}

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'lum-maint-test-'))
  client = createDbClient(join(tempDir, 'test.db'))
  await syncDatabaseSchema(client.db)
  const now = new Date().toISOString()
  client.db
    .insert(users)
    .values({
      id: adminActor.id,
      email: adminActor.email,
      name: adminActor.name,
      role: 'admin',
      passwordHash: 'hash',
      isActive: true,
      sessionVersion: 1,
      icsToken: 'ics-admin-maint',
      createdAt: now,
      updatedAt: now,
    })
    .run()
})

afterEach(() => {
  client.close()
  rmSync(tempDir, { recursive: true, force: true })
})

describe('v2027.3.1 maintenance & audit regression tests', () => {
  test('UI formatApiError translates newly mapped DAO error codes in de and en', () => {
    const codes = [
      'BOOKING_NOT_APPROVED',
      'BOOKING_NOT_ENABLED',
      'LOCK_WINDOW_ACTIVE',
      'COMPANY_CODE_EXISTS',
      'INVALID_PAYOUT_PERCENT',
      'INVALID_PAYOUT',
      'INVALID_SESSION_RANGE',
      'TERMS_REQUIRED',
      'APPLICATION_CLOSED',
      'APPLICATION_NOT_FOUND',
      'EMPTY_SELECTION',
      'LABEL_EXISTS',
      'LABEL_NOT_FOUND',
      'COURSE_ARCHIVED',
      'COURSE_UNAVAILABLE',
      'WIKI_SLUG_CONFLICT',
      'LECTURER_NOT_FOUND',
    ]

    for (const code of codes) {
      const err = { data: { code } }
      const deMsg = formatApiError(err, 'de')
      const enMsg = formatApiError(err, 'en')

      expect(deMsg).toBeTruthy()
      expect(enMsg).toBeTruthy()
      expect(deMsg).not.toBe(
        'Die Anfrage konnte nicht verarbeitet werden. Bitte versuche es erneut.',
      )
      expect(enMsg).not.toBe('The request could not be completed. Please try again.')
      expect(deMsg).not.toBe(enMsg)
    }
  })

  test('createInvoice rejects lecturerId mismatch when management creates invoice on behalf of unrelated lecturer', () => {
    const comp = createCompany(
      adminActor,
      {
        code: 'INV',
        name: 'Invoice Corp',
        contactPerson: 'Alice',
        contactEmail: 'alice@inv.test',
        phone: '',
        description: '',
        defaultHasCredentials: false,
        defaultLecturerPayoutMode: 'auto',
      },
      client.db,
    )

    const lecA = createUser(
      adminActor,
      {
        email: 'leca@inv.test',
        name: 'Lecturer A',
        role: 'lecturer',
        hourlyRateCents: 8500,
      },
      'hash',
      client.db,
    )
    const lecB = createUser(
      adminActor,
      {
        email: 'lecb@inv.test',
        name: 'Lecturer B',
        role: 'lecturer',
        hourlyRateCents: 9000,
      },
      'hash',
      client.db,
    )

    // Course assigned to Lecturer A
    const course = createCourse(
      adminActor,
      {
        companyId: comp.id,
        title: 'Vue 3 Deep Dive',
        courseCode: 'VUE-101',
        sessions: [
          {
            startDate: '2027-05-10',
            endDate: '2027-05-12',
            startTime: '09:00',
            endTime: '17:00',
          },
        ],
        status: 'assigned',
        lecturerId: lecA.id,
        companyPriceCents: 200_000,
        lecturerFeeCents: 100_000,
      },
      client.db,
    )

    // Management tries to create an invoice for Course with Lecturer B (who is not assigned)
    expect(() =>
      createInvoice(
        adminActor,
        {
          courseId: course.id,
          invoiceNumber: 'INV-2027-001',
          amountCents: 100_000,
          currency: 'EUR',
          dueDate: '2027-06-01',
        },
        lecB.id,
        client.db,
      ),
    ).toThrow(DaoError)

    try {
      createInvoice(
        adminActor,
        {
          courseId: course.id,
          invoiceNumber: 'INV-2027-001',
          amountCents: 100_000,
          currency: 'EUR',
          dueDate: '2027-06-01',
        },
        lecB.id,
        client.db,
      )
    } catch (e: any) {
      expect(e.code).toBe('LECTURER_COURSE_MISMATCH')
    }

    // Creating invoice for Lecturer A succeeds
    const invA = createInvoice(
      adminActor,
      {
        courseId: course.id,
        invoiceNumber: 'INV-2027-001',
        amountCents: 100_000,
        currency: 'EUR',
        dueDate: '2027-06-01',
      },
      lecA.id,
      client.db,
    )
    expect(invA.id).toBeDefined()
    expect(invA.lecturerId).toBe(lecA.id)
    expect(invA.courseId).toBe(course.id)
  })

  test('updateInvoiceByAdmin rejects changing courseId to a course where the lecturer is not assigned', () => {
    const comp = createCompany(
      adminActor,
      {
        code: 'UPD',
        name: 'Update Corp',
        contactPerson: 'Bob',
        contactEmail: 'bob@upd.test',
        phone: '',
        description: '',
        defaultHasCredentials: false,
        defaultLecturerPayoutMode: 'auto',
      },
      client.db,
    )

    const lecA = createUser(
      adminActor,
      {
        email: 'leca@upd.test',
        name: 'Lecturer A',
        role: 'lecturer',
        hourlyRateCents: 8500,
      },
      'hash',
      client.db,
    )
    const lecB = createUser(
      adminActor,
      {
        email: 'lecb@upd.test',
        name: 'Lecturer B',
        role: 'lecturer',
        hourlyRateCents: 9000,
      },
      'hash',
      client.db,
    )

    const courseA = createCourse(
      adminActor,
      {
        companyId: comp.id,
        title: 'Course A',
        courseCode: 'CRS-A',
        sessions: [
          {
            startDate: '2027-06-01',
            endDate: '2027-06-01',
            startTime: '09:00',
            endTime: '17:00',
          },
        ],
        status: 'assigned',
        lecturerId: lecA.id,
        companyPriceCents: 150_000,
        lecturerFeeCents: 75_000,
      },
      client.db,
    )

    const courseB = createCourse(
      adminActor,
      {
        companyId: comp.id,
        title: 'Course B',
        courseCode: 'CRS-B',
        sessions: [
          {
            startDate: '2027-06-02',
            endDate: '2027-06-02',
            startTime: '09:00',
            endTime: '17:00',
          },
        ],
        status: 'assigned',
        lecturerId: lecB.id,
        companyPriceCents: 150_000,
        lecturerFeeCents: 75_000,
      },
      client.db,
    )

    // Invoice for lecA on courseA
    const invA = createInvoice(
      adminActor,
      {
        courseId: courseA.id,
        invoiceNumber: 'INV-A-1',
        amountCents: 75_000,
        currency: 'EUR',
      },
      lecA.id,
      client.db,
    )

    // Attempting to reassign invoice to courseB (assigned to lecB) must throw LECTURER_COURSE_MISMATCH
    expect(() =>
      updateInvoiceByAdmin(
        adminActor,
        invA.id,
        {
          courseId: courseB.id,
        },
        client.db,
      ),
    ).toThrow(DaoError)

    try {
      updateInvoiceByAdmin(
        adminActor,
        invA.id,
        {
          courseId: courseB.id,
        },
        client.db,
      )
    } catch (e: any) {
      expect(e.code).toBe('LECTURER_COURSE_MISMATCH')
    }
  })

  test('multi-day session expansion produces daily discrete calendar events with day indices', () => {
    const calendar = ical({ name: 'Luminovia CMS', timezone: BERLIN_TIMEZONE })
    const session = {
      id: 'sess-1',
      startDate: '2027-07-05',
      endDate: '2027-07-07',
      startTime: '09:00',
      endTime: '17:00',
      label: 'Tagung',
    }
    const course = {
      id: 'crs-1',
      title: 'Nuxt 4 Masterclass',
      courseCode: 'NXT-400',
      companyName: 'Luminovia Test',
      status: 'assigned',
    }

    const totalDays = Math.min(countInclusiveDays(session.startDate, session.endDate), 90)
    expect(totalDays).toBe(3)

    for (let i = 0; i < totalDays; i++) {
      const ymd = addBerlinDays(session.startDate, i)
      calendar.createEvent({
        id: `${course.id}-${session.id}-d${i + 1}`,
        start: `${ymd}T${session.startTime}:00`,
        end: `${ymd}T${session.endTime}:00`,
        timezone: BERLIN_TIMEZONE,
        summary: `[${course.courseCode}] ${course.title} — ${session.label} (Tag ${i + 1}/${totalDays})`,
      })
    }

    const icsString = calendar.toString()
    expect(icsString).toContain('SUMMARY:[NXT-400] Nuxt 4 Masterclass — Tagung (Tag 1/3)')
    expect(icsString).toContain('SUMMARY:[NXT-400] Nuxt 4 Masterclass — Tagung (Tag 2/3)')
    expect(icsString).toContain('SUMMARY:[NXT-400] Nuxt 4 Masterclass — Tagung (Tag 3/3)')
    expect(icsString).toContain('20270705T090000')
    expect(icsString).toContain('20270707T170000')
  })
})
