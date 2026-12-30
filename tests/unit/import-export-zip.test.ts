import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DaoError } from '../../server/dao/audit.dao'
import type { SessionActor } from '../../server/dao/audit.dao'
import { createCourse } from '../../server/dao/courses.dao'
import type { CourseDto } from '../../server/dao/courses.dao'
import {
  executeCourseImport,
  exportCoursesAsZip,
  exportEntityData,
} from '../../server/dao/import-export.dao'
import { syncDatabaseSchema } from '../../server/dao/schema-sync.dao'
import { createCompany, createUser } from '../../server/dao/users.dao'
import { createDbClient } from '../../server/db/client'
import { createZipArchive, extractJsonFilesFromZip } from '../../shared/utils/zip'

const tempDirs: string[] = []
const DUMMY_HASH = '$argon2id$v=19$m=65536,t=2,p=1$dummy$dummyhashvalue'

async function setupTestWorld() {
  const dir = mkdtempSync(join(tmpdir(), 'luminovia-io-test-'))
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

  const lec1Row = createUser(
    admin,
    {
      email: 'leo@lecturer.test',
      name: 'Leo Lecturer',
      role: 'lecturer',
      password: 'Password123!',
      payoutMode: 'percent',
      payoutValue: 5000,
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
      payoutValue: 160000,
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

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('ZIP archive creator & extractor', () => {
  test('roundtrips multiple course JSON files and ignores __MACOSX, dotfiles, non-JSON & traversal entries', () => {
    const courseOne = { title: 'Einführung TypeScript', companyPriceCents: 250000 }
    const courseTwo = { title: 'Prüfungsvorbereitung Cloud', companyPriceCents: 400000 }

    const archive = createZipArchive([
      { name: 'courses/ts.json', data: JSON.stringify(courseOne) },
      { name: 'courses/cloud.json', data: JSON.stringify(courseTwo) },
      { name: '__MACOSX/courses/._ts.json', data: '{"ignored":true}' },
      { name: 'nested/__MACOSX/foo.json', data: '{"ignored":true}' },
      { name: '.hidden.json', data: '{"ignored":true}' },
      { name: 'courses/.dotfile.json', data: '{"ignored":true}' },
      { name: '../traversal.json', data: '{"ignored":true}' },
      { name: 'courses/readme.txt', data: 'not json' },
      { name: 'courses/', data: '' },
    ])

    const extracted = extractJsonFilesFromZip(archive)
    expect(extracted).toHaveLength(2)
    expect(extracted.map((e) => e.path)).toEqual(['courses/ts.json', 'courses/cloud.json'])
    expect(extracted[0]?.parsed).toEqual(courseOne)
    expect(extracted[1]?.parsed).toEqual(courseTwo)
  })

  test('rejects tiny or corrupt ZIP buffers cleanly', () => {
    expect(() => extractJsonFilesFromZip(new Uint8Array(0))).toThrow()
    expect(() => extractJsonFilesFromZip(new Uint8Array(10))).toThrow('too small')

    const garbage = new Uint8Array(64)
    garbage.fill(0x41)
    expect(() => extractJsonFilesFromZip(garbage)).toThrow('missing end of central directory')

    const valid = createZipArchive([{ name: 'a.json', data: '{"ok":true}' }])
    const corrupted = new Uint8Array(valid)
    // Corrupt central directory offset inside EOCD (last 22 bytes, offset +16)
    const eocdOffset = corrupted.length - 22
    corrupted[eocdOffset + 16] = 0
    corrupted[eocdOffset + 17] = 0
    expect(() => extractJsonFilesFromZip(corrupted)).toThrow('corrupt central directory')
  })
})

describe('executeCourseImport', () => {
  test('imports batch as draft, published, assigned (global + per-item overrides), and template', async () => {
    const w = await setupTestWorld()
    try {
      const result = executeCourseImport(
        w.admin,
        {
          globalTargetMode: 'assigned',
          globalCompanyId: w.companyA.id,
          globalLecturerId: w.lec1.id,
          items: [
            {
              selected: true,
              title: 'Global Assigned Course',
              description: 'Uses global company, lecturer, and assigned mode',
              requiresExam: false,
              requiresCertification: false,
              accessType: 'company_credentials',
              credentialsProvided: true,
              companyPriceCents: 300000,
              lecturerPayoutMode: 'auto',
              internalNotes: 'Admin import note',
              sessions: [
                {
                  startDate: '2027-07-01',
                  endDate: '2027-07-02',
                  startTime: '09:00',
                  endTime: '17:00',
                  label: '',
                },
              ],
            },
            {
              selected: true,
              title: 'Override Draft Course',
              description: 'Per-item override switches to companyB & draft',
              overrideCompanyId: w.companyB.id,
              overrideTargetMode: 'draft',
              overrideLecturerId: null,
              requiresExam: false,
              requiresCertification: false,
              accessType: 'company_credentials',
              credentialsProvided: false,
              companyPriceCents: 200000,
              lecturerPayoutMode: 'auto',
              internalNotes: '',
              sessions: [
                {
                  startDate: '2027-07-10',
                  endDate: '2027-07-10',
                  startTime: '09:00',
                  endTime: '17:00',
                  label: '',
                },
              ],
            },
            {
              selected: true,
              title: 'Override Published Course',
              description: 'Published ignores global lecturer',
              overrideTargetMode: 'published',
              requiresExam: true,
              requiresCertification: false,
              accessType: 'meeting_link',
              credentialsProvided: false,
              meetingLink: 'https://meet.luminovia.test/pub',
              companyPriceCents: 250000,
              lecturerPayoutMode: 'fixed',
              lecturerPayoutValue: 120000,
              internalNotes: '',
              sessions: [
                {
                  startDate: '2027-07-15',
                  endDate: '2027-07-15',
                  startTime: '09:00',
                  endTime: '17:00',
                  label: '',
                },
              ],
            },
            {
              selected: true,
              title: 'Override Assigned Lecturer Course',
              description: 'Per-item override picks lec2',
              overrideLecturerId: w.lec2.id,
              requiresExam: false,
              requiresCertification: true,
              accessType: 'company_credentials',
              credentialsProvided: false,
              companyPriceCents: 400000,
              lecturerPayoutMode: 'auto',
              internalNotes: '',
              sessions: [
                {
                  startDate: '2027-07-20',
                  endDate: '2027-07-20',
                  startTime: '09:00',
                  endTime: '17:00',
                  label: '',
                },
              ],
            },
            {
              selected: true,
              title: 'Template Import Item',
              description: 'Saved as template',
              overrideTargetMode: 'template',
              requiresExam: false,
              requiresCertification: false,
              accessType: 'company_credentials',
              credentialsProvided: false,
              companyPriceCents: 180000,
              lecturerPayoutMode: 'auto',
              internalNotes: 'Tpl note',
              sessions: [
                {
                  startDate: '2027-08-01',
                  endDate: '2027-08-01',
                  startTime: '09:00',
                  endTime: '17:00',
                  label: '',
                },
              ],
            },
            {
              selected: false,
              title: 'Skipped Item',
              description: 'Should not import',
              requiresExam: false,
              requiresCertification: false,
              accessType: 'company_credentials',
              credentialsProvided: false,
              companyPriceCents: 100000,
              lecturerPayoutMode: 'auto',
              internalNotes: '',
              sessions: [
                {
                  startDate: '2027-08-10',
                  endDate: '2027-08-10',
                  startTime: '09:00',
                  endTime: '17:00',
                  label: '',
                },
              ],
            },
          ],
        },
        w.db,
      )

      expect(result.importedCount).toBe(5)
      expect(result.courses).toHaveLength(4)
      expect(result.templates).toHaveLength(1)

      const globalAssigned = result.courses.find((c) => c.title === 'Global Assigned Course')!
      expect(globalAssigned.status).toBe('assigned')
      expect(globalAssigned.companyId).toBe(w.companyA.id)
      expect(globalAssigned.lecturerId).toBe(w.lec1.id)
      expect(globalAssigned.lecturerFeeCents).toBe(150000) // 50%

      const overrideDraft = result.courses.find((c) => c.title === 'Override Draft Course')!
      expect(overrideDraft.status).toBe('draft')
      expect(overrideDraft.companyId).toBe(w.companyB.id)
      expect(overrideDraft.lecturerId).toBeNull()

      const overridePublished = result.courses.find((c) => c.title === 'Override Published Course')!
      expect(overridePublished.status).toBe('published')
      expect(overridePublished.lecturerId).toBeNull()

      const overrideLec2 = result.courses.find(
        (c) => c.title === 'Override Assigned Lecturer Course',
      )!
      expect(overrideLec2.status).toBe('assigned')
      expect(overrideLec2.lecturerId).toBe(w.lec2.id)
      expect(overrideLec2.lecturerFeeCents).toBe(160000) // lec2 fixed rule

      expect(result.templates[0]?.title).toBe('Template Import Item')
      expect(result.templates[0]?.companyId).toBe(w.companyA.id)
    } finally {
      w.client.close()
    }
  })

  test('validates assigned lecturer requirement and forbids lecturers from importing', async () => {
    const w = await setupTestWorld()
    try {
      expectDaoError(
        () =>
          executeCourseImport(
            w.admin,
            {
              globalTargetMode: 'assigned',
              globalCompanyId: w.companyA.id,
              items: [
                {
                  selected: true,
                  title: 'Missing Lecturer',
                  description: 'No lecturer specified',
                  requiresExam: false,
                  requiresCertification: false,
                  accessType: 'company_credentials',
                  credentialsProvided: false,
                  companyPriceCents: 100000,
                  lecturerPayoutMode: 'auto',
                  internalNotes: '',
                  sessions: [
                    {
                      startDate: '2027-09-01',
                      endDate: '2027-09-01',
                      startTime: '09:00',
                      endTime: '17:00',
                      label: '',
                    },
                  ],
                },
              ],
            },
            w.db,
          ),
        400,
        'LECTURER_REQUIRED',
      )

      expectDaoError(
        () =>
          executeCourseImport(
            w.lec1,
            {
              globalTargetMode: 'draft',
              items: [
                {
                  selected: true,
                  title: 'Lecturer Import Attempt',
                  description: 'Forbidden',
                  requiresExam: false,
                  requiresCertification: false,
                  accessType: 'company_credentials',
                  credentialsProvided: false,
                  companyPriceCents: 100000,
                  lecturerPayoutMode: 'auto',
                  internalNotes: '',
                  sessions: [
                    {
                      startDate: '2027-09-01',
                      endDate: '2027-09-01',
                      startTime: '09:00',
                      endTime: '17:00',
                      label: '',
                    },
                  ],
                },
              ],
            },
            w.db,
          ),
        403,
        'FORBIDDEN',
      )
    } finally {
      w.client.close()
    }
  })
})

describe('exportEntityData & exportCoursesAsZip', () => {
  test('respects role privacy on JSON exports, denies unauthorized entities, and produces readable course ZIP', async () => {
    const w = await setupTestWorld()
    try {
      const courseA = createCourse(
        w.admin,
        {
          companyId: w.companyA.id,
          lecturerId: w.lec1.id,
          title: 'Acme Export Course',
          description: 'Visible to Acme & Admin',
          status: 'assigned',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: true,
          companyPriceCents: 400000,
          lecturerPayoutMode: 'auto',
          internalNotes: 'Top secret margin',
          sessions: [
            {
              startDate: '2027-10-01',
              endDate: '2027-10-02',
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )
      createCourse(
        w.admin,
        {
          companyId: w.companyB.id,
          title: 'Beta Export Course',
          description: 'Only Admin & Beta',
          status: 'draft',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 200000,
          lecturerPayoutMode: 'auto',
          internalNotes: 'Beta secret',
          sessions: [
            {
              startDate: '2027-10-10',
              endDate: '2027-10-10',
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
          saveAsTemplate: false,
        },
        w.db,
      )

      // Admin sees full courses with margins and can export logs
      const adminExport = exportEntityData(w.admin, 'courses', w.db)
      expect(adminExport.schemaVersion).toBe('luminovia.v1')
      const adminCourses = adminExport.items as CourseDto[]
      expect(adminCourses).toHaveLength(2)
      const adminCourseA = adminCourses.find((c) => c.id === courseA.id)!
      expect(adminCourseA.marginCents).toBe(200000)
      expect(adminCourseA.internalNotes).toBe('Top secret margin')

      const logsExport = exportEntityData(w.admin, 'logs', w.db)
      expect(logsExport.entity).toBe('logs')
      expect(logsExport.data).toBeDefined()

      // Company gets only own courses stripped of margins/fees/internalNotes
      const companyExport = exportEntityData(w.companyActorA, 'courses', w.db)
      const companyCourses = companyExport.items as CourseDto[]
      expect(companyCourses).toHaveLength(1)
      expect(companyCourses[0]?.id).toBe(courseA.id)
      expect(companyCourses[0]?.companyPriceCents).toBe(400000)
      expect('lecturerFeeCents' in companyCourses[0]!).toBe(false)
      expect('marginCents' in companyCourses[0]!).toBe(false)
      expect('internalNotes' in companyCourses[0]!).toBe(false)
      expect('lecturerPayoutMode' in companyCourses[0]!).toBe(false)

      // Non-admin denied logs export; company denied invoices; lecturer denied templates
      expectDaoError(() => exportEntityData(w.companyActorA, 'logs', w.db), 403, 'FORBIDDEN')
      expectDaoError(() => exportEntityData(w.lec1, 'logs', w.db), 403, 'FORBIDDEN')
      expectDaoError(() => exportEntityData(w.companyActorA, 'invoices', w.db), 403, 'FORBIDDEN')
      expectDaoError(() => exportEntityData(w.lec1, 'templates', w.db), 403, 'FORBIDDEN')

      // Bundle omits unauthorized slices
      const companyBundle = exportEntityData(w.companyActorA, 'bundle', w.db).data as Record<
        string,
        unknown
      >
      expect('logs' in companyBundle).toBe(false)
      expect('invoices' in companyBundle).toBe(false)
      expect('templates' in companyBundle).toBe(true)

      const lecturerBundle = exportEntityData(w.lec1, 'bundle', w.db).data as Record<
        string,
        unknown
      >
      expect('logs' in lecturerBundle).toBe(false)
      expect('templates' in lecturerBundle).toBe(false)
      expect('invoices' in lecturerBundle).toBe(true)

      // exportCoursesAsZip produces a readable ZIP respecting role stripping
      const companyZip = exportCoursesAsZip(w.companyActorA, w.db)
      const zipEntries = extractJsonFilesFromZip(companyZip)
      expect(zipEntries).toHaveLength(2) // manifest.json + 1 course JSON

      const manifest = zipEntries.find((e) => e.path === 'manifest.json')?.parsed as {
        schemaVersion: string
        entity: string
        role: string
        count: number
      }
      expect(manifest.schemaVersion).toBe('luminovia.v1')
      expect(manifest.entity).toBe('courses')
      expect(manifest.role).toBe('company')
      expect(manifest.count).toBe(1)

      const exportedCourse = zipEntries.find((e) => e.path.startsWith('courses/'))
        ?.parsed as Record<string, unknown>
      expect(exportedCourse.title).toBe('Acme Export Course')
      expect(exportedCourse.companyPriceCents).toBe(400000)
      expect('lecturerFeeCents' in exportedCourse).toBe(false)
      expect('marginCents' in exportedCourse).toBe(false)
      expect('internalNotes' in exportedCourse).toBe(false)

      const adminZip = exportCoursesAsZip(w.admin, w.db)
      const adminZipEntries = extractJsonFilesFromZip(adminZip)
      expect(adminZipEntries).toHaveLength(3) // manifest.json + 2 courses
    } finally {
      w.client.close()
    }
  })

  test('company role executes guided import locked to own companyId across modes', async () => {
    const w = await setupTestWorld()
    try {
      const result = executeCourseImport(
        w.companyActorA,
        {
          globalTargetMode: 'published',
          globalCompanyId: w.companyB.id, // MUST be overridden to companyA for company role
          items: [
            {
              selected: true,
              title: 'Company Import Published',
              description: 'Scoped to owning company',
              overrideCompanyId: w.companyB.id,
              requiresExam: true,
              requiresCertification: false,
              accessType: 'company_credentials',
              credentialsProvided: true,
              companyPriceCents: 280000,
              lecturerPayoutMode: 'auto',
              internalNotes: 'Should be stripped for company',
              sessions: [
                {
                  startDate: '2027-09-10',
                  endDate: '2027-09-11',
                  startTime: '09:00',
                  endTime: '17:00',
                  label: 'Tag 1-2',
                },
              ],
            },
            {
              selected: true,
              title: 'Company Import Template',
              description: 'Saved as template for companyA',
              overrideTargetMode: 'template',
              requiresExam: false,
              requiresCertification: true,
              accessType: 'meeting_link',
              credentialsProvided: false,
              meetingLink: 'https://meet.luminovia.example/co-tpl',
              companyPriceCents: 310000,
              lecturerPayoutMode: 'auto',
              internalNotes: '',
              sessions: [
                {
                  startDate: '2027-10-05',
                  endDate: '2027-10-05',
                  startTime: '09:00',
                  endTime: '16:00',
                  label: '',
                },
              ],
            },
          ],
        },
        w.db,
      )
      expect(result.importedCount).toBe(2)
      expect(result.courses).toHaveLength(1)
      expect(result.templates).toHaveLength(1)
      expect(result.courses[0]?.companyId).toBe(w.companyA.id)
      expect('lecturerFeeCents' in (result.courses[0] ?? {})).toBe(false)
      expect('marginCents' in (result.courses[0] ?? {})).toBe(false)
      expect('internalNotes' in (result.courses[0] ?? {})).toBe(false)
      expect(result.templates[0]?.companyId).toBe(w.companyA.id)
    } finally {
      w.client.close()
    }
  })
})
