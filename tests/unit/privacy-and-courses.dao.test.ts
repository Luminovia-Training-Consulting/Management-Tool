import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DaoError, listAuditLogs } from '../../server/dao/audit.dao'
import type { SessionActor } from '../../server/dao/audit.dao'
import {
  cancelCourseByLecturer,
  claimCourse,
  createCourse,
  deleteCourse,
  enqueueDueCourseReminders,
  getCourseById,
  listCourses,
  rejectLecturerFromCourse,
  updateCourse,
} from '../../server/dao/courses.dao'
import { runMigrations } from '../../server/dao/migrate.dao'
import {
  blockLecturerForCompany,
  createCompany,
  createUser,
  getCompanyById,
  listCompanies,
  listJobs,
  updateLecturerPayout,
} from '../../server/dao/users.dao'
import { createDbClient } from '../../server/db/client'
import { addBerlinDays, formatBerlinDate } from '../../shared/utils/dates'

const tempDirs: string[] = []
const DUMMY_HASH = '$argon2id$v=19$m=65536,t=2,p=1$dummy$dummyhashvalue'

function setupTestWorld() {
  const dir = mkdtempSync(join(tmpdir(), 'luminovia-courses-test-'))
  tempDirs.push(dir)
  const client = createDbClient(join(dir, 'test.db'))
  runMigrations(client.db, './drizzle')

  // Bootstrap an admin directly via DAO helper requires an existing admin actor role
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

  const companyA = createCompany(
    admin,
    {
      code: 'ACME',
      name: 'Acme GmbH',
      labelTone: 'blue',
      contactPerson: 'Clara Acme',
      contactEmail: 'clara@acme.test',
      phone: '+49 40 1000',
      defaultHasCredentials: true,
    },
    client.db,
  )

  const companyB = createCompany(
    admin,
    {
      code: 'BETA',
      name: 'Beta AG',
      labelTone: 'emerald',
      contactPerson: 'Bernd Beta',
      contactEmail: 'bernd@beta.test',
      phone: '+49 40 2000',
      defaultHasCredentials: false,
    },
    client.db,
  )

  const compUserA = createUser(
    admin,
    {
      email: 'clara@acme.test',
      name: 'Clara Acme',
      role: 'company',
      companyId: companyA.id,
      password: 'Password123!',
    },
    DUMMY_HASH,
    client.db,
  )
  const companyActorA: SessionActor = {
    id: compUserA.id,
    email: compUserA.email,
    name: compUserA.name,
    role: 'company',
    companyId: companyA.id,
  }

  const compUserB = createUser(
    admin,
    {
      email: 'bernd@beta.test',
      name: 'Bernd Beta',
      role: 'company',
      companyId: companyB.id,
      password: 'Password123!',
    },
    DUMMY_HASH,
    client.db,
  )
  const companyActorB: SessionActor = {
    id: compUserB.id,
    email: compUserB.email,
    name: compUserB.name,
    role: 'company',
    companyId: companyB.id,
  }

  const lecPercentUser = createUser(
    admin,
    {
      email: 'percent@lecturer.test',
      name: 'Paula Percent',
      role: 'lecturer',
      password: 'Password123!',
      payoutMode: 'percent',
      payoutValue: 5000, // 50%
    },
    DUMMY_HASH,
    client.db,
  )
  const lecPercent: SessionActor = {
    id: lecPercentUser.id,
    email: lecPercentUser.email,
    name: lecPercentUser.name,
    role: 'lecturer',
    companyId: null,
  }

  const lecFixedUser = createUser(
    admin,
    {
      email: 'fixed@lecturer.test',
      name: 'Felix Fixed',
      role: 'lecturer',
      password: 'Password123!',
      payoutMode: 'fixed',
      payoutValue: 180000, // €1,800.00
    },
    DUMMY_HASH,
    client.db,
  )
  const lecFixed: SessionActor = {
    id: lecFixedUser.id,
    email: lecFixedUser.email,
    name: lecFixedUser.name,
    role: 'lecturer',
    companyId: null,
  }

  const lecDailyUser = createUser(
    admin,
    {
      email: 'daily@lecturer.test',
      name: 'Dora Daily',
      role: 'lecturer',
      password: 'Password123!',
      payoutMode: 'daily',
      payoutValue: 75000, // €750.00/day
    },
    DUMMY_HASH,
    client.db,
  )
  const lecDaily: SessionActor = {
    id: lecDailyUser.id,
    email: lecDailyUser.email,
    name: lecDailyUser.name,
    role: 'lecturer',
    companyId: null,
  }

  return {
    client,
    db: client.db,
    admin,
    companyA,
    companyB,
    companyActorA,
    companyActorB,
    lecPercent,
    lecFixed,
    lecDaily,
  }
}

