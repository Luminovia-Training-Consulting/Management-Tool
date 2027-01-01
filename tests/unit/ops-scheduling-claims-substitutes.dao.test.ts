import { describe, expect, test } from 'bun:test'
import { DaoError } from '../../server/dao/audit.dao'
import type { SessionActor } from '../../server/dao/audit.dao'
import { createCalendarEvent, listCoursesForIcs } from '../../server/dao/calendar.dao'
import { createCompany } from '../../server/dao/companies.dao'
import {
  applyForCourse,
  assignSessionSubstitute,
  claimCourse,
  resolveCourseApplicant,
} from '../../server/dao/course-workflow.dao'
import { createCourse, getCourseById, listCourses } from '../../server/dao/courses.dao'
import { createFileRecord, getFileRecordById } from '../../server/dao/files.dao'
import { createInvoice } from '../../server/dao/finance.dao'
import { listJobs } from '../../server/dao/jobs.dao'
import { updateLecturerProfile } from '../../server/dao/lecturers.dao'
import { syncDatabaseSchema } from '../../server/dao/schema-sync.dao'
import { createUser } from '../../server/dao/users.dao'
import { createDbClient } from '../../server/db/client'
import { createCourseSchema } from '../../shared/schemas/courses'
import {
  generateWorkdaySessions,
  getGermanPublicHolidaysForYear,
  isGermanPublicHoliday,
} from '../../shared/utils/dates'

const DUMMY_HASH = '$argon2id$v=19$m=65536,t=2,p=1$dummy$dummyhashvalue'

function mkCourse(
  actor: SessionActor,
  input: Record<string, unknown>,
  db: Parameters<typeof createCourse>[2],
) {
  return createCourse(
    actor,
    createCourseSchema.parse({ description: 'Test course description', ...input }),
    db,
  )
}

async function setupWorld() {
  const client = createDbClient(':memory:')
  await syncDatabaseSchema(client.db)

  const bootstrapAdmin: SessionActor = {
    id: 'bootstrap-admin',
    email: 'bootstrap@luminovia.test',
    name: 'Bootstrap Admin',
    role: 'admin',
    companyId: null,
  }
  const adminUser = createUser(
    bootstrapAdmin,
    {
      email: 'admin@luminovia.test',
      name: 'Alice Admin',
      role: 'admin',
      password: 'Password123!',
    },
    DUMMY_HASH,
    client.db,
  )
  const admin: SessionActor = {
    id: adminUser.id,
    email: adminUser.email,
    name: adminUser.name,
    role: 'admin',
    companyId: null,
  }

  const company = createCompany(
    admin,
    {
      code: 'MUSTER',
      name: 'Muster GmbH',
      labelTone: 'blue',
      contactPerson: 'Clara Muster',
      contactEmail: 'clara@muster.test',
      phone: '+49 40 1234',
      defaultHasCredentials: true,
    },
    client.db,
  )

  const lecAUser = createUser(
    admin,
    {
      email: 'leca@luminovia.test',
      name: 'Lukas Python',
      role: 'lecturer',
      password: 'Password123!',
      canBookCourses: true,
    },
    DUMMY_HASH,
    client.db,
  )
  const lecBUser = createUser(
    admin,
    {
      email: 'lecb@luminovia.test',
      name: 'Mara DevOps',
      role: 'lecturer',
      password: 'Password123!',
      canBookCourses: true,
    },
    DUMMY_HASH,
    client.db,
  )

  const lecA: SessionActor = {
    id: lecAUser.id,
    email: lecAUser.email,
    name: lecAUser.name,
    role: 'lecturer',
    companyId: null,
    canBookCourses: true,
  }
  const lecB: SessionActor = {
    id: lecBUser.id,
    email: lecBUser.email,
    name: lecBUser.name,
    role: 'lecturer',
    companyId: null,
    canBookCourses: true,
  }

  return { db: client.db, admin, company, lecA, lecB }
}

