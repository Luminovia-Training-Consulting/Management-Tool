import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DaoError, listAuditLogs } from '../../server/dao/audit.dao'
import type { SessionActor } from '../../server/dao/audit.dao'
import { createCourse } from '../../server/dao/courses.dao'
import {
  createFileRecord,
  deleteFileRecord,
  getFileRecordById,
  listFiles,
} from '../../server/dao/files.dao'
import {
  createInvoice,
  createRating,
  deleteRating,
  getFinanceSummary,
  listInvoices,
  listRatings,
  updateInvoiceStatus,
} from '../../server/dao/finance.dao'
import type {
  AdminFinanceSummaryDto,
  CompanyFinanceSummaryDto,
  LecturerFinanceSummaryDto,
} from '../../server/dao/finance.dao'
import { syncDatabaseSchema } from '../../server/dao/schema-sync.dao'
import {
  createTicket,
  deleteWikiArticle,
  getTicketById,
  getWikiArticleBySlug,
  listTickets,
  listWikiArticles,
  replyToTicket,
  updateTicketStatus,
  upsertWikiArticle,
} from '../../server/dao/support.dao'
import { createCompany, createUser, getLecturerDetail, listJobs } from '../../server/dao/users.dao'
import { createDbClient } from '../../server/db/client'

const tempDirs: string[] = []
const DUMMY_HASH = '$argon2id$v=19$m=65536,t=2,p=1$dummy$dummyhashvalue'

