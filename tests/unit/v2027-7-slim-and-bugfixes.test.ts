import { afterEach, describe, expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { createEvent } from 'h3'
import { mkdtempSync, rmSync } from 'node:fs'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DaoError } from '../../server/dao/audit.dao'
import type { SessionActor } from '../../server/dao/audit.dao'
import {
  createChangeRequest,
  listChangeRequests,
  resolveChangeRequest,
} from '../../server/dao/change-requests.dao'
import { createCompany } from '../../server/dao/companies.dao'
import { listCompanyBlocks } from '../../server/dao/company-blocks.dao'
import { deleteCourse } from '../../server/dao/course-lifecycle.dao'
import { createCourse, getCourseById } from '../../server/dao/courses.dao'
import {
  applyForCourse,
  assignSessionSubstitute,
  rejectLecturerFromCourse,
} from '../../server/dao/course-workflow.dao'
import { syncDatabaseSchema } from '../../server/dao/schema-sync.dao'
import { importEntityEnvelope } from '../../server/dao/universal-import.dao'
import { createUser } from '../../server/dao/users.dao'
import { createDbClient } from '../../server/db/client'
import type { DbClient } from '../../server/db/client'
import { courses, jobs, users } from '../../server/db/schema'
import csrfMiddleware from '../../server/middleware/01.csrf'
import { refreshCurrentActorSession } from '../../server/utils/api'
import { readAccessRemindersMap, writeAccessRemindersMap } from '../../server/utils/audit-file'
import { escapeHtml, resolveStatusTone } from '../../shared/schemas/common'
import {
  addBerlinDays,
  countUniqueSessionDays,
  formatBerlinDate,
  formatIsoDateRange,
} from '../../shared/utils/dates'
import {
  prorateSplitsBySessionDays,
  resolvePreviewLecturerFeeCents,
} from '../../shared/utils/money'

const tempDirs: string[] = []
const openClients: DbClient[] = []

