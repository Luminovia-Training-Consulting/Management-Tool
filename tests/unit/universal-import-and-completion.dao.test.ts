import { afterEach, describe, expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { DaoError, listAuditLogs } from '../../server/dao/audit.dao'
import type { SessionActor } from '../../server/dao/audit.dao'
import { createCompany, listCompanies } from '../../server/dao/companies.dao'
import { completeCourse, createCourse, listCourses } from '../../server/dao/courses.dao'
import { createFileRecord } from '../../server/dao/files.dao'
import { createInvoice, listInvoices, updateInvoiceStatus } from '../../server/dao/finance.dao'
import { createRating, deleteRating, listRatings } from '../../server/dao/ratings.dao'
import { exportEntityData } from '../../server/dao/import-export.dao'
import { importEntityEnvelope } from '../../server/dao/universal-import.dao'
import { syncDatabaseSchema } from '../../server/dao/schema-sync.dao'
import {
  createTicket,
  getTicketById,
  listTickets,
  listWikiArticles,
  replyToTicket,
  upsertWikiArticle,
} from '../../server/dao/support.dao'
import { createTemplate, listTemplates } from '../../server/dao/templates.dao'
import { listJobs } from '../../server/dao/jobs.dao'
import { createUser } from '../../server/dao/users.dao'
import { createDbClient } from '../../server/db/client'
import type { DbClient } from '../../server/db/client'
import { users } from '../../server/db/schema'

const openClients: DbClient[] = []
const DUMMY_HASH = '$argon2id$v=19$m=65536,t=2,p=1$dummy$dummyhashvalue'

async function createIsolatedDb() {
  const client = createDbClient(':memory:')
  openClients.push(client)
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

  return { client, db: client.db, admin }
}

async function setupTestWorld() {
  const { client, db, admin } = await createIsolatedDb()

  const inactiveAdminRow = createUser(
    admin,
    {
      email: 'inactive-admin@luminovia.test',
      name: 'Inactive Admin',
      role: 'admin',
      password: 'Password123!',
    },
    DUMMY_HASH,
    db,
  )
  db.update(users).set({ isActive: false }).where(eq(users.id, inactiveAdminRow.id)).run()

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
    db,
  )
  const companyB = createCompany(
    admin,
    {
      code: 'BETA',
      name: 'Beta AG',
      labelTone: 'peach',
      contactPerson: 'Bernd Beta',
      contactEmail: 'bernd@beta.test',
      phone: '+49 40 2000',
      defaultHasCredentials: false,
    },
    db,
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
    db,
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
    db,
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
      payoutValue: 6000,
    },
    DUMMY_HASH,
    db,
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
    db,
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
    db,
    admin,
    inactiveAdminEmail: inactiveAdminRow.email,
    companyA,
    companyB,
    companyActorA,
    companyActorB,
    lec1,
    lec2,
  }
}