async function setupTestWorld() {
  const dir = mkdtempSync(join(tmpdir(), 'luminovia-ffs-test-'))
  tempDirs.push(dir)
  const client = createDbClient(join(dir, 'test.db'))
  await syncDatabaseSchema(client.db)

  const bootstrapAdmin: SessionActor = {
    id: 'bootstrap-admin',
    email: 'bootstrap@luminovia.test',
    name: 'Bootstrap Admin',
    role: 'admin',
    companyId: null,
  }

  const adminRow = createUser(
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
    id: adminRow.id,
    email: adminRow.email,
    name: adminRow.name,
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
      labelTone: 'amber',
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

  const lec1Row = createUser(
    admin,
    {
      email: 'leo@lecturer.test',
      name: 'Leo Lecturer',
      role: 'lecturer',
      password: 'Password123!',
      payoutMode: 'percent',
      payoutValue: 6000, // 60%
    },
    DUMMY_HASH,
    client.db,
  )
  const lec1: SessionActor = {
    id: lec1Row.id,
    email: lec1Row.email,
    name: lec1Row.name,
    role: 'lecturer',
    companyId: null,
  }

  const lec2Row = createUser(
    admin,
    {
      email: 'nina@lecturer.test',
      name: 'Nina Lecturer',
      role: 'lecturer',
      password: 'Password123!',
      payoutMode: 'fixed',
      payoutValue: 150000,
    },
    DUMMY_HASH,
    client.db,
  )
  const lec2: SessionActor = {
    id: lec2Row.id,
    email: lec2Row.email,
    name: lec2Row.name,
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
    lec1,
    lec2,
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

function emails(db: Awaited<ReturnType<typeof setupTestWorld>>['db'], subjectContains?: string) {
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

describe('file metadata RBAC', () => {
  test('enforces access control for cv, qualification, invoice, and material files', async () => {
    const w = await setupTestWorld()
    try {
      const courseA = createCourse(
        w.admin,
        {
          companyId: w.companyA.id,
          lecturerId: w.lec1.id,
          title: 'Course For Materials',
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
              startDate: '2027-04-01',
              endDate: '2027-04-02',
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )

      const cv = createFileRecord(
        w.lec1,
        {
          category: 'cv',
          label: 'CV 2027',
          originalName: 'leo-cv.pdf',
          storedName: 'stored-cv.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 12345,
        },
        w.db,
      )
      const qual = createFileRecord(
        w.lec1,
        {
          category: 'qualification',
          label: 'AWS Cert',
          originalName: 'aws-cert.pdf',
          storedName: 'stored-aws.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 22222,
        },
        w.db,
      )
      const inv = createFileRecord(
        w.lec1,
        {
          category: 'invoice',
          label: 'INV-001',
          originalName: 'inv-001.pdf',
          storedName: 'stored-inv.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 9999,
        },
        w.db,
      )
      const matA = createFileRecord(
        w.companyActorA,
        {
          courseId: courseA.id,
          category: 'material',
          label: 'Slides',
          originalName: 'slides.pdf',
          storedName: 'stored-slides.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 55555,
        },
        w.db,
      )

      // Company cannot upload non-material files
      expectDaoError(
        () =>
          createFileRecord(
            w.companyActorA,
            {
              category: 'invoice',
              originalName: 'bad.pdf',
              storedName: 'bad.pdf',
              mimeType: 'application/pdf',
              sizeBytes: 10,
            },
            w.db,
          ),
        403,
        'FORBIDDEN',
      )

      // Owner lecturer sees own files + assigned course material
      expect(
        listFiles(w.lec1, undefined, w.db)
          .map((f) => f.id)
          .sort(),
      ).toEqual([cv.id, qual.id, inv.id, matA.id].sort())
      expect(getFileRecordById(w.lec1, inv.id, w.db).id).toBe(inv.id)

      // Company A sees lecturer cv & qualification + own material, gets 403 on invoice
      expect(getFileRecordById(w.companyActorA, cv.id, w.db).id).toBe(cv.id)
      expect(getFileRecordById(w.companyActorA, qual.id, w.db).id).toBe(qual.id)
      expectDaoError(() => getFileRecordById(w.companyActorA, inv.id, w.db), 403, 'FORBIDDEN')
      expect(
        listFiles(w.companyActorA, undefined, w.db)
          .map((f) => f.id)
          .sort(),
      ).toEqual([cv.id, qual.id, matA.id].sort())

      // Lecturer detail for company excludes invoice files
      const companyLecDetail = getLecturerDetail(w.companyActorA, w.lec1.id, w.db)
      expect(companyLecDetail.files.map((f) => f.id).sort()).toEqual([cv.id, qual.id].sort())

      // Company B gets 403 on Acme's course material and lecturer invoice
      expectDaoError(() => getFileRecordById(w.companyActorB, matA.id, w.db), 403, 'FORBIDDEN')
      expectDaoError(() => getFileRecordById(w.companyActorB, inv.id, w.db), 403, 'FORBIDDEN')

      // Another lecturer gets 403 on lec1's cv, qualification, invoice, and unassigned course material
      expectDaoError(() => getFileRecordById(w.lec2, cv.id, w.db), 403, 'FORBIDDEN')
      expectDaoError(() => getFileRecordById(w.lec2, qual.id, w.db), 403, 'FORBIDDEN')
      expectDaoError(() => getFileRecordById(w.lec2, inv.id, w.db), 403, 'FORBIDDEN')
      expectDaoError(() => getFileRecordById(w.lec2, matA.id, w.db), 403, 'FORBIDDEN')
      expectDaoError(() => deleteFileRecord(w.lec2, cv.id, w.db), 403, 'FORBIDDEN')

      // Owner deletes own qualification; admin views & deletes all remaining files
      expect(deleteFileRecord(w.lec1, qual.id, w.db).id).toBe(qual.id)
      expect(
        listFiles(w.admin, undefined, w.db)
          .map((f) => f.id)
          .sort(),
      ).toEqual([cv.id, inv.id, matA.id].sort())
      expect(deleteFileRecord(w.admin, inv.id, w.db).id).toBe(inv.id)
      expect(deleteFileRecord(w.admin, cv.id, w.db).id).toBe(cv.id)
      expect(deleteFileRecord(w.admin, matA.id, w.db).id).toBe(matA.id)
      expect(listFiles(w.admin, undefined, w.db)).toHaveLength(0)
    } finally {
      w.client.close()
    }
  })
})

describe('invoices, ratings & finance summary aggregations', () => {
  test('invoice lifecycle enforces role isolation, records paid metadata, emails lecturer & logs audit', async () => {
    const w = await setupTestWorld()
    try {
      const course = createCourse(
        w.admin,
        {
          companyId: w.companyA.id,
          lecturerId: w.lec1.id,
          title: 'Invoiceable Course',
          description: 'Desc',
          status: 'completed',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 400000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          sessions: [
            {
              startDate: '2027-02-10',
              endDate: '2027-02-11',
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )

      const inv = createInvoice(
        w.lec1,
        {
          invoiceNumber: 'RE-2027-001',
          courseId: course.id,
          amountCents: 240000,
          notes: 'Bank transfer requested',
        },
        undefined,
        w.db,
      )
      expect(inv.status).toBe('open')
      expect(inv.paidAt).toBeNull()
      expect(inv.paidByUserId).toBeNull()
      expect(emails(w.db, 'Neue Rechnung eingereicht').map((e) => e.to)).toContain(w.admin.email)

      // Company cannot list or create lecturer invoices (403 FORBIDDEN)
      expectDaoError(() => listInvoices(w.companyActorA, w.db), 403, 'FORBIDDEN')
      expectDaoError(
        () =>
          createInvoice(
            w.companyActorA,
            { invoiceNumber: 'BAD-1', amountCents: 1000, notes: '' },
            undefined,
            w.db,
          ),
        403,
        'FORBIDDEN',
      )

      // Other lecturer sees zero invoices
      expect(listInvoices(w.lec2, w.db)).toHaveLength(0)

      // Non-admin cannot mark paid
      expectDaoError(
        () => updateInvoiceStatus(w.lec1, inv.id, { status: 'paid' }, w.db),
        403,
        'FORBIDDEN',
      )

      const paid = updateInvoiceStatus(
        w.admin,
        inv.id,
        { status: 'paid', notes: 'Paid via SEPA' },
        w.db,
      )
      expect(paid.status).toBe('paid')
      expect(paid.paidAt).not.toBeNull()
      expect(paid.paidByUserId).toBe(w.admin.id)
      expect(paid.notes).toBe('Paid via SEPA')

      expect(emails(w.db, 'Rechnungsstatus aktualisiert').map((e) => e.to)).toContain(w.lec1.email)
      expect(
        listAuditLogs(w.admin, 50, w.db).some(
          (l) => l.action === 'invoice.status_updated' && l.entityId === inv.id,
        ),
      ).toBe(true)
    } finally {
      w.client.close()
    }
  })

  test('ratings workflow enforces ownership & queues lecturer notification email', async () => {
    const w = await setupTestWorld()
    try {
      const courseA = createCourse(
        w.admin,
        {
          companyId: w.companyA.id,
          lecturerId: w.lec1.id,
          title: 'Rated Course',
          description: 'Desc',
          status: 'completed',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 200000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          sessions: [
            {
              startDate: '2027-03-01',
              endDate: '2027-03-01',
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )

      // Lecturer cannot create ratings
      expectDaoError(
        () => createRating(w.lec1, { lecturerId: w.lec2.id, stars: 5, comment: 'Nope' }, w.db),
        403,
        'FORBIDDEN',
      )

      const ratingA = createRating(
        w.companyActorA,
        { lecturerId: w.lec1.id, courseId: courseA.id, stars: 5, comment: 'Outstanding!' },
        w.db,
      )
      expect(ratingA.stars).toBe(5)
      expect(emails(w.db, 'Neue Bewertung erhalten').map((e) => e.to)).toContain(w.lec1.email)

      // Lecturer views own ratings; lec2 sees none; companyB sees none
      expect(listRatings(w.lec1, undefined, w.db)).toHaveLength(1)
      expect(listRatings(w.lec2, undefined, w.db)).toHaveLength(0)
      expect(listRatings(w.companyActorB, undefined, w.db)).toHaveLength(0)

      // Company B cannot delete Company A's rating or rate Company A's course
      expectDaoError(() => deleteRating(w.companyActorB, ratingA.id, w.db), 403, 'FORBIDDEN')
      expectDaoError(
        () =>
          createRating(
            w.companyActorB,
            { lecturerId: w.lec1.id, courseId: courseA.id, stars: 2, comment: 'Cross-tenant' },
            w.db,
          ),
        403,
        'FORBIDDEN',
      )

      // Company A can delete own rating
      expect(deleteRating(w.companyActorA, ratingA.id, w.db)).toEqual({
        deleted: true,
        id: ratingA.id,
      })

      // Admin creates and deletes any rating
      const ratingAdmin = createRating(
        w.companyActorB,
        { lecturerId: w.lec2.id, stars: 4, comment: 'Solid delivery' },
        w.db,
      )
      expect(deleteRating(w.admin, ratingAdmin.id, w.db)).toEqual({
        deleted: true,
        id: ratingAdmin.id,
      })
    } finally {
      w.client.close()
    }
  })

  test('getFinanceSummary returns role-appropriate aggregations without cross-role leakage', async () => {
    const w = await setupTestWorld()
    try {
      const c1 = createCourse(
        w.admin,
        {
          companyId: w.companyA.id,
          lecturerId: w.lec1.id,
          title: 'Course 1',
          description: 'Desc',
          status: 'completed',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 400000,
          lecturerPayoutMode: 'auto', // 60% -> 240000 fee, 160000 profit
          internalNotes: '',
          sessions: [
            {
              startDate: '2027-03-10',
              endDate: '2027-03-11',
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ], // 2 days
          saveAsTemplate: false,
        },
        w.db,
      )
      createCourse(
        w.admin,
        {
          companyId: w.companyB.id,
          lecturerId: w.lec2.id,
          title: 'Course 2',
          description: 'Desc',
          status: 'assigned',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 300000,
          lecturerPayoutMode: 'auto', // fixed 150000 fee, 150000 profit
          internalNotes: '',
          sessions: [
            {
              startDate: '2027-04-01',
              endDate: '2027-04-03',
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ], // 3 days
          saveAsTemplate: false,
        },
        w.db,
      )

      const invPaid = createInvoice(
        w.lec1,
        { invoiceNumber: 'INV-P1', courseId: c1.id, amountCents: 240000, notes: '' },
        undefined,
        w.db,
      )
      updateInvoiceStatus(w.admin, invPaid.id, { status: 'paid' }, w.db)
      createInvoice(
        w.lec2,
        { invoiceNumber: 'INV-O1', amountCents: 150000, notes: '' },
        undefined,
        w.db,
      )

      createRating(
        w.companyActorA,
        { lecturerId: w.lec1.id, courseId: c1.id, stars: 5, comment: 'Great' },
        w.db,
      )
      createRating(w.companyActorA, { lecturerId: w.lec1.id, stars: 4, comment: 'Good' }, w.db)

      const adminSummary = getFinanceSummary(w.admin, undefined, w.db) as AdminFinanceSummaryDto
      expect(adminSummary.role).toBe('admin')
      expect(adminSummary.totalRevenueCents).toBe(700000)
      expect(adminSummary.totalLecturerFeesCents).toBe(390000)
      expect(adminSummary.totalProfitCents).toBe(310000)
      expect(adminSummary.paidInvoicesCents).toBe(240000)
      expect(adminSummary.openInvoicesCents).toBe(150000)
      expect(adminSummary.openInvoicesCount).toBe(1)
      expect(adminSummary.avgRating).toBe(4.5)
      expect(adminSummary.perLecturer).toHaveLength(2)
      expect(adminSummary.perCompany).toHaveLength(2)
      expect(adminSummary.monthlySeries).toHaveLength(12)

      const lecSummary = getFinanceSummary(w.lec1, undefined, w.db) as LecturerFinanceSummaryDto
      expect(lecSummary.role).toBe('lecturer')
      expect(lecSummary.totalEarnedCents).toBe(240000)
      expect(lecSummary.paidCents).toBe(240000)
      expect(lecSummary.openInvoicesCents).toBe(0)
      expect(lecSummary.taughtDays).toBe(2)
      expect(lecSummary.utilizationPercent).toBeGreaterThan(0)
      expect(lecSummary.avgRating).toBe(4.5)
      expect('totalRevenueCents' in lecSummary).toBe(false)
      expect('totalProfitCents' in lecSummary).toBe(false)

      const compSummary = getFinanceSummary(
        w.companyActorA,
        undefined,
        w.db,
      ) as CompanyFinanceSummaryDto
      expect(compSummary.role).toBe('company')
      expect(compSummary.totalSpendCents).toBe(400000)
      expect(compSummary.totalCourses).toBe(1)
      expect(compSummary.avgRating).toBe(4.5)
      expect(compSummary.perLecturer).toHaveLength(1)
      expect(compSummary.perLecturer[0]?.lecturerId).toBe(w.lec1.id)
      expect('totalLecturerFeesCents' in compSummary).toBe(false)
      expect('totalProfitCents' in compSummary).toBe(false)
    } finally {
      w.client.close()
    }
  })
})

describe('support tickets, bilingual wiki & audit log RBAC', () => {
  test('ticket creation, threaded replies, status transitions, and email queuing', async () => {
    const w = await setupTestWorld()
    try {
      const ticket = createTicket(
        w.lec1,
        {
          subject: 'Need VPN credentials',
          category: 'course',
          priority: 'high',
          body: 'Please share VPN login details before Monday.',
        },
        w.db,
      )
      expect(ticket.ticketCode).toMatch(/^SUP-2027-\d{4}$/)
      expect(ticket.status).toBe('open')
      expect(ticket.messageCount).toBe(1)
      expect(emails(w.db, 'Neues Ticket').map((e) => e.to)).toContain(w.admin.email)

      // Other non-admin cannot view or reply
      expectDaoError(() => getTicketById(w.lec2, ticket.id, w.db), 403, 'FORBIDDEN')
      expectDaoError(
        () => replyToTicket(w.companyActorA, ticket.id, { body: 'Intrude' }, w.db),
        403,
        'FORBIDDEN',
      )
      expect(listTickets(w.lec2, w.db)).toHaveLength(0)

      // Admin reply advances open -> in_progress and emails author
      const afterAdminReply = replyToTicket(
        w.admin,
        ticket.id,
        { body: 'Credentials have been sent.' },
        w.db,
      )
      expect(afterAdminReply.status).toBe('in_progress')
      expect(afterAdminReply.messageCount).toBe(2)
      expect(afterAdminReply.messages).toHaveLength(2)
      expect(emails(w.db, 'Antwort auf Ticket').map((e) => e.to)).toContain(w.lec1.email)

      // Author reply emails admin
      const afterAuthorReply = replyToTicket(w.lec1, ticket.id, { body: 'Thanks, received!' }, w.db)
      expect(afterAuthorReply.messageCount).toBe(3)
      expect(emails(w.db, 'Rückmeldung zu Ticket').map((e) => e.to)).toContain(w.admin.email)

      // Author cannot set status back to open/in_progress, but can resolve
      expectDaoError(
        () => updateTicketStatus(w.lec1, ticket.id, { status: 'open' }, w.db),
        403,
        'FORBIDDEN',
      )
      const resolved = updateTicketStatus(w.lec1, ticket.id, { status: 'resolved' }, w.db)
      expect(resolved.status).toBe('resolved')

      const closed = updateTicketStatus(w.admin, ticket.id, { status: 'closed' }, w.db)
      expect(closed.status).toBe('closed')
      expect(emails(w.db, 'Status: closed').map((e) => e.to)).toContain(w.lec1.email)
    } finally {
      w.client.close()
    }
  })

  test('bilingual wiki article upsert, list, filter, slug lookup & delete', async () => {
    const w = await setupTestWorld()
    try {
      // Non-admin cannot upsert or delete
      expectDaoError(
        () =>
          upsertWikiArticle(
            w.lec1,
            {
              slug: 'forbidden-doc',
              category: 'workflow',
              tone: 'blue',
              titleDe: 'Verboten',
              titleEn: 'Forbidden',
              summaryDe: 'S',
              summaryEn: 'S',
              bodyDe: 'B',
              bodyEn: 'B',
              sortOrder: 1,
            },
            w.db,
          ),
        403,
        'FORBIDDEN',
      )

      const created = upsertWikiArticle(
        w.admin,
        {
          slug: 'job-board-guide',
          category: 'lecturers',
          tone: 'emerald',
          titleDe: 'Job Board Leitfaden',
          titleEn: 'Job Board Guide',
          summaryDe: 'So übernehmen Sie Kurse.',
          summaryEn: 'How to claim courses.',
          bodyDe: 'Ausführliche DE Anleitung',
          bodyEn: 'Detailed EN guide',
          sortOrder: 10,
        },
        w.db,
      )
      expect(created.slug).toBe('job-board-guide')

      // Upsert updates existing slug in place
      const updated = upsertWikiArticle(
        w.admin,
        {
          slug: 'job-board-guide',
          category: 'lecturers',
          tone: 'blue',
          titleDe: 'Job Board Leitfaden v2',
          titleEn: 'Job Board Guide v2',
          summaryDe: 'Aktualisiert',
          summaryEn: 'Updated',
          bodyDe: 'Neu DE',
          bodyEn: 'New EN',
          sortOrder: 5,
        },
        w.db,
      )
      expect(updated.id).toBe(created.id)
      expect(updated.titleEn).toBe('Job Board Guide v2')

      expect(listWikiArticles(undefined, w.db)).toHaveLength(1)
      expect(listWikiArticles('billing', w.db)).toHaveLength(0)
      expect(listWikiArticles('lecturers', w.db)).toHaveLength(1)
      expect(getWikiArticleBySlug('job-board-guide', w.db).titleDe).toBe('Job Board Leitfaden v2')

      expectDaoError(() => deleteWikiArticle(w.companyActorA, created.id, w.db), 403, 'FORBIDDEN')
      expect(deleteWikiArticle(w.admin, 'job-board-guide', w.db)).toEqual({
        deleted: true,
        id: created.id,
      })
      expectDaoError(() => getWikiArticleBySlug('job-board-guide', w.db), 404, 'WIKI_NOT_FOUND')
    } finally {
      w.client.close()
    }
  })

  test('audit log records mutations and listAuditLogs denies non-admins with 403', async () => {
    const w = await setupTestWorld()
    try {
      createTicket(
        w.lec1,
        {
          subject: 'Audit test ticket',
          category: 'technical',
          priority: 'normal',
          body: 'Checking audit entry creation.',
        },
        w.db,
      )

      const logs = listAuditLogs(w.admin, 50, w.db)
      expect(logs.some((l) => l.action === 'ticket.created')).toBe(true)

      expectDaoError(() => listAuditLogs(w.lec1, 50, w.db), 403, 'FORBIDDEN')
      expectDaoError(() => listAuditLogs(w.companyActorA, 50, w.db), 403, 'FORBIDDEN')
    } finally {
      w.client.close()
    }
  })
})