function expectDaoError(fn: () => unknown, expectedStatus: number, expectedCode: string): void {
  try {
    fn()
    throw new Error(`Expected DaoError(${expectedStatus}, ${expectedCode}) but succeeded`)
  } catch (error) {
    expect(error).toBeInstanceOf(DaoError)
    const daoError = error as DaoError
    expect(daoError.statusCode).toBe(expectedStatus)
    expect(daoError.code).toBe(expectedCode)
  }
}

function emailRecipients(db: ReturnType<typeof setupTestWorld>['db'], subjectContains?: string) {
  return listJobs(200, db)
    .filter((job) => job.type === 'email:send')
    .map((job) => job.payload as { to: string; subject: string; text: string })
    .filter((p) => !subjectContains || p.subject.includes(subjectContains))
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('3-role privacy & margin stripping matrix', () => {
  test('enforces strict field stripping across admin, company, and lecturer roles', () => {
    const w = setupTestWorld()
    try {
      const today = formatBerlinDate()
      const courseA = createCourse(
        w.admin,
        {
          companyId: w.companyA.id,
          lecturerId: w.lecPercent.id,
          title: 'TypeScript Enterprise',
          description: 'Deep dive into TS & Bun',
          status: 'assigned',
          requiresExam: true,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: true,
          companyPriceCents: 400000,
          lecturerPayoutMode: 'auto',
          internalNotes: 'VIP margin note',
          sessions: [
            {
              startDate: addBerlinDays(today, 20),
              endDate: addBerlinDays(today, 21),
              startTime: '09:00',
              endTime: '17:00',
              label: 'Block 1',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )

      const openCourseA = createCourse(
        w.admin,
        {
          companyId: w.companyA.id,
          title: 'Open Nuxt Job',
          description: 'Available on job board',
          status: 'published',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'meeting_link',
          credentialsProvided: false,
          meetingLink: 'https://meet.luminovia.test/nuxt',
          companyPriceCents: 300000,
          lecturerPayoutMode: 'auto',
          internalNotes: 'Open job confidential note',
          sessions: [
            {
              startDate: addBerlinDays(today, 25),
              endDate: addBerlinDays(today, 25),
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )

      const draftCourseB = createCourse(
        w.admin,
        {
          companyId: w.companyB.id,
          title: 'Beta Secret Draft',
          description: 'Only admin and Beta can view',
          status: 'draft',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 500000,
          lecturerPayoutMode: 'auto',
          internalNotes: 'Beta secret note',
          sessions: [
            {
              startDate: addBerlinDays(today, 30),
              endDate: addBerlinDays(today, 30),
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )

      // Admin sees all courses and all margin fields
      const adminList = listCourses(w.admin, undefined, w.db)
      expect(adminList).toHaveLength(3)
      const adminView = getCourseById(w.admin, courseA.id, w.db)
      expect(adminView.companyPriceCents).toBe(400000)
      expect(adminView.lecturerFeeCents).toBe(200000)
      expect(adminView.marginCents).toBe(200000)
      expect(adminView.internalNotes).toBe('VIP margin note')

      // Company A sees ONLY own courses, with companyPriceCents and NO fee/margin/notes/payout fields
      const companyAList = listCourses(w.companyActorA, undefined, w.db)
      expect(companyAList.map((c) => c.id).sort()).toEqual([courseA.id, openCourseA.id].sort())
      for (const dto of companyAList) {
        expect(typeof dto.companyPriceCents).toBe('number')
        expect('lecturerFeeCents' in dto).toBe(false)
        expect('marginCents' in dto).toBe(false)
        expect('internalNotes' in dto).toBe(false)
        expect('lecturerPayoutMode' in dto).toBe(false)
        expect('lecturerPayoutValue' in dto).toBe(false)
      }
      const companyADetail = getCourseById(w.companyActorA, courseA.id, w.db)
      expect(companyADetail.companyPriceCents).toBe(400000)
      expect('lecturerFeeCents' in companyADetail).toBe(false)
      expect('marginCents' in companyADetail).toBe(false)
      expect('internalNotes' in companyADetail).toBe(false)
      expect('lecturerPayoutMode' in companyADetail).toBe(false)
      expectDaoError(() => getCourseById(w.companyActorA, draftCourseB.id, w.db), 403, 'FORBIDDEN')

      // Lecturer sees own assigned course + open Job Board course (not drafts or other lecturers' assigned)
      const lecPercentList = listCourses(w.lecPercent, undefined, w.db)
      expect(lecPercentList.map((c) => c.id).sort()).toEqual([courseA.id, openCourseA.id].sort())
      for (const dto of lecPercentList) {
        expect(typeof dto.lecturerFeeCents).toBe('number')
        expect('companyPriceCents' in dto).toBe(false)
        expect('marginCents' in dto).toBe(false)
        expect('internalNotes' in dto).toBe(false)
      }

      const lecFixedList = listCourses(w.lecFixed, undefined, w.db)
      expect(lecFixedList.map((c) => c.id)).toEqual([openCourseA.id])
      expectDaoError(() => getCourseById(w.lecFixed, courseA.id, w.db), 403, 'FORBIDDEN')
      expectDaoError(() => getCourseById(w.lecFixed, draftCourseB.id, w.db), 403, 'FORBIDDEN')
    } finally {
      w.client.close()
    }
  })
})

describe('individual lecturer payout modes & dynamic Job Board fee preview', () => {
  test('computes percent, fixed, and daily fees accurately and previews per viewing lecturer', () => {
    const w = setupTestWorld()
    try {
      const today = formatBerlinDate()
      const threeDaySessions = [
        {
          startDate: addBerlinDays(today, 20),
          endDate: addBerlinDays(today, 22), // 3 inclusive days
          startTime: '09:00',
          endTime: '17:00',
          label: '3-day workshop',
        },
      ]

      // Assigned percent course: 50% (5000 bps) of 400000 = 200000
      const cPercent = createCourse(
        w.admin,
        {
          companyId: w.companyA.id,
          lecturerId: w.lecPercent.id,
          title: 'Percent Payout Course',
          description: 'Desc',
          status: 'assigned',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 400000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          sessions: threeDaySessions,
          saveAsTemplate: false,
        },
        w.db,
      )
      expect(cPercent.lecturerFeeCents).toBe(200000)
      expect(cPercent.marginCents).toBe(200000)

      // Assigned fixed course: 180000 regardless of company price (600000)
      const cFixed = createCourse(
        w.admin,
        {
          companyId: w.companyA.id,
          lecturerId: w.lecFixed.id,
          title: 'Fixed Payout Course',
          description: 'Desc',
          status: 'assigned',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 600000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          sessions: [
            {
              startDate: addBerlinDays(today, 25),
              endDate: addBerlinDays(today, 27),
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )
      expect(cFixed.lecturerFeeCents).toBe(180000)
      expect(cFixed.marginCents).toBe(420000)

      // Assigned daily course: 75000/day * 3 inclusive days = 225000
      const cDaily = createCourse(
        w.admin,
        {
          companyId: w.companyA.id,
          lecturerId: w.lecDaily.id,
          title: 'Daily Payout Course',
          description: 'Desc',
          status: 'assigned',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 400000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          sessions: [
            {
              startDate: addBerlinDays(today, 30),
              endDate: addBerlinDays(today, 32), // 3 inclusive days
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )
      expect(cDaily.totalDays).toBe(3)
      expect(cDaily.lecturerFeeCents).toBe(225000)
      expect(cDaily.marginCents).toBe(175000)

      // Dynamic Job Board fee preview on an unassigned 3-day course priced at 400000
      const openJob = createCourse(
        w.admin,
        {
          companyId: w.companyA.id,
          title: 'Open 3-Day Job',
          description: 'Auto payout preview',
          status: 'published',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 400000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          sessions: [
            {
              startDate: addBerlinDays(today, 40),
              endDate: addBerlinDays(today, 42),
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )

      expect(getCourseById(w.lecPercent, openJob.id, w.db).lecturerFeeCents).toBe(200000)
      expect(getCourseById(w.lecFixed, openJob.id, w.db).lecturerFeeCents).toBe(180000)
      expect(getCourseById(w.lecDaily, openJob.id, w.db).lecturerFeeCents).toBe(225000)

      // Course-level explicit payout override supersedes lecturer rule in preview
      const overrideJob = createCourse(
        w.admin,
        {
          companyId: w.companyA.id,
          title: 'Fixed Override Job',
          description: 'Explicit course payout',
          status: 'published',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 400000,
          lecturerPayoutMode: 'fixed',
          lecturerPayoutValue: 199000,
          internalNotes: '',
          sessions: [
            {
              startDate: addBerlinDays(today, 50),
              endDate: addBerlinDays(today, 50),
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )
      expect(getCourseById(w.lecPercent, overrideJob.id, w.db).lecturerFeeCents).toBe(199000)
      expect(getCourseById(w.lecDaily, overrideJob.id, w.db).lecturerFeeCents).toBe(199000)
    } finally {
      w.client.close()
    }
  })
})

describe('Job Board claiming, calendar overlap & targeted publish notifications', () => {
  test('requires confirmTerms, locks fee, audits, and emails company + admins on claim', () => {
    const w = setupTestWorld()
    try {
      const today = formatBerlinDate()
      const job = createCourse(
        w.admin,
        {
          companyId: w.companyA.id,
          title: 'Claimable Cloud Course',
          description: 'Ready to claim',
          status: 'published',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 400000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          sessions: [
            {
              startDate: addBerlinDays(today, 25),
              endDate: addBerlinDays(today, 27),
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )

      // Must reject confirmTerms: false
      expectDaoError(
        () => claimCourse(w.lecDaily, job.id, { confirmTerms: false as unknown as true }, w.db),
        400,
        'TERMS_REQUIRED',
      )

      const claimed = claimCourse(w.lecDaily, job.id, { confirmTerms: true }, w.db)
      expect(claimed.status).toBe('assigned')
      expect(claimed.lecturerId).toBe(w.lecDaily.id)
      expect(claimed.lecturerFeeCents).toBe(225000) // 75000 * 3
      expect(claimed.termsConfirmedAt).not.toBeNull()

      // Updating lecturer's payout rule afterward does not alter already-locked course fee
      updateLecturerPayout(
        w.admin,
        w.lecDaily.id,
        { payoutMode: 'daily', payoutValue: 90000 },
        w.db,
      )
      expect(getCourseById(w.admin, job.id, w.db).lecturerFeeCents).toBe(225000)

      // Emails queued to company & admin
      const claimedEmails = emailRecipients(w.db, 'Kurs übernommen').map((e) => e.to)
      expect(claimedEmails).toContain(w.companyA.contactEmail)
      expect(claimedEmails).toContain(w.admin.email)

      // Audit log recorded
      const logs = listAuditLogs(w.admin, 50, w.db)
      expect(logs.some((l) => l.action === 'course.claimed' && l.entityId === job.id)).toBe(true)
    } finally {
      w.client.close()
    }
  })

  test('rejects overlapping claim with CALENDAR_OVERLAP (409) and allows non-overlapping same-day times', () => {
    const w = setupTestWorld()
    try {
      const today = formatBerlinDate()
      const day = addBerlinDays(today, 20)

      createCourse(
        w.admin,
        {
          companyId: w.companyA.id,
          lecturerId: w.lecPercent.id,
          title: 'Morning Session',
          description: '09:00-12:00',
          status: 'assigned',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 100000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          sessions: [
            { startDate: day, endDate: day, startTime: '09:00', endTime: '12:00', label: '' },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )

      const overlappingJob = createCourse(
        w.admin,
        {
          companyId: w.companyB.id,
          title: 'Overlapping Session',
          description: '11:00-15:00',
          status: 'published',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 100000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          sessions: [
            { startDate: day, endDate: day, startTime: '11:00', endTime: '15:00', label: '' },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )

      expect(getCourseById(w.lecPercent, overlappingJob.id, w.db).hasConflict).toBe(true)
      expectDaoError(
        () => claimCourse(w.lecPercent, overlappingJob.id, { confirmTerms: true }, w.db),
        409,
        'CALENDAR_OVERLAP',
      )

      const nonOverlappingJob = createCourse(
        w.admin,
        {
          companyId: w.companyB.id,
          title: 'Afternoon Session',
          description: '13:00-17:00',
          status: 'published',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 100000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          sessions: [
            { startDate: day, endDate: day, startTime: '13:00', endTime: '17:00', label: '' },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )

      expect(getCourseById(w.lecPercent, nonOverlappingJob.id, w.db).hasConflict).toBe(false)
      const claimed = claimCourse(w.lecPercent, nonOverlappingJob.id, { confirmTerms: true }, w.db)
      expect(claimed.status).toBe('assigned')
    } finally {
      w.client.close()
    }
  })

  test('publishing a course only emails lecturers with NO overlap and NOT blocked by company', () => {
    const w = setupTestWorld()
    try {
      const today = formatBerlinDate()
      const start = addBerlinDays(today, 30)
      const end = addBerlinDays(today, 32)

      // Block lecFixed for companyA
      blockLecturerForCompany(
        w.companyActorA,
        w.companyA.id,
        { lecturerId: w.lecFixed.id, reason: 'Prior conflict' },
        w.db,
      )

      // Give lecDaily an overlapping assigned course
      createCourse(
        w.admin,
        {
          companyId: w.companyB.id,
          lecturerId: w.lecDaily.id,
          title: 'Existing Busy Course',
          description: 'Blocks lecDaily',
          status: 'assigned',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 200000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          sessions: [
            { startDate: start, endDate: end, startTime: '09:00', endTime: '17:00', label: '' },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )

      // Create draft first, then publish via updateCourse
      const draft = createCourse(
        w.companyActorA,
        {
          title: 'Targeted Job Board Course',
          description: 'Only Paula Percent should receive email',
          status: 'draft',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 300000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          sessions: [
            {
              startDate: addBerlinDays(start, 1),
              endDate: addBerlinDays(start, 1),
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )
      expect(emailRecipients(w.db, 'Neuer Kurs verfügbar')).toHaveLength(0)

      updateCourse(w.companyActorA, draft.id, { status: 'published' }, w.db)

      const jobBoardNotices = emailRecipients(w.db, 'Neuer Kurs verfügbar').map((e) => e.to)
      expect(jobBoardNotices).toEqual([w.lecPercent.email])
      expect(jobBoardNotices).not.toContain(w.lecFixed.email)
      expect(jobBoardNotices).not.toContain(w.lecDaily.email)
    } finally {
      w.client.close()
    }
  })
})

describe('deadlines: 14-day lecturer cancel & 7-day company delete', () => {
  test('14-day lecturer cancellation rule allows >= 14 days and rejects < 14 days', () => {
    const w = setupTestWorld()
    try {
      const today = formatBerlinDate()

      const allowedCourse = createCourse(
        w.admin,
        {
          companyId: w.companyA.id,
          lecturerId: w.lecPercent.id,
          title: 'Cancellable Course (14 days)',
          description: 'Exactly 14 days ahead',
          status: 'assigned',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 200000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          sessions: [
            {
              startDate: addBerlinDays(today, 14),
              endDate: addBerlinDays(today, 15),
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )

      const cancelled = cancelCourseByLecturer(w.lecPercent, allowedCourse.id, 'Family trip', w.db)
      expect(cancelled.status).toBe('published')
      expect(cancelled.lecturerId).toBeNull()
      expect(cancelled.termsConfirmedAt).toBeNull()

      const cancelNotices = emailRecipients(w.db, 'Dozenten-Absage').map((e) => e.to)
      expect(cancelNotices).toContain(w.companyA.contactEmail)
      expect(cancelNotices).toContain(w.admin.email)

      const blockedCourse = createCourse(
        w.admin,
        {
          companyId: w.companyA.id,
          lecturerId: w.lecPercent.id,
          title: 'Too Late Course (13 days)',
          description: 'Only 13 days ahead',
          status: 'assigned',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 200000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          sessions: [
            {
              startDate: addBerlinDays(today, 13),
              endDate: addBerlinDays(today, 14),
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )

      expectDaoError(
        () => cancelCourseByLecturer(w.lecPercent, blockedCourse.id, 'Emergency', w.db),
        409,
        'CANCEL_DEADLINE_PASSED',
      )
    } finally {
      w.client.close()
    }
  })

  test('7-day company deletion rule allows drafts anytime, published >= 7 days, rejects < 7 days; admin deletes anytime', () => {
    const w = setupTestWorld()
    try {
      const today = formatBerlinDate()

      // Draft starting tomorrow: company can delete
      const draftSoon = createCourse(
        w.companyActorA,
        {
          title: 'Draft Starting Tomorrow',
          description: 'Draft deletable anytime',
          status: 'draft',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 100000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          sessions: [
            {
              startDate: addBerlinDays(today, 1),
              endDate: addBerlinDays(today, 1),
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )
      expect(deleteCourse(w.companyActorA, draftSoon.id, w.db)).toEqual({
        deleted: true,
        id: draftSoon.id,
      })

      // Published exactly 7 days away: company can delete
      const pub7 = createCourse(
        w.companyActorA,
        {
          title: 'Published 7 Days Ahead',
          description: 'Deletable',
          status: 'published',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 100000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          sessions: [
            {
              startDate: addBerlinDays(today, 7),
              endDate: addBerlinDays(today, 7),
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )
      expect(deleteCourse(w.companyActorA, pub7.id, w.db)).toEqual({ deleted: true, id: pub7.id })

      // Published 6 days away: company rejected with DELETE_DEADLINE_PASSED
      const pub6 = createCourse(
        w.companyActorA,
        {
          title: 'Published 6 Days Ahead',
          description: 'Locked for company',
          status: 'published',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 100000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          sessions: [
            {
              startDate: addBerlinDays(today, 6),
              endDate: addBerlinDays(today, 6),
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )
      expectDaoError(
        () => deleteCourse(w.companyActorA, pub6.id, w.db),
        409,
        'DELETE_DEADLINE_PASSED',
      )

      // Admin can delete anytime (even 6 days away)
      expect(deleteCourse(w.admin, pub6.id, w.db)).toEqual({ deleted: true, id: pub6.id })
    } finally {
      w.client.close()
    }
  })
})

describe('company-lecturer blocking, reminders & ordering', () => {
  test('blocking hides company & its courses from lecturer, prevents claiming (403), emails admin, and logs audit', () => {
    const w = setupTestWorld()
    try {
      const today = formatBerlinDate()
      const courseA = createCourse(
        w.companyActorA,
        {
          title: 'Acme Open Course',
          description: 'Should disappear for blocked lecturer',
          status: 'published',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 200000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          sessions: [
            {
              startDate: addBerlinDays(today, 20),
              endDate: addBerlinDays(today, 20),
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )

      const blockResult = blockLecturerForCompany(
        w.companyActorA,
        w.companyA.id,
        { lecturerId: w.lecFixed.id, reason: 'Style mismatch' },
        w.db,
      )
      expect(blockResult.blocked).toBe(true)
      expect(blockResult.alreadyBlocked).toBe(false)

      // Blocked lecturer cannot see Acme company or its courses
      const visibleCompanies = listCompanies(w.lecFixed, w.db)
      expect(visibleCompanies.map((c) => c.id)).toEqual([w.companyB.id])
      expectDaoError(
        () => getCompanyById(w.lecFixed, w.companyA.id, w.db),
        404,
        'COMPANY_NOT_FOUND',
      )

      expect(listCourses(w.lecFixed, { scope: 'job_board' }, w.db)).toHaveLength(0)
      expect(listCourses(w.lecFixed, undefined, w.db)).toHaveLength(0)
      expectDaoError(() => getCourseById(w.lecFixed, courseA.id, w.db), 404, 'COURSE_NOT_FOUND')

      // Claiming directly throws 403 LECTURER_BLOCKED
      expectDaoError(
        () => claimCourse(w.lecFixed, courseA.id, { confirmTerms: true }, w.db),
        403,
        'LECTURER_BLOCKED',
      )

      // Management email & audit log queued
      const blockEmails = emailRecipients(w.db, 'Dozent gesperrt').map((e) => e.to)
      expect(blockEmails).toContain(w.admin.email)
      const logs = listAuditLogs(w.admin, 50, w.db)
      expect(logs.some((l) => l.action === 'company.lecturer_blocked')).toBe(true)
    } finally {
      w.client.close()
    }
  })

  test('rejectLecturerFromCourse with blockLecturer=true unassigns, blocks, and notifies admin & lecturer', () => {
    const w = setupTestWorld()
    try {
      const today = formatBerlinDate()
      const course = createCourse(
        w.admin,
        {
          companyId: w.companyA.id,
          lecturerId: w.lecPercent.id,
          title: 'Assigned Course to Reject',
          description: 'Desc',
          status: 'assigned',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 300000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          sessions: [
            {
              startDate: addBerlinDays(today, 22),
              endDate: addBerlinDays(today, 22),
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )

      const updated = rejectLecturerFromCourse(
        w.companyActorA,
        course.id,
        { reason: 'Unfit topic', blockLecturer: true },
        w.db,
      )
      expect(updated.status).toBe('published')
      expect(updated.lecturerId).toBeNull()

      // Lecturer is now blocked from Acme and cannot reclaim
      expect(listCompanies(w.lecPercent, w.db).map((c) => c.id)).toEqual([w.companyB.id])
      expectDaoError(
        () => claimCourse(w.lecPercent, course.id, { confirmTerms: true }, w.db),
        403,
        'LECTURER_BLOCKED',
      )

      const adminBlockNotices = emailRecipients(w.db, 'abgelehnt & gesperrt').map((e) => e.to)
      expect(adminBlockNotices).toContain(w.admin.email)
      const lecNotices = emailRecipients(w.db, 'Kurszuweisung aufgehoben').map((e) => e.to)
      expect(lecNotices).toContain(w.lecPercent.email)
    } finally {
      w.client.close()
    }
  })

  test('enqueueDueCourseReminders sends strictly to assigned lecturer and is idempotent', () => {
    const w = setupTestWorld()
    try {
      // Fixed reference time: 2027-05-10 08:00 UTC -> 2027-05-10 in Europe/Berlin
      const checkTimeIso = '2027-05-10T08:00:00.000Z'

      const dueSoon = createCourse(
        w.admin,
        {
          companyId: w.companyA.id,
          lecturerId: w.lecPercent.id,
          title: 'Due In 5 Days',
          description: 'Should trigger reminder',
          status: 'assigned',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'meeting_link',
          credentialsProvided: false,
          meetingLink: 'https://meet.luminovia.test/due-5',
          companyPriceCents: 200000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          sessions: [
            {
              startDate: '2027-05-15',
              endDate: '2027-05-15',
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )

      // 8 days out -> NOT due yet
      createCourse(
        w.admin,
        {
          companyId: w.companyA.id,
          lecturerId: w.lecFixed.id,
          title: 'Due In 8 Days',
          description: 'Outside 7-day window',
          status: 'assigned',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: true,
          companyPriceCents: 200000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          sessions: [
            {
              startDate: '2027-05-18',
              endDate: '2027-05-18',
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )

      // Published (unassigned) within 7 days -> NOT reminded
      createCourse(
        w.admin,
        {
          companyId: w.companyA.id,
          title: 'Unassigned Soon',
          description: 'No lecturer',
          status: 'published',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 200000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          sessions: [
            {
              startDate: '2027-05-12',
              endDate: '2027-05-12',
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )

      const firstRun = enqueueDueCourseReminders(checkTimeIso, w.db)
      expect(firstRun.enqueued).toBe(1)
      expect(firstRun.courseIds).toEqual([dueSoon.id])

      const reminderEmails = emailRecipients(w.db, 'Erinnerung: Kurs startet')
      expect(reminderEmails).toHaveLength(1)
      expect(reminderEmails[0]?.to).toBe(w.lecPercent.email)
      expect(reminderEmails[0]?.to).not.toBe(w.companyA.contactEmail)

      expect(getCourseById(w.admin, dueSoon.id, w.db).reminderSentAt).toBe(checkTimeIso)

      // Idempotent second run enqueues nothing
      const secondRun = enqueueDueCourseReminders(checkTimeIso, w.db)
      expect(secondRun.enqueued).toBe(0)
      expect(secondRun.courseIds).toEqual([])
      expect(emailRecipients(w.db, 'Erinnerung: Kurs startet')).toHaveLength(1)
    } finally {
      w.client.close()
    }
  })

  test('listCourses returns newest-date-first ordering by firstStartDate DESC', () => {
    const w = setupTestWorld()
    try {
      const cMid = createCourse(
        w.admin,
        {
          companyId: w.companyA.id,
          title: 'Mid Course',
          description: 'Desc',
          status: 'draft',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 100000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          sessions: [
            {
              startDate: '2027-06-15',
              endDate: '2027-06-15',
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )
      const cOld = createCourse(
        w.admin,
        {
          companyId: w.companyA.id,
          title: 'Old Course',
          description: 'Desc',
          status: 'draft',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 100000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          sessions: [
            {
              startDate: '2027-01-10',
              endDate: '2027-01-10',
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )
      const cNew = createCourse(
        w.admin,
        {
          companyId: w.companyA.id,
          title: 'New Course',
          description: 'Desc',
          status: 'draft',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 100000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          sessions: [
            {
              startDate: '2027-11-20',
              endDate: '2027-11-20',
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )

      const ordered = listCourses(w.admin, undefined, w.db)
      expect(ordered.map((c) => c.id)).toEqual([cNew.id, cMid.id, cOld.id])
    } finally {
      w.client.close()
    }
  })
})