async function createSeededWorldA() {
  const world = await setupTestWorld()
  const { db, admin, companyA, companyActorA, lec1 } = world

  const wiki = upsertWikiArticle(
    admin,
    {
      slug: 'import-export-guide',
      category: 'import_export',
      tone: 'mint',
      titleDe: 'Import & Export Leitfaden',
      titleEn: 'Import & Export Guide',
      summaryDe: 'So funktioniert das luminovia.v1 Format.',
      summaryEn: 'How the luminovia.v1 envelope works.',
      bodyDe: 'Alle Entitäten lassen sich sicher als JSON exportieren und importieren.',
      bodyEn: 'All entities can be safely exported and imported as JSON.',
      sortOrder: 10,
    },
    undefined,
    db,
  )

  const template = createTemplate(
    admin,
    {
      companyId: companyA.id,
      title: 'TypeScript Bootcamp Template',
      description: 'Reusable TypeScript and Nuxt 4 training blueprint.',
      requiresExam: true,
      requiresCertification: true,
      accessType: 'meeting_link',
      credentialsProvided: false,
      meetingLink: 'https://meet.luminovia.example/ts-template',
      companyPriceCents: 350000,
      lecturerPayoutOverrideMode: 'fixed',
      lecturerPayoutOverrideValue: 190000,
      defaultSessions: [
        {
          startDate: '2027-07-01',
          endDate: '2027-07-02',
          startTime: '09:00',
          endTime: '16:30',
          label: 'Day 1 & 2',
        },
      ],
      internalNotes: 'Admin-only template note',
    },
    db,
  )

  const draftCourse = createCourse(
    admin,
    {
      courseCode: 'KRS-2027-0101',
      companyId: companyA.id,
      title: 'Draft Security Workshop',
      description: 'Draft course for export roundtrip.',
      status: 'draft',
      requiresExam: false,
      requiresCertification: false,
      accessType: 'company_credentials',
      credentialsProvided: true,
      companyPriceCents: 200000,
      lecturerPayoutMode: 'auto',
      internalNotes: 'Draft internal note',
      sessions: [
        {
          startDate: '2027-05-03',
          endDate: '2027-05-04',
          startTime: '09:00',
          endTime: '17:00',
          label: 'Core',
        },
      ],
      saveAsTemplate: false,
    },
    db,
  )

  const publishedCourse = createCourse(
    admin,
    {
      courseCode: 'KRS-2027-0102',
      companyId: companyA.id,
      title: 'Published Cloud Lab',
      description: 'Open job board course for export roundtrip.',
      status: 'published',
      requiresExam: true,
      requiresCertification: false,
      accessType: 'meeting_link',
      credentialsProvided: false,
      meetingLink: 'https://meet.luminovia.example/cloud-lab',
      companyPriceCents: 300000,
      lecturerPayoutMode: 'percent',
      lecturerPayoutValue: 5500,
      internalNotes: 'Published internal note',
      sessions: [
        {
          startDate: '2027-05-10',
          endDate: '2027-05-11',
          startTime: '09:00',
          endTime: '17:00',
          label: 'Cloud Days',
        },
      ],
      saveAsTemplate: false,
    },
    db,
  )

  const assignedCourse = createCourse(
    admin,
    {
      courseCode: 'KRS-2027-0103',
      companyId: companyA.id,
      lecturerId: lec1.id,
      title: 'Assigned SQLite Deep Dive',
      description: 'Assigned course for export roundtrip.',
      status: 'assigned',
      requiresExam: true,
      requiresCertification: true,
      accessType: 'company_credentials',
      credentialsProvided: true,
      companyPriceCents: 400000,
      lecturerPayoutMode: 'auto',
      internalNotes: 'Assigned internal note',
      sessions: [
        {
          startDate: '2027-05-17',
          endDate: '2027-05-18',
          startTime: '09:00',
          endTime: '17:00',
          label: 'Deep Dive',
        },
      ],
      saveAsTemplate: false,
    },
    db,
  )

  const fileRecord = createFileRecord(
    lec1,
    {
      category: 'invoice',
      label: 'Invoice PDF',
      originalName: 'inv-2027-001.pdf',
      storedName: 'stored-inv-2027-001.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 2048,
      courseId: assignedCourse.id,
    },
    db,
  )

  const openInvoice = createInvoice(
    lec1,
    {
      invoiceNumber: 'RE-2027-001',
      courseId: assignedCourse.id,
      fileId: fileRecord.id,
      amountCents: 240000,
      notes: 'SQLite workshop fee',
    },
    undefined,
    db,
  )
  const invoice = updateInvoiceStatus(
    admin,
    openInvoice.id,
    {
      status: 'paid',
      notes: 'Settled via SEPA',
    },
    db,
  )

  const rating = createRating(
    companyActorA,
    {
      lecturerId: lec1.id,
      courseId: assignedCourse.id,
      stars: 5,
      comment: 'Crystal clear explanations and pacing.',
    },
    db,
  )

  const ticket = createTicket(
    companyActorA,
    {
      subject: 'Meeting room credentials question',
      category: 'technical',
      priority: 'high',
      body: 'Could you confirm when participant logins are sent?',
    },
    db,
  )
  replyToTicket(admin, ticket.id, { body: 'Credentials go out 48 hours before session start.' }, db)
  replyToTicket(companyActorA, ticket.id, { body: 'Thank you, confirmed.' }, db)
  const ticketWithMessages = getTicketById(admin, ticket.id, db)

  return {
    ...world,
    wiki,
    template,
    draftCourse,
    publishedCourse,
    assignedCourse,
    fileRecord,
    invoice,
    rating,
    ticket: ticketWithMessages,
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

function emailJobs(
  db: Awaited<ReturnType<typeof createIsolatedDb>>['db'],
  subjectContains?: string,
) {
  return listJobs(200, db)
    .filter((job) => job.type === 'email:send')
    .map((job) => job.payload as { to: string; subject: string; text: string })
    .filter((payload) => !subjectContains || payload.subject.includes(subjectContains))
}

function createAssignedCourse(
  world: Awaited<ReturnType<typeof setupTestWorld>>,
  overrides: Partial<Parameters<typeof createCourse>[1]> = {},
) {
  return createCourse(
    world.admin,
    {
      companyId: world.companyA.id,
      lecturerId: world.lec1.id,
      title: 'Production Observability',
      description: 'Monitoring, logging, and tracing.',
      status: 'assigned',
      requiresExam: false,
      requiresCertification: false,
      accessType: 'company_credentials',
      credentialsProvided: true,
      companyPriceCents: 300000,
      lecturerPayoutMode: 'auto',
      internalNotes: 'Confidential margin note',
      sessions: [
        {
          startDate: '2027-06-01',
          endDate: '2027-06-02',
          startTime: '09:00',
          endTime: '17:00',
          label: 'Sessions 1-2',
        },
      ],
      saveAsTemplate: false,
      ...overrides,
    },
    world.db,
  )
}

afterEach(() => {
  while (openClients.length > 0) {
    const client = openClients.pop()
    client?.close()
  }
})

describe('completeCourse', () => {
  test('assigned lecturer can complete their assigned course with role stripping, audit log, and emails', async () => {
    const world = await setupTestWorld()
    const course = createAssignedCourse(world)

    const completed = completeCourse(world.lec1, course.id, world.db)

    expect(completed.status).toBe('completed')
    expect(completed.lecturerFeeCents).toBe(180000)
    expect('companyPriceCents' in completed).toBe(false)
    expect('marginCents' in completed).toBe(false)
    expect('internalNotes' in completed).toBe(false)
    expect('lecturerPayoutMode' in completed).toBe(false)
    expect('lecturerPayoutValue' in completed).toBe(false)

    const logs = listAuditLogs(world.admin, 50, world.db)
    const completedLog = logs.find(
      (log) => log.action === 'course.completed' && log.entityId === course.id,
    )
    expect(completedLog).toBeDefined()
    expect(completedLog?.actorUserId).toBe(world.lec1.id)
    expect(completedLog?.details).toMatchObject({
      previousStatus: 'assigned',
      nextStatus: 'completed',
      completedBy: 'lecturer',
    })

    const recipients = emailJobs(world.db, 'Kurs abgeschlossen').map((e) => e.to)
    expect(recipients).toContain(world.companyA.contactEmail)
    expect(recipients).toContain(world.admin.email)
    expect(recipients).not.toContain(world.inactiveAdminEmail)
  })

  test('owning company can complete its assigned course with lecturer fee and margin stripped', async () => {
    const world = await setupTestWorld()
    const course = createAssignedCourse(world)

    const completed = completeCourse(world.companyActorA, course.id, world.db)

    expect(completed.status).toBe('completed')
    expect(completed.companyPriceCents).toBe(300000)
    expect('lecturerFeeCents' in completed).toBe(false)
    expect('marginCents' in completed).toBe(false)
    expect('internalNotes' in completed).toBe(false)
    expect('lecturerPayoutMode' in completed).toBe(false)
    expect('lecturerPayoutValue' in completed).toBe(false)
  })

  test('admin can complete any assigned course and receives all financial fields', async () => {
    const world = await setupTestWorld()
    const course = createAssignedCourse(world, { companyId: world.companyB.id })

    const completed = completeCourse(world.admin, course.id, world.db)

    expect(completed.status).toBe('completed')
    expect(completed.companyPriceCents).toBe(300000)
    expect(completed.lecturerFeeCents).toBe(180000)
    expect(completed.marginCents).toBe(120000)
    expect(completed.internalNotes).toBe('Confidential margin note')
  })

  test('rejects unassigned lecturer and other company with 403 FORBIDDEN', async () => {
    const world = await setupTestWorld()
    const course = createAssignedCourse(world)

    expectDaoError(() => completeCourse(world.lec2, course.id, world.db), 403, 'FORBIDDEN')
    expectDaoError(() => completeCourse(world.companyActorB, course.id, world.db), 403, 'FORBIDDEN')
  })

  test('rejects draft, published, and already completed courses with 409 INVALID_STATUS', async () => {
    const world = await setupTestWorld()
    const draftCourse = createAssignedCourse(world, { status: 'draft', lecturerId: null })
    const publishedCourse = createAssignedCourse(world, { status: 'published', lecturerId: null })
    const assignedCourse = createAssignedCourse(world)

    expectDaoError(
      () => completeCourse(world.admin, draftCourse.id, world.db),
      409,
      'INVALID_STATUS',
    )
    expectDaoError(
      () => completeCourse(world.admin, publishedCourse.id, world.db),
      409,
      'INVALID_STATUS',
    )

    completeCourse(world.admin, assignedCourse.id, world.db)
    expectDaoError(
      () => completeCourse(world.admin, assignedCourse.id, world.db),
      409,
      'INVALID_STATUS',
    )
  })
})

describe('listRatings cross-company redaction', () => {
  test('redacts other companies ratings when filtering by lecturerId and isolates default list view', async () => {
    const world = await setupTestWorld()
    const courseA = createAssignedCourse(world, {
      companyId: world.companyA.id,
      lecturerId: world.lec1.id,
      sessions: [
        {
          startDate: '2027-06-01',
          endDate: '2027-06-01',
          startTime: '09:00',
          endTime: '17:00',
          label: 'A',
        },
      ],
    })
    const courseB = createAssignedCourse(world, {
      companyId: world.companyB.id,
      lecturerId: world.lec1.id,
      sessions: [
        {
          startDate: '2027-06-08',
          endDate: '2027-06-08',
          startTime: '09:00',
          endTime: '17:00',
          label: 'B',
        },
      ],
    })

    const ratingA = createRating(
      world.companyActorA,
      {
        lecturerId: world.lec1.id,
        courseId: courseA.id,
        stars: 5,
        comment: 'Outstanding workshop for Company A.',
      },
      world.db,
    )
    const ratingB = createRating(
      world.companyActorB,
      {
        lecturerId: world.lec1.id,
        courseId: courseB.id,
        stars: 4,
        comment: 'Solid session for Company B.',
      },
      world.db,
    )

    // Without lecturerId: Company B sees ONLY its own ratings
    const compBOwn = listRatings(world.companyActorB, undefined, world.db)
    expect(compBOwn).toHaveLength(1)
    expect(compBOwn[0]?.id).toBe(ratingB.id)
    expect(compBOwn.find((r) => r.id === ratingA.id)).toBeUndefined()

    // With lecturerId: Company B sees all ratings for lec1 with Company A redacted
    const compBForLec1 = listRatings(world.companyActorB, world.lec1.id, world.db)
    expect(compBForLec1).toHaveLength(2)

    const redactedA = compBForLec1.find((r) => r.id === ratingA.id)
    expect(redactedA).toBeDefined()
    expect(redactedA?.companyId).toBeNull()
    expect(redactedA?.companyName).toBe('Verifiziertes Unternehmen')
    expect(redactedA?.authorUserId).toBeNull()
    expect(redactedA?.authorName).toBe('Verifiziertes Unternehmen')
    expect(redactedA?.courseId).toBeNull()
    expect(redactedA?.courseCode).toBeNull()
    expect(redactedA?.stars).toBe(5)
    expect(redactedA?.comment).toBe('Outstanding workshop for Company A.')
    expect(redactedA?.createdAt).toBe(ratingA.createdAt)
    expect(redactedA?.lecturerId).toBe(world.lec1.id)
    expect(redactedA?.lecturerName).toBe(world.lec1.name)

    const ownB = compBForLec1.find((r) => r.id === ratingB.id)
    expect(ownB?.companyId).toBe(world.companyB.id)
    expect(ownB?.companyName).toBe(world.companyB.name)
    expect(ownB?.authorUserId).toBe(world.companyActorB.id)
    expect(ownB?.authorName).toBe(world.companyActorB.name)
    expect(ownB?.courseId).toBe(courseB.id)
    expect(ownB?.courseCode).toBe(courseB.courseCode)

    // Company A keeps unredacted metadata for its own rating
    const compAOwn = listRatings(world.companyActorA, undefined, world.db)
    expect(compAOwn).toHaveLength(1)
    expect(compAOwn[0]?.companyName).toBe(world.companyA.name)
    expect(compAOwn[0]?.authorName).toBe(world.companyActorA.name)
    expect(compAOwn[0]?.courseCode).toBe(courseA.courseCode)

    // Company B cannot delete Company A's rating
    expectDaoError(() => deleteRating(world.companyActorB, ratingA.id, world.db), 403, 'FORBIDDEN')
  })
})

describe('universal luminovia.v1 export/import roundtrip', () => {
  test('lecturers export strips passwordHash and forbids lecturer role', async () => {
    const worldA = await createSeededWorldA()

    const exported = exportEntityData(worldA.admin, 'lecturers', worldA.db)
    expect(exported.schemaVersion).toBe('luminovia.v1')
    expect(exported.entity).toBe('lecturers')
    expect(exported.items?.length).toBeGreaterThanOrEqual(2)

    const serialized = JSON.stringify(exported)
    expect(serialized).not.toContain('passwordHash')
    expect(serialized).not.toContain(DUMMY_HASH)

    expectDaoError(() => exportEntityData(worldA.lec1, 'lecturers', worldA.db), 403, 'FORBIDDEN')
    expectDaoError(() => exportEntityData(worldA.lec1, 'companies', worldA.db), 403, 'FORBIDDEN')
  })

  test('roundtrips companies, wiki, templates, courses, tickets, and logs into fresh World B with idempotency', async () => {
    const worldA = await createSeededWorldA()
    const worldB = await createIsolatedDb()

    // 1. Companies
    const companiesEnv = exportEntityData(worldA.admin, 'companies', worldA.db)
    const compImport1 = importEntityEnvelope(worldB.admin, companiesEnv, worldB.db)
    expect(compImport1.details.companies).toBe(2)
    expect(compImport1.importedCount).toBe(2)
    expect(
      listCompanies(worldB.admin, worldB.db)
        .map((c) => c.code)
        .sort(),
    ).toEqual(['ACME', 'BETA'])

    // Idempotent upsert by code
    const compImport2 = importEntityEnvelope(worldB.admin, companiesEnv, worldB.db)
    expect(compImport2.details.companies).toBe(2)
    expect(listCompanies(worldB.admin, worldB.db)).toHaveLength(2)

    // 2. Wiki
    const wikiEnv = exportEntityData(worldA.admin, 'wiki', worldA.db)
    const wikiImport1 = importEntityEnvelope(worldB.admin, wikiEnv, worldB.db)
    expect(wikiImport1.details.wiki).toBe(1)
    expect(listWikiArticles(undefined, worldB.db)[0]?.slug).toBe('import-export-guide')

    // Idempotent upsert by slug
    const updatedWikiEnv = {
      ...wikiEnv,
      items: [
        {
          ...(wikiEnv.items?.[0] as Record<string, unknown>),
          titleEn: 'Updated Import & Export Guide',
        },
      ],
    }
    importEntityEnvelope(worldB.admin, updatedWikiEnv, worldB.db)
    const wikiAfter = listWikiArticles(undefined, worldB.db)
    expect(wikiAfter).toHaveLength(1)
    expect(wikiAfter[0]?.titleEn).toBe('Updated Import & Export Guide')

    // 3. Templates
    const templatesEnv = exportEntityData(worldA.admin, 'templates', worldA.db)
    const tplImport = importEntityEnvelope(worldB.admin, templatesEnv, worldB.db)
    expect(tplImport.details.templates).toBe(1)
    const worldBTemplates = listTemplates(worldB.admin, worldB.db)
    expect(worldBTemplates).toHaveLength(1)
    expect(worldBTemplates[0]?.title).toBe('TypeScript Bootcamp Template')
    expect(worldBTemplates[0]?.companyCode).toBe('ACME')
    expect(worldBTemplates[0]?.internalNotes).toBe('Admin-only template note')

    // 4. Courses (draft/published/assigned; missing lecturer downgrades assigned -> draft)
    const coursesEnv = exportEntityData(worldA.admin, 'courses', worldA.db)
    const coursesImport = importEntityEnvelope(worldB.admin, coursesEnv, worldB.db)
    expect(coursesImport.details.courses).toBe(3)
    const worldBCourses = listCourses(worldB.admin, undefined, worldB.db)
    expect(worldBCourses).toHaveLength(3)
    expect(worldBCourses.find((c) => c.title === 'Draft Security Workshop')?.status).toBe('draft')
    expect(worldBCourses.find((c) => c.title === 'Published Cloud Lab')?.status).toBe('published')
    const downgraded = worldBCourses.find((c) => c.title === 'Assigned SQLite Deep Dive')
    expect(downgraded?.status).toBe('draft')
    expect(downgraded?.lecturerId).toBeNull()

    // 5. Tickets (exported envelope now includes messages with missing authorUserId nullified)
    const ticketsEnv = exportEntityData(worldA.admin, 'tickets', worldA.db)
    const ticketImport1 = importEntityEnvelope(worldB.admin, ticketsEnv, worldB.db)
    expect(ticketImport1.details.tickets).toBe(1)
    const importedFirstTicket = listTickets(worldB.admin, worldB.db)[0]
    expect(importedFirstTicket?.subject).toBe('Meeting room credentials question')
    expect(getTicketById(worldB.admin, importedFirstTicket!.id, worldB.db).messages).toHaveLength(3)

    const ticketWithRepliesEnv = {
      schemaVersion: 'luminovia.v1',
      entity: 'tickets',
      items: [
        {
          ...worldA.ticket,
          id: 'ticket-with-replies-1',
          ticketCode: 'SUP-2027-0099',
          messages: worldA.ticket.messages?.map((m, idx) => ({
            ...m,
            id: `ticket-with-replies-msg-${idx + 1}`,
          })),
        },
      ],
    }
    const ticketRepliesImport = importEntityEnvelope(worldB.admin, ticketWithRepliesEnv, worldB.db)
    expect(ticketRepliesImport.details.tickets).toBe(1)
    const importedDetail = getTicketById(worldB.admin, 'ticket-with-replies-1', worldB.db)
    expect(importedDetail.messages).toHaveLength(3)
    expect(importedDetail.messages?.[0]?.authorUserId).toBeNull()
    expect(importedDetail.messages?.[0]?.body).toBe(
      'Could you confirm when participant logins are sent?',
    )

    // Re-importing same ticket ID is skipped idempotently
    const ticketRepliesReimport = importEntityEnvelope(
      worldB.admin,
      ticketWithRepliesEnv,
      worldB.db,
    )
    expect(ticketRepliesReimport.details.tickets).toBe(0)
    expect(listTickets(worldB.admin, worldB.db)).toHaveLength(2)

    // 6. Logs (skip duplicate IDs on re-import)
    const logsEnv = exportEntityData(worldA.admin, 'logs', worldA.db)
    const exportedLogCount = (logsEnv.data as { auditLogs: unknown[] }).auditLogs.length
    expect(exportedLogCount).toBeGreaterThan(0)
    const logsBefore = listAuditLogs(worldB.admin, 1000, worldB.db).length
    const logsImport1 = importEntityEnvelope(worldB.admin, logsEnv, worldB.db)
    expect(logsImport1.details.logs).toBe(exportedLogCount)
    expect(listAuditLogs(worldB.admin, 1000, worldB.db).length).toBe(
      logsBefore + exportedLogCount + 1,
    )

    const logsImport2 = importEntityEnvelope(worldB.admin, logsEnv, worldB.db)
    expect(logsImport2.details.logs).toBe(0)
  })

  test('roundtrips invoices and ratings with optional cross-DB FK nullification and idempotency', async () => {
    const worldA = await createSeededWorldA()
    const worldB = await createIsolatedDb()

    const invoicesEnv = exportEntityData(worldA.admin, 'invoices', worldA.db)
    const ratingsEnv = exportEntityData(worldA.admin, 'ratings', worldA.db)

    // Without matching lecturer in World B, both reject cleanly with 400 LECTURER_NOT_FOUND
    expectDaoError(
      () => importEntityEnvelope(worldB.admin, invoicesEnv, worldB.db),
      400,
      'LECTURER_NOT_FOUND',
    )
    expectDaoError(
      () => importEntityEnvelope(worldB.admin, ratingsEnv, worldB.db),
      400,
      'LECTURER_NOT_FOUND',
    )

    // Seed matching lecturer by email (different UUID) for invoice email resolution
    const lecB = createUser(
      worldB.admin,
      {
        email: worldA.lec1.email,
        name: worldA.lec1.name,
        role: 'lecturer',
        password: 'Password123!',
      },
      DUMMY_HASH,
      worldB.db,
    )

    const invImport1 = importEntityEnvelope(worldB.admin, invoicesEnv, worldB.db)
    expect(invImport1.details.invoices).toBe(1)
    const worldBInvoices = listInvoices(worldB.admin, worldB.db)
    expect(worldBInvoices).toHaveLength(1)
    expect(worldBInvoices[0]?.lecturerId).toBe(lecB.id)
    expect(worldBInvoices[0]?.courseId).toBeNull()
    expect(worldBInvoices[0]?.fileId).toBeNull()
    expect(worldBInvoices[0]?.paidByUserId).toBeNull()
    expect(worldBInvoices[0]?.invoiceNumber).toBe('RE-2027-001')
    expect(worldBInvoices[0]?.amountCents).toBe(240000)
    expect(worldBInvoices[0]?.status).toBe('paid')

    // Idempotent duplicate skip on re-import
    const invImport2 = importEntityEnvelope(worldB.admin, invoicesEnv, worldB.db)
    expect(invImport2.details.invoices).toBe(0)
    expect(listInvoices(worldB.admin, worldB.db)).toHaveLength(1)

    // Seed matching lecturer ID directly to test exported rating roundtrip without company/course
    worldB.db
      .insert(users)
      .values({
        id: worldA.lec1.id,
        email: 'matched-id@lecturer.test',
        name: worldA.lec1.name,
        role: 'lecturer',
        companyId: null,
        passwordHash: DUMMY_HASH,
        isActive: true,
        sessionVersion: 1,
        createdAt: '2027-01-01T00:00:00.000Z',
        updatedAt: '2027-01-01T00:00:00.000Z',
      })
      .run()

    const ratingImport1 = importEntityEnvelope(worldB.admin, ratingsEnv, worldB.db)
    expect(ratingImport1.details.ratings).toBe(1)
    const worldBRatings = listRatings(worldB.admin, undefined, worldB.db)
    expect(worldBRatings).toHaveLength(1)
    expect(worldBRatings[0]?.lecturerId).toBe(worldA.lec1.id)
    expect(worldBRatings[0]?.companyId).toBeNull()
    expect(worldBRatings[0]?.courseId).toBeNull()
    expect(worldBRatings[0]?.authorUserId).toBe(worldB.admin.id)
    expect(worldBRatings[0]?.stars).toBe(5)
    expect(worldBRatings[0]?.comment).toBe('Crystal clear explanations and pacing.')

    // Idempotent duplicate skip on re-import
    const ratingImport2 = importEntityEnvelope(worldB.admin, ratingsEnv, worldB.db)
    expect(ratingImport2.details.ratings).toBe(0)
    expect(listRatings(worldB.admin, undefined, worldB.db)).toHaveLength(1)
  })

  test('roundtrips full bundle envelope atomically across all slices', async () => {
    const worldA = await createSeededWorldA()
    const worldB = await createIsolatedDb()

    worldB.db
      .insert(users)
      .values({
        id: worldA.lec1.id,
        email: worldA.lec1.email,
        name: worldA.lec1.name,
        role: 'lecturer',
        companyId: null,
        passwordHash: DUMMY_HASH,
        isActive: true,
        sessionVersion: 1,
        createdAt: '2027-01-01T00:00:00.000Z',
        updatedAt: '2027-01-01T00:00:00.000Z',
      })
      .run()

    const bundleEnv = exportEntityData(worldA.admin, 'bundle', worldA.db)
    expect(bundleEnv.schemaVersion).toBe('luminovia.v1')
    expect(bundleEnv.entity).toBe('bundle')

    const result = importEntityEnvelope(worldB.admin, bundleEnv, worldB.db)
    const exportedLogs = (
      (bundleEnv.data as Record<string, unknown>).logs as {
        auditLogs: unknown[]
      }
    ).auditLogs.length

    expect(result.entity).toBe('bundle')
    expect(result.details.companies).toBe(2)
    expect(result.details.lecturers).toBe(2)
    expect(result.details.wiki).toBe(1)
    expect(result.details.templates).toBe(1)
    expect(result.details.courses).toBe(3)
    expect(result.details.invoices).toBe(1)
    expect(result.details.ratings).toBe(1)
    expect(result.details.tickets).toBe(1)
    expect(result.details.logs).toBe(exportedLogs)
    expect(result.importedCount).toBe(2 + 2 + 1 + 1 + 3 + 1 + 1 + 1 + exportedLogs)

    // Cross-DB invoice re-links to the imported course via courseCode fallback; non-imported file/admin FKs are nullified
    const importedCourseByCode = listCourses(worldB.admin, undefined, worldB.db).find(
      (c) => c.courseCode === 'KRS-2027-0103',
    )
    const importedInv = listInvoices(worldB.admin, worldB.db)[0]
    expect(importedInv?.courseId).toBe(importedCourseByCode?.id ?? null)
    expect(importedInv?.fileId).toBeNull()
    expect(importedInv?.paidByUserId).toBeNull()

    const importedRating = listRatings(worldB.admin, undefined, worldB.db)[0]
    expect(importedRating?.companyId).toBe(worldA.companyA.id)
    expect(importedRating?.courseId).toBe(importedCourseByCode?.id ?? null)

    // Re-import skips duplicate invoices/ratings/tickets/logs
    const reimport = importEntityEnvelope(worldB.admin, bundleEnv, worldB.db)
    expect(reimport.details.invoices).toBe(0)
    expect(reimport.details.ratings).toBe(0)
    expect(reimport.details.tickets).toBe(0)
    expect(reimport.details.logs).toBe(0)
  })

  test('enforces RBAC rejections and rejects malformed envelopes with 400 INVALID_IMPORT_ENVELOPE', async () => {
    const world = await setupTestWorld()

    for (const nonAdmin of [world.companyActorA, world.lec1]) {
      expectDaoError(
        () => importEntityEnvelope(nonAdmin, { entity: 'logs', items: [] }, world.db),
        403,
        'FORBIDDEN',
      )
      expectDaoError(
        () => importEntityEnvelope(nonAdmin, { entity: 'wiki', items: [] }, world.db),
        403,
        'FORBIDDEN',
      )
      expectDaoError(
        () => importEntityEnvelope(nonAdmin, { entity: 'companies', items: [] }, world.db),
        403,
        'FORBIDDEN',
      )
    }

    expectDaoError(
      () => importEntityEnvelope(world.lec1, { entity: 'courses', items: [] }, world.db),
      403,
      'FORBIDDEN',
    )
    expectDaoError(
      () => importEntityEnvelope(world.lec1, { entity: 'templates', items: [] }, world.db),
      403,
      'FORBIDDEN',
    )
    expectDaoError(
      () => importEntityEnvelope(world.lec1, { entity: 'ratings', items: [] }, world.db),
      403,
      'FORBIDDEN',
    )

    expectDaoError(
      () => importEntityEnvelope(world.companyActorA, { entity: 'invoices', items: [] }, world.db),
      403,
      'FORBIDDEN',
    )

    expectDaoError(
      () => importEntityEnvelope(world.admin, { items: [] }, world.db),
      400,
      'INVALID_IMPORT_ENVELOPE',
    )
    expectDaoError(
      () => importEntityEnvelope(world.admin, { entity: 'unknown', items: [] }, world.db),
      400,
      'INVALID_IMPORT_ENVELOPE',
    )
    expectDaoError(
      () =>
        importEntityEnvelope(
          world.admin,
          { schemaVersion: 'luminovia.v999', entity: 'wiki', items: [] },
          world.db,
        ),
      400,
      'INVALID_IMPORT_ENVELOPE',
    )
    expectDaoError(
      () => importEntityEnvelope(world.admin, 'not-an-object', world.db),
      400,
      'INVALID_IMPORT_ENVELOPE',
    )
  })

  test('roundtrips lecturers directory export/import and includes lecturers in admin bundle', async () => {
    const worldA = await setupTestWorld()
    const exportedLecturers = exportEntityData(worldA.admin, 'lecturers', worldA.db)
    expect(exportedLecturers.entity).toBe('lecturers')
    expect((exportedLecturers.items ?? []).length).toBeGreaterThanOrEqual(1)

    const bundleA = exportEntityData(worldA.admin, 'bundle', worldA.db).data as Record<
      string,
      unknown
    >
    expect(Array.isArray(bundleA.lecturers)).toBe(true)

    const companyBundle = exportEntityData(worldA.companyActorA, 'bundle', worldA.db)
      .data as Record<string, unknown>
    expect('lecturers' in companyBundle).toBe(false)

    // Non-admins forbidden from importing lecturers
    for (const nonAdmin of [worldA.companyActorA, worldA.lec1]) {
      expectDaoError(
        () => importEntityEnvelope(nonAdmin, exportedLecturers, worldA.db),
        403,
        'FORBIDDEN',
      )
    }

    const worldB = await createIsolatedDb()
    const imported = importEntityEnvelope(worldB.admin, exportedLecturers, worldB.db)
    expect(imported.entity).toBe('lecturers')
    expect(imported.importedCount).toBe((exportedLecturers.items ?? []).length)

    // Idempotent second import preserves records without duplicating
    const reimported = importEntityEnvelope(worldB.admin, exportedLecturers, worldB.db)
    expect(reimported.importedCount).toBe(imported.importedCount)

    const migratedUser = worldB.db
      .select()
      .from(users)
      .where(eq(users.email, worldA.lec1.email))
      .get()
    expect(migratedUser).toBeDefined()
    expect(migratedUser?.role).toBe('lecturer')
    expect(migratedUser?.passwordHash.startsWith('$argon2id$')).toBe(true)
  })
})