describe('Ops: workday generator, blackout overlap, claim modes, skills & substitution', () => {
  test('generateWorkdaySessions skips weekends and German statutory public holidays', () => {
    const holidays2028 = getGermanPublicHolidaysForYear(2028)
    expect(holidays2028.has('2028-01-01')).toBe(true)
    expect(holidays2028.has('2028-05-01')).toBe(true)
    expect(holidays2028.has('2028-10-03')).toBe(true)
    expect(holidays2028.has('2028-12-25')).toBe(true)
    expect(isGermanPublicHoliday('2028-05-01')).toBe(true)
    expect(isGermanPublicHoliday('2028-05-02')).toBe(false)

    // 2028-04-28 (Fri) .. 2028-05-03 (Wed) skips Sat 29, Sun 30, Mon May 1
    const daily = generateWorkdaySessions('2028-04-28', '2028-05-03', '09:00', '16:30', {
      skipWeekends: true,
      skipHolidays: true,
      mode: 'daily',
      labelPrefix: 'Tag',
    })
    expect(daily.map((s) => s.startDate)).toEqual(['2028-04-28', '2028-05-02', '2028-05-03'])
    expect(daily.map((s) => s.label)).toEqual(['Tag 1', 'Tag 2', 'Tag 3'])
    expect(daily[0]?.startTime).toBe('09:00')
    expect(daily[0]?.endTime).toBe('16:30')

    const withAllDays = generateWorkdaySessions('2028-04-28', '2028-05-02', '09:00', '16:00', {
      skipWeekends: false,
      skipHolidays: false,
      mode: 'daily',
    })
    expect(withAllDays.length).toBe(5)
  })

  test('blackout events block claims (409 BLACKOUT_CONFLICT) while personal events do not', async () => {
    const { db, admin, company, lecA } = await setupWorld()

    createCalendarEvent(
      lecA,
      {
        title: 'External Commitment',
        description: 'Unavailable all day',
        startDate: '2028-06-05',
        endDate: '2028-06-05',
        startTime: '09:00',
        endTime: '12:00',
        kind: 'blackout',
      },
      db,
    )
    createCalendarEvent(
      lecA,
      {
        title: 'Private Coffee',
        description: 'Flexible personal note',
        startDate: '2028-06-06',
        endDate: '2028-06-06',
        startTime: '09:00',
        endTime: '12:00',
        kind: 'personal',
      },
      db,
    )

    const blockedCourse = mkCourse(
      admin,
      {
        title: 'Blocked Window Course',
        companyId: company.id,
        companyPriceCents: 200000,
        status: 'published',
        sessions: [
          {
            label: 'Tag 1',
            startDate: '2028-06-05',
            endDate: '2028-06-05',
            startTime: '10:00',
            endTime: '16:00',
          },
        ],
      },
      db,
    )
    const freeCourse = mkCourse(
      admin,
      {
        title: 'Personal Event Allowed Course',
        companyId: company.id,
        companyPriceCents: 200000,
        status: 'published',
        sessions: [
          {
            label: 'Tag 1',
            startDate: '2028-06-06',
            endDate: '2028-06-06',
            startTime: '10:00',
            endTime: '16:00',
          },
        ],
      },
      db,
    )

    const board = listCourses(lecA, { scope: 'board' }, db)
    const blockedRow = board.find((c) => c.id === blockedCourse.id)
    const freeRow = board.find((c) => c.id === freeCourse.id)
    expect(blockedRow?.hasBlackoutConflict).toBe(true)
    expect(freeRow?.hasBlackoutConflict).toBe(false)

    try {
      claimCourse(lecA, blockedCourse.id, { confirmTerms: true }, db)
      expect.unreachable('Expected BLACKOUT_CONFLICT')
    } catch (err) {
      expect(err).toBeInstanceOf(DaoError)
      expect((err as DaoError).statusCode).toBe(409)
      expect((err as DaoError).code).toBe('BLACKOUT_CONFLICT')
    }

    const claimed = claimCourse(lecA, freeCourse.id, { confirmTerms: true }, db)
    expect(claimed.status).toBe('assigned')
    expect(claimed.lecturerId).toBe(lecA.id)
  })

  test('atomic CAS claimCourse rejects double claim with 409 COURSE_ALREADY_CLAIMED', async () => {
    const { db, admin, company, lecA, lecB } = await setupWorld()
    const course = mkCourse(
      admin,
      {
        title: 'Instant Claim Course',
        companyId: company.id,
        companyPriceCents: 250000,
        status: 'published',
        claimMode: 'instant',
        sessions: [
          {
            label: 'Day 1',
            startDate: '2028-06-12',
            endDate: '2028-06-12',
            startTime: '09:00',
            endTime: '16:00',
          },
        ],
      },
      db,
    )

    const first = claimCourse(lecA, course.id, { confirmTerms: true }, db)
    expect(first.lecturerId).toBe(lecA.id)

    try {
      claimCourse(lecB, course.id, { confirmTerms: true }, db)
      expect.unreachable('Expected 409 when claiming already assigned course')
    } catch (err) {
      expect(err).toBeInstanceOf(DaoError)
      expect((err as DaoError).statusCode).toBe(409)
      expect(['COURSE_ALREADY_CLAIMED', 'COURSE_NOT_CLAIMABLE', 'COURSE_UNAVAILABLE']).toContain(
        (err as DaoError).code,
      )
    }
  })

  test('apply mode requires application, targets skilled lecturers by email, and supports withdraw/approve', async () => {
    const { db, admin, company, lecA, lecB } = await setupWorld()

    updateLecturerProfile(admin, { skills: ['Python', 'SQL'] }, lecA.id, db)
    updateLecturerProfile(admin, { skills: ['DevOps', 'Kubernetes'] }, lecB.id, db)

    const course = mkCourse(
      admin,
      {
        title: 'Python Analytics Bootcamp',
        companyId: company.id,
        companyPriceCents: 360000,
        status: 'published',
        claimMode: 'apply',
        labels: ['Python', 'Data'],
        sessions: [
          {
            label: 'Tag 1',
            startDate: '2028-07-03',
            endDate: '2028-07-03',
            startTime: '09:00',
            endTime: '16:00',
          },
        ],
      },
      db,
    )

    // Targeted publish email reaches skilled lecA, not non-matching lecB
    const emailJobs = listJobs({ limit: 50 }, db).filter((j) =>
      j.payload?.subject?.includes('Python Analytics Bootcamp'),
    )
    const recipients = emailJobs.map((j) => j.payload?.to)
    expect(recipients).toContain(lecA.email)
    expect(recipients).not.toContain(lecB.email)

    const boardA = listCourses(lecA, { scope: 'board' }, db).find((c) => c.id === course.id)
    const boardB = listCourses(lecB, { scope: 'board' }, db).find((c) => c.id === course.id)
    expect(boardA?.matchedSkills).toEqual(['Python'])
    expect(boardB?.matchedSkills).toEqual([])

    // Direct claim blocked in apply mode
    try {
      claimCourse(lecA, course.id, { confirmTerms: true }, db)
      expect.unreachable('Expected CLAIM_REQUIRES_APPLICATION')
    } catch (err) {
      expect(err).toBeInstanceOf(DaoError)
      expect((err as DaoError).statusCode).toBe(409)
      expect((err as DaoError).code).toBe('CLAIM_REQUIRES_APPLICATION')
    }

    // Apply & withdraw flow
    const applied = applyForCourse(lecA, course.id, { note: 'I teach Python', withdraw: false }, db)
    expect(applied.myApplicationStatus).toBe('pending')
    const withdrawn = applyForCourse(lecA, course.id, { note: '', withdraw: true }, db)
    expect(withdrawn.myApplicationStatus).toBeNull()

    // Both apply, admin approves lecA -> lecA assigned, lecB auto-rejected
    applyForCourse(lecA, course.id, { note: 'Python specialist', withdraw: false }, db)
    applyForCourse(lecB, course.id, { note: 'Backup trainer', withdraw: false }, db)

    const resolved = resolveCourseApplicant(
      admin,
      course.id,
      { lecturerId: lecA.id, decision: 'approve', note: 'Best skill fit' },
      db,
    )
    expect(resolved.status).toBe('assigned')
    expect(resolved.lecturerId).toBe(lecA.id)
    expect(resolved.applicants?.some((a) => a.lecturerId === lecA.id)).toBe(false)
    expect(resolved.applicants?.find((a) => a.lecturerId === lecB.id)?.status).toBe('rejected')
  })

  test('assignSessionSubstitute splits payouts, grants material & ICS access, and allows separate AP invoices', async () => {
    const { db, admin, company, lecA, lecB } = await setupWorld()

    const course = mkCourse(
      admin,
      {
        title: 'Three-Day Split Workshop',
        companyId: company.id,
        companyPriceCents: 600000,
        status: 'assigned',
        lecturerId: lecA.id,
        lecturerFeeCents: 300000,
        sessions: [
          {
            label: 'Day 1',
            startDate: '2028-07-10',
            endDate: '2028-07-10',
            startTime: '09:00',
            endTime: '16:00',
          },
          {
            label: 'Day 2',
            startDate: '2028-07-11',
            endDate: '2028-07-11',
            startTime: '09:00',
            endTime: '16:00',
          },
          {
            label: 'Day 3',
            startDate: '2028-07-12',
            endDate: '2028-07-12',
            startTime: '09:00',
            endTime: '16:00',
          },
        ],
      },
      db,
    )
    const day3 = course.sessions[2]!

    const uploaded = createFileRecord(
      admin,
      {
        ownerUserId: lecA.id,
        courseId: course.id,
        category: 'material',
        originalName: 'workshop-slides.pdf',
        storedName: `lecturers/${lecA.id}/material/workshop-slides.pdf`,
        mimeType: 'application/pdf',
        sizeBytes: 1024,
        label: 'Workshop Slides',
      },
      db,
    )

    // Assign Day 3 to substitute lecB with explicit split (2000 / 1000 EUR)
    const updated = assignSessionSubstitute(
      admin,
      course.id,
      {
        sessionIds: [day3.id],
        substituteLecturerId: lecB.id,
        splits: [
          { lecturerId: lecA.id, amountCents: 200000, days: 2, note: 'Days 1-2' },
          { lecturerId: lecB.id, amountCents: 100000, days: 1, note: 'Day 3 sub' },
        ],
      },
      db,
    )
    expect(updated.payoutSplits?.length).toBe(2)
    expect(updated.sessions.find((s) => s.id === day3.id)?.lecturerId).toBe(lecB.id)

    // Substitute lecturer only sees own split, not companyPrice or primary's split
    const subView = getCourseById(lecB, course.id, db)
    expect(subView.myPayoutSplit?.amountCents).toBe(100000)
    expect(subView.payoutSplits).toBeUndefined()
    expect(subView.companyPriceCents).toBeUndefined()

    // Substitute lecturer can access course materials and sees course in ICS feed
    const subFile = getFileRecordById(lecB, uploaded.id, db)
    expect(subFile.id).toBe(uploaded.id)
    const subIcs = listCoursesForIcs(lecB, db)
    expect(subIcs.some((c) => c.id === course.id)).toBe(true)

    // Both co-lecturers can submit separate AP invoices on the same course
    const invA = createInvoice(
      lecA,
      {
        courseId: course.id,
        invoiceNumber: 'RE-SPLIT-A',
        amountCents: 200000,
        currency: 'EUR',
        notes: '',
      },
      undefined,
      db,
    )
    const invB = createInvoice(
      lecB,
      {
        courseId: course.id,
        invoiceNumber: 'RE-SPLIT-B',
        amountCents: 100000,
        currency: 'EUR',
        notes: '',
      },
      undefined,
      db,
    )
    expect(invA.id).not.toBe(invB.id)

    // Duplicate invoice by the SAME lecturer on the same course is blocked (409)
    try {
      createInvoice(
        lecB,
        {
          courseId: course.id,
          invoiceNumber: 'RE-SPLIT-B-DUP',
          amountCents: 100000,
          currency: 'EUR',
          notes: '',
        },
        undefined,
        db,
      )
      expect.unreachable('Expected COURSE_ALREADY_INVOICED')
    } catch (err) {
      expect(err).toBeInstanceOf(DaoError)
      expect((err as DaoError).statusCode).toBe(409)
      expect((err as DaoError).code).toBe('COURSE_ALREADY_INVOICED')
    }
  })
})