afterEach(() => {
  while (openClients.length > 0) {
    openClients.pop()?.close()
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

async function setupWorld() {
  const dir = mkdtempSync(join(tmpdir(), 'lum-v2027-7-'))
  tempDirs.push(dir)
  const client = createDbClient(join(dir, 'test.sqlite'))
  openClients.push(client)
  await syncDatabaseSchema(client.db)
  const db = client.db

  const pwHash = await Bun.password.hash('TestPass-2027!', { algorithm: 'argon2id' })
  const adminRow = createUser(
    { id: 'seed', email: 'seed@lum.test', name: 'Seed', role: 'admin', companyId: null },
    { email: 'admin@lum.test', name: 'Admin', role: 'admin' },
    pwHash,
    db,
  )
  const admin: SessionActor = {
    id: adminRow.id,
    email: adminRow.email,
    name: adminRow.name,
    role: 'admin',
    companyId: null,
  }
  const company = createCompany(
    admin,
    {
      code: 'ACME',
      name: 'Acme Training GmbH',
      contactPerson: 'Clara Contact',
      contactEmail: 'clara@acme.test',
      phone: '+49 40 12345',
    },
    db,
  )
  const compUser = createUser(
    admin,
    {
      email: 'company@acme.test',
      name: 'Clara Contact',
      role: 'company',
      companyId: company.id,
    },
    pwHash,
    db,
  )
  const companyActor: SessionActor = {
    id: compUser.id,
    email: compUser.email,
    name: compUser.name,
    role: 'company',
    companyId: company.id,
  }
  const lec1Row = createUser(
    admin,
    { email: 'lec1@lum.test', name: 'Dozent Eins', role: 'lecturer', canBookCourses: true },
    pwHash,
    db,
  )
  const lec2Row = createUser(
    admin,
    { email: 'lec2@lum.test', name: 'Dozent Zwei', role: 'senior_lecturer', canBookCourses: true },
    pwHash,
    db,
  )
  const lec3Row = createUser(
    admin,
    { email: 'lec3@lum.test', name: 'Dozent Drei', role: 'lecturer', canBookCourses: true },
    pwHash,
    db,
  )
  const lec1: SessionActor = {
    id: lec1Row.id,
    email: lec1Row.email,
    name: lec1Row.name,
    role: 'lecturer',
    companyId: null,
    canBookCourses: true,
  }
  const lec2: SessionActor = {
    id: lec2Row.id,
    email: lec2Row.email,
    name: lec2Row.name,
    role: 'senior_lecturer',
    companyId: null,
    canBookCourses: true,
  }
  const lec3: SessionActor = {
    id: lec3Row.id,
    email: lec3Row.email,
    name: lec3Row.name,
    role: 'lecturer',
    companyId: null,
    canBookCourses: true,
  }
  return { db, admin, company, companyActor, lec1, lec2, lec3 }
}

function makeMockEvent(opts: { method: string; url: string; headers?: Record<string, string> }) {
  const socket = new Socket()
  Object.defineProperty(socket, 'remoteAddress', { value: '127.0.0.1', configurable: true })
  const req = new IncomingMessage(socket)
  req.method = opts.method
  req.url = opts.url
  req.headers = Object.fromEntries(
    Object.entries(opts.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
  )
  const res = new ServerResponse(req)
  return createEvent(req, res)
}

function expectDaoCode(fn: () => unknown, statusCode: number, code: string) {
  try {
    fn()
    throw new Error(`Expected DaoError(${statusCode}, ${code})`)
  } catch (err) {
    expect(err).toBeInstanceOf(DaoError)
    const dao = err as DaoError
    expect(dao.statusCode).toBe(statusCode)
    expect(dao.code).toBe(code)
  }
}

function emailJobsTo(db: ReturnType<typeof createDbClient>['db'], to: string) {
  return db
    .select()
    .from(jobs)
    .all()
    .filter((j) => j.type === 'email:send')
    .map((j) => JSON.parse(j.payloadJson) as { to: string; subject: string; text: string })
    .filter((p) => p.to === to)
}

describe('v2027.7.0 slimming & bugfix regressions', () => {
  test('rejectLecturerFromCourse with blockLecturer sends single tender mail & purges reminders/CRs', async () => {
    const { db, admin, company, companyActor, lec1, lec2, lec3 } = await setupWorld()
    const start = addBerlinDays(formatBerlinDate(), 25)
    const course = createCourse(
      admin,
      {
        companyId: company.id,
        lecturerId: lec1.id,
        title: 'Clean TypeScript Workshop',
        description: 'Strict TS workshop',
        status: 'assigned',
        companyPriceCents: 400_000,
        sessions: [
          {
            startDate: start,
            endDate: addBerlinDays(start, 1),
            startTime: '09:00',
            endTime: '17:00',
            label: 'Block 1',
          },
        ],
      },
      db,
    )
    const beforeCount = emailJobsTo(db, lec2.email).length
    const reminders = readAccessRemindersMap(db)
    reminders.set(course.id, {
      courseId: course.id,
      firstStartDate: start,
      accessType: 'company_credentials',
      sentAt: new Date().toISOString(),
    })
    writeAccessRemindersMap(db, reminders)
    createChangeRequest(
      companyActor,
      {
        courseId: course.id,
        lecturerId: lec1.id,
        requestType: 'remove_lecturer',
        reason: 'Please replace lecturer',
      },
      db,
    )

    const updated = rejectLecturerFromCourse(
      companyActor,
      course.id,
      { reason: 'Conflict with client standards', blockLecturer: true },
      db,
    )

    expect(updated.status).toBe('published')
    expect(updated.lecturerId).toBeNull()
    expect(listCompanyBlocks(admin, company.id, db).some((b) => b.lecturerId === lec1.id)).toBe(
      true,
    )

    const afterLec2Mails = emailJobsTo(db, lec2.email)
    const tenderMailsForCourse = afterLec2Mails
      .slice(beforeCount)
      .filter(
        (m) =>
          m.subject.includes('Clean TypeScript Workshop') || m.text.includes(course.courseCode),
      )
    expect(tenderMailsForCourse.length).toBe(1)

    const afterLec3Mails = emailJobsTo(db, lec3.email).filter(
      (m) => m.subject.includes('Clean TypeScript Workshop') || m.text.includes(course.courseCode),
    )
    expect(afterLec3Mails.length).toBe(1)
    expect(readAccessRemindersMap(db).has(course.id)).toBe(false)
    expect(
      listChangeRequests(admin, undefined, db).filter((cr) => cr.courseId === course.id),
    ).toEqual([])
  })

  test('invoice entity import enforces valid course status and primary/substitute/split lecturer match', async () => {
    const { db, admin, company, lec1, lec2, lec3 } = await setupWorld()
    const start = addBerlinDays(formatBerlinDate(), 30)
    const draftCourse = createCourse(
      admin,
      {
        companyId: company.id,
        title: 'Draft Only Course',
        description: 'Should reject invoice',
        status: 'draft',
        companyPriceCents: 200_000,
        sessions: [
          { startDate: start, endDate: start, startTime: '09:00', endTime: '17:00', label: 'D1' },
        ],
      },
      db,
    )

    expectDaoCode(
      () =>
        importEntityEnvelope(
          admin,
          {
            entity: 'invoices',
            items: [
              {
                invoiceNumber: 'INV-DRAFT-1',
                lecturerId: lec1.id,
                courseId: draftCourse.id,
                amountCents: 100_000,
              },
            ],
          },
          db,
        ),
      409,
      'INVALID_COURSE_STATUS',
    )

    const assignedCourse = createCourse(
      admin,
      {
        companyId: company.id,
        lecturerId: lec1.id,
        title: 'Assigned Multi-Day Course',
        description: 'Supports primary + substitute',
        status: 'assigned',
        companyPriceCents: 400_000,
        sessions: [
          {
            startDate: addBerlinDays(start, 2),
            endDate: addBerlinDays(start, 2),
            startTime: '09:00',
            endTime: '17:00',
            label: 'Day 1',
          },
          {
            startDate: addBerlinDays(start, 3),
            endDate: addBerlinDays(start, 3),
            startTime: '09:00',
            endTime: '17:00',
            label: 'Day 2',
          },
        ],
      },
      db,
    )
    assignSessionSubstitute(
      admin,
      assignedCourse.id,
      { sessionIds: [assignedCourse.sessions[1]!.id], substituteLecturerId: lec2.id },
      db,
    )

    expectDaoCode(
      () =>
        importEntityEnvelope(
          admin,
          {
            entity: 'invoices',
            items: [
              {
                invoiceNumber: 'INV-WRONG-LEC',
                lecturerId: lec3.id,
                courseId: assignedCourse.id,
                amountCents: 100_000,
              },
            ],
          },
          db,
        ),
      409,
      'LECTURER_COURSE_MISMATCH',
    )

    const ok = importEntityEnvelope(
      admin,
      {
        entity: 'invoices',
        items: [
          {
            invoiceNumber: 'INV-PRIMARY-1',
            lecturerId: lec1.id,
            courseId: assignedCourse.id,
            amountCents: 100_000,
          },
          {
            invoiceNumber: 'INV-SUB-1',
            lecturerId: lec2.id,
            courseId: assignedCourse.id,
            amountCents: 100_000,
          },
        ],
      },
      db,
    )
    expect(ok.importedCount).toBe(2)
  })

  test('shared date/money/status helpers cover same-day splits, 4-tier preview & DST boundaries', async () => {
    const sameDaySessions = [
      { startDate: '2027-05-10', endDate: '2027-05-10', lecturerId: null },
      { startDate: '2027-05-10', endDate: '2027-05-10', lecturerId: 'sub-1' },
      { startDate: '2027-05-11', endDate: '2027-05-11', lecturerId: 'sub-1' },
    ]
    expect(countUniqueSessionDays(sameDaySessions)).toBe(2)

    const splits = prorateSplitsBySessionDays(300_000, 'primary-1', sameDaySessions)
    expect(splits.find((s) => s.lecturerId === 'primary-1')?.amountCents).toBe(100_000)
    expect(splits.find((s) => s.lecturerId === 'sub-1')?.amountCents).toBe(200_000)

    const { db, admin, company, lec1, lec2 } = await setupWorld()
    const start = addBerlinDays(formatBerlinDate(), 40)
    const course = createCourse(
      admin,
      {
        companyId: company.id,
        lecturerId: lec1.id,
        title: 'Same-Day Split Parity',
        description: 'Two sessions on same day + one next day',
        status: 'assigned',
        companyPriceCents: 400_000,
        lecturerPayoutMode: 'fixed',
        lecturerPayoutValue: 200_000,
        sessions: [
          { startDate: start, endDate: start, startTime: '08:00', endTime: '12:00', label: 'AM' },
          { startDate: start, endDate: start, startTime: '13:00', endTime: '17:00', label: 'PM' },
          {
            startDate: addBerlinDays(start, 1),
            endDate: addBerlinDays(start, 1),
            startTime: '09:00',
            endTime: '17:00',
            label: 'D2',
          },
        ],
      },
      db,
    )
    const withSub = assignSessionSubstitute(
      admin,
      course.id,
      { sessionIds: [course.sessions[0]!.id], substituteLecturerId: lec2.id },
      db,
    )
    expect(withSub.payoutSplits?.reduce((sum, s) => sum + s.amountCents, 0)).toBe(200_000)

    // 4-tier preview resolver
    expect(
      resolvePreviewLecturerFeeCents({
        companyPriceCents: 400_000,
        totalDays: 5,
        courseMode: 'fixed',
        courseValue: 180_000,
        courseSeniorValue: 220_000,
        lecturer: { role: 'senior_lecturer' },
      }),
    ).toBe(220_000)
    expect(
      resolvePreviewLecturerFeeCents({
        companyPriceCents: 400_000,
        totalDays: 5,
        courseMode: 'auto',
        lecturer: { role: 'admin', payoutMode: 'fixed', payoutValue: 0 },
      }),
    ).toBe(0)
    expect(
      resolvePreviewLecturerFeeCents({
        companyPriceCents: 400_000,
        totalDays: 5,
        courseMode: 'auto',
        company: {
          defaultLecturerPayoutMode: 'fixed',
          defaultLecturerPayoutValue: 200_000,
          defaultSeniorPayoutValue: 250_000,
        },
        lecturer: { role: 'lecturer' },
      }),
    ).toBe(200_000)
    expect(
      resolvePreviewLecturerFeeCents({
        companyPriceCents: 400_000,
        totalDays: 5,
        courseMode: 'auto',
        lecturer: { role: 'senior_lecturer' },
      }),
    ).toBe(250_000)
    expect(
      resolvePreviewLecturerFeeCents({
        companyPriceCents: 400_000,
        totalDays: 5,
        courseMode: 'auto',
        lecturer: { role: 'lecturer' },
      }),
    ).toBe(200_000)

    // Native Intl.DateTimeFormat DST boundaries in Europe/Berlin
    expect(formatBerlinDate(new Date('2027-03-28T00:30:00Z'))).toBe('2027-03-28')
    expect(formatBerlinDate(new Date('2027-03-28T01:30:00Z'))).toBe('2027-03-28')
    expect(formatBerlinDate(new Date('2027-10-30T22:30:00Z'))).toBe('2027-10-31')
    expect(formatIsoDateRange('2027-05-10', '2027-05-10')).toBe('2027-05-10')
    expect(formatIsoDateRange('2027-05-10', '2027-05-12')).toBe('2027-05-10 – 2027-05-12')
    expect(resolveStatusTone('checked')).toBe('sky')
    expect(escapeHtml(`<a href="x">A&B's</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;A&amp;B&#39;s&lt;/a&gt;',
    )
  })

  test('approved cancel_course resets applicants & billing, and deleteCourse notifies substitutes', async () => {
    const { db, admin, company, companyActor, lec1, lec2 } = await setupWorld()
    const start = addBerlinDays(formatBerlinDate(), 20)
    const openCourse = createCourse(
      admin,
      {
        companyId: company.id,
        title: 'Apply Cancel Course',
        description: 'Has pending applicant and billed state',
        status: 'published',
        claimMode: 'apply',
        companyPriceCents: 300_000,
        sessions: [
          { startDate: start, endDate: start, startTime: '09:00', endTime: '17:00', label: 'S1' },
        ],
      },
      db,
    )
    applyForCourse(lec1, openCourse.id, { note: 'Interested' }, db)
    db.update(courses)
      .set({
        clientBillingStatus: 'paid',
        clientInvoicedAt: new Date().toISOString(),
        clientPaidAt: new Date().toISOString(),
      })
      .where(eq(courses.id, openCourse.id))
      .run()
    const cr = createChangeRequest(
      companyActor,
      { courseId: openCourse.id, requestType: 'cancel_course', reason: 'Budget cut' },
      db,
    )
    resolveChangeRequest(admin, cr.id, { decision: 'approve', resolutionNote: 'OK' }, db)

    const row = db.select().from(courses).where(eq(courses.id, openCourse.id)).get()!
    expect(row.status).toBe('cancelled')
    expect(row.clientBillingStatus).toBe('unbilled')
    expect(row.clientInvoicedAt).toBeNull()
    expect(row.clientPaidAt).toBeNull()
    const applicants = JSON.parse(row.applicantsJson) as Array<{ status: string }>
    expect(applicants.every((a) => a.status === 'rejected')).toBe(true)

    const subCourse = createCourse(
      admin,
      {
        companyId: company.id,
        lecturerId: lec1.id,
        title: 'Course With Substitute To Delete',
        description: 'Verify substitute receives delete mail',
        status: 'assigned',
        companyPriceCents: 350_000,
        sessions: [
          {
            startDate: addBerlinDays(start, 5),
            endDate: addBerlinDays(start, 5),
            startTime: '09:00',
            endTime: '17:00',
            label: 'D1',
          },
          {
            startDate: addBerlinDays(start, 6),
            endDate: addBerlinDays(start, 6),
            startTime: '09:00',
            endTime: '17:00',
            label: 'D2',
          },
        ],
      },
      db,
    )
    assignSessionSubstitute(
      admin,
      subCourse.id,
      { sessionIds: [subCourse.sessions[1]!.id], substituteLecturerId: lec2.id },
      db,
    )
    const beforeSubMails = emailJobsTo(db, lec2.email).length
    deleteCourse(admin, subCourse.id, db)
    const afterSubMails = emailJobsTo(db, lec2.email).slice(beforeSubMails)
    expect(
      afterSubMails.some(
        (m) =>
          m.subject.includes('Course With Substitute To Delete') ||
          m.text.includes(subCourse.courseCode),
      ),
    ).toBe(true)
  })

  test('lecturer import deactivation bumps sessionVersion and rejects pending applications', async () => {
    const { db, admin, company, lec1 } = await setupWorld()
    const start = addBerlinDays(formatBerlinDate(), 35)
    const applyCourse = createCourse(
      admin,
      {
        companyId: company.id,
        title: 'Pending App Course',
        description: 'Applicant gets deactivated by import',
        status: 'published',
        claimMode: 'apply',
        companyPriceCents: 250_000,
        sessions: [
          { startDate: start, endDate: start, startTime: '09:00', endTime: '17:00', label: 'S1' },
        ],
      },
      db,
    )
    applyForCourse(lec1, applyCourse.id, { note: 'Please pick me' }, db)
    const beforeVer = db.select().from(users).where(eq(users.id, lec1.id)).get()!.sessionVersion

    importEntityEnvelope(
      admin,
      {
        entity: 'lecturers',
        items: [
          {
            name: lec1.name,
            email: lec1.email,
            role: 'lecturer',
            canBookCourses: false,
            isActive: false,
          },
        ],
      },
      db,
    )

    const afterUser = db.select().from(users).where(eq(users.id, lec1.id)).get()!
    expect(afterUser.isActive).toBe(false)
    expect(afterUser.canBookCourses).toBe(false)
    expect(afterUser.sessionVersion).toBe(beforeVer + 1)
    const refreshedCourse = getCourseById(admin, applyCourse.id, db)
    expect(refreshedCourse.applicants?.every((a) => a.status === 'rejected')).toBe(true)
  })

  test('CSRF accepts comma-separated quoted SITE_DOMAIN & refreshCurrentActorSession keeps short TTL', async () => {
    const prevDomain = process.env.SITE_DOMAIN
    process.env.SITE_DOMAIN = '"cms.luminovia.org", "portal.luminovia.org"'
    try {
      const evCms = makeMockEvent({
        method: 'POST',
        url: '/api/courses',
        headers: { origin: 'https://cms.luminovia.org', host: '127.0.0.1:3000' },
      })
      const evPortal = makeMockEvent({
        method: 'POST',
        url: '/api/courses',
        headers: { origin: 'https://portal.luminovia.org', host: '127.0.0.1:3000' },
      })
      expect(() => csrfMiddleware(evCms)).not.toThrow()
      expect(() => csrfMiddleware(evPortal)).not.toThrow()
    } finally {
      if (prevDomain === undefined) delete process.env.SITE_DOMAIN
      else process.env.SITE_DOMAIN = prevDomain
    }

    const g = globalThis as Record<string, unknown>
    const prevGet = g.getUserSession
    const prevReplace = g.replaceUserSession
    let capturedConfig: { maxAge?: number } | undefined
    const sixHoursAgo = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString()
    g.getUserSession = async () => ({
      rememberMe: false,
      loggedInAt: sixHoursAgo,
      user: {
        id: 'u1',
        email: 'u1@lum.test',
        name: 'U1',
        role: 'lecturer',
        companyId: null,
        sessionVersion: 1,
      },
    })
    g.replaceUserSession = async (_ev: unknown, _data: unknown, cfg: { maxAge?: number }) => {
      capturedConfig = cfg
    }
    try {
      const ev = makeMockEvent({ method: 'PUT', url: '/api/profile' })
      await refreshCurrentActorSession(ev, {
        id: 'u1',
        email: 'u1@lum.test',
        name: 'U1 Updated',
        role: 'lecturer',
        companyId: null,
        isLecturer: true,
        canBookCourses: true,
        bio: '',
        avatarFileId: null,
        sessionVersion: 1,
      })
      expect(capturedConfig?.maxAge).toBeDefined()
      expect(capturedConfig!.maxAge!).toBeGreaterThan(5 * 60 * 60)
      expect(capturedConfig!.maxAge!).toBeLessThan(7 * 60 * 60)
    } finally {
      if (prevGet === undefined) delete g.getUserSession
      else g.getUserSession = prevGet
      if (prevReplace === undefined) delete g.replaceUserSession
      else g.replaceUserSession = prevReplace
    }
  })
})
