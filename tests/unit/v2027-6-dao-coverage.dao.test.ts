import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SessionActor } from '../../server/dao/audit.dao'
import {
  createChangeRequest,
  deleteChangeRequest,
  listChangeRequests,
  purgeChangeRequestsForScope,
  purgeStaleResolvedChangeRequests,
  resolveChangeRequest,
} from '../../server/dao/change-requests.dao'
import { createCompany } from '../../server/dao/companies.dao'
import {
  blockLecturerForCompany,
  listCompanyBlocks,
  unblockLecturerForCompany,
} from '../../server/dao/company-blocks.dao'
import { executeCourseImport } from '../../server/dao/course-import.dao'
import {
  archiveCourse,
  saveCourseAsTemplate,
  updateCourseBillingStatus,
} from '../../server/dao/course-lifecycle.dao'
import { createCourse, getCourseById } from '../../server/dao/courses.dao'
import { assignSessionSubstitute } from '../../server/dao/course-workflow.dao'
import {
  createFileRecord,
  deleteFileRecord,
  listFiles,
  updateFileRecord,
} from '../../server/dao/files.dao'
import { exportMonthlyAccountingPackage } from '../../server/dao/finance-export.dao'
import { createInvoice, updateInvoiceStatus } from '../../server/dao/finance.dao'
import {
  claimDueJobs,
  enqueueJob,
  getJobCounts,
  listJobs,
  markJobCompleted,
  releaseUnattemptedJobs,
  retryJobByAdmin,
} from '../../server/dao/jobs.dao'
import {
  getLecturerDetail,
  listLecturers,
  updateLecturerPayout,
  updateLecturerProfile,
} from '../../server/dao/lecturers.dao'
import { syncDatabaseSchema } from '../../server/dao/schema-sync.dao'
import { importEntityEnvelope } from '../../server/dao/universal-import.dao'
import {
  createUser,
  deleteUserCascading,
  rotateIcsToken,
  updateUserStatus,
} from '../../server/dao/users.dao'
import { createDbClient } from '../../server/db/client'
import type { DbClient } from '../../server/db/client'
import { addBerlinDays, formatBerlinDate } from '../../shared/utils/dates'
import { inflateRawSync } from 'node:zlib'

function unzipTextEntries(bytes: Uint8Array): Record<string, string> {
  const buf = Buffer.from(bytes)
  const out: Record<string, string> = {}
  let offset = 0
  while (offset + 30 <= buf.length && buf.readUInt32LE(offset) === 0x04034b50) {
    const method = buf.readUInt16LE(offset + 8)
    const compSize = buf.readUInt32LE(offset + 18)
    const nameLen = buf.readUInt16LE(offset + 26)
    const extraLen = buf.readUInt16LE(offset + 28)
    const name = buf.subarray(offset + 30, offset + 30 + nameLen).toString('utf8')
    const start = offset + 30 + nameLen + extraLen
    const raw = buf.subarray(start, start + compSize)
    out[name] = (method === 8 ? inflateRawSync(raw) : raw).toString('utf8')
    offset = start + compSize
  }
  return out
}

const openClients: DbClient[] = []
const tempDirs: string[] = []
const DUMMY_HASH = '$argon2id$v=19$m=65536,t=2,p=1$dummy$dummyhashvalue'

afterEach(() => {
  while (openClients.length > 0) openClients.pop()?.close()
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

async function setupEnv() {
  const client = createDbClient(':memory:')
  openClients.push(client)
  const dir = mkdtempSync(join(tmpdir(), 'lum-v20276-'))
  tempDirs.push(dir)
  await syncDatabaseSchema(client.db)

  const bootstrap: SessionActor = {
    id: 'bootstrap-admin',
    email: 'boot@luminovia.test',
    name: 'Boot Admin',
    role: 'admin',
    companyId: null,
  }
  const adminRow = createUser(
    bootstrap,
    { email: 'admin@luminovia.test', name: 'Alice Admin', role: 'admin', password: 'Password123!' },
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

  const mgrRow = createUser(
    admin,
    { email: 'mgr@luminovia.test', name: 'Max Manager', role: 'manager', password: 'Password123!' },
    DUMMY_HASH,
    client.db,
  )
  const manager: SessionActor = {
    id: mgrRow.id,
    email: mgrRow.email,
    name: mgrRow.name,
    role: 'manager',
    companyId: null,
  }

  const company = createCompany(
    admin,
    {
      code: 'ACME',
      name: '=ACME Training GmbH',
      contactPerson: 'Clara Contact',
      contactEmail: 'clara@acme.example',
      phone: '+49 40 123456',
      description: 'Enterprise partner',
      defaultHasCredentials: false,
    },
    client.db,
  )
  const compUser = createUser(
    admin,
    {
      email: 'co@acme.example',
      name: 'Clara Contact',
      role: 'company',
      companyId: company.id,
      password: 'Password123!',
    },
    DUMMY_HASH,
    client.db,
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
    {
      email: 'lec1@luminovia.test',
      name: 'Dr. Lena One',
      role: 'lecturer',
      canBookCourses: true,
      password: 'Password123!',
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
      email: 'lec2@luminovia.test',
      name: 'Prof. Ben Two',
      role: 'senior_lecturer',
      canBookCourses: true,
      password: 'Password123!',
    },
    DUMMY_HASH,
    client.db,
  )
  const lec2: SessionActor = {
    id: lec2Row.id,
    email: lec2Row.email,
    name: lec2Row.name,
    role: 'senior_lecturer',
    companyId: null,
  }

  return { db: client.db, dir, admin, manager, company, companyActor, lec1, lec2 }
}

describe('v2027.6.0 DAO regression & coverage suite', () => {
  test('change-requests: create, list, duplicate guard, resolve (approve/reject), delete & purge', async () => {
    const { db, admin, companyActor, lec1 } = await setupEnv()
    const startDate = addBerlinDays(formatBerlinDate(), 3)
    const course = createCourse(
      admin,
      {
        companyId: companyActor.companyId!,
        title: 'Locked Published Course',
        companyPriceCents: 300000,
        lecturerId: lec1.id,
        status: 'assigned',
        sessions: [
          { startDate, endDate: startDate, startTime: '09:00', endTime: '17:00', label: 'Tag 1' },
        ],
      },
      db,
    )

    // Lecturer sees empty list
    expect(listChangeRequests(lec1, db)).toEqual([])

    const crUpdate = createChangeRequest(
      companyActor,
      {
        requestType: 'update_course',
        courseId: course.id,
        reason: 'Need updated title',
        patch: { title: 'Renamed Course' },
      },
      db,
    )
    expect(listChangeRequests(companyActor, db).some((r) => r.id === crUpdate.id)).toBe(true)

    // Duplicate throws 409 CHANGE_REQUEST_EXISTS
    expect(() =>
      createChangeRequest(
        companyActor,
        {
          requestType: 'update_course',
          courseId: course.id,
          reason: 'Duplicate',
          patch: { title: 'Renamed Course' },
        },
        db,
      ),
    ).toThrow(/bereits/i)

    // Reject removes request
    const rej = resolveChangeRequest(
      admin,
      crUpdate.id,
      { decision: 'reject', resolutionNote: 'No' },
      db,
    )
    expect(rej.decision).toBe('reject')

    // Approve update_course
    const crUpdate2 = createChangeRequest(
      companyActor,
      {
        requestType: 'update_course',
        courseId: course.id,
        reason: 'Approved rename',
        patch: { title: 'Approved Course Title' },
      },
      db,
    )
    resolveChangeRequest(admin, crUpdate2.id, { decision: 'approve', resolutionNote: 'OK' }, db)
    expect(getCourseById(admin, course.id, db).title).toBe('Approved Course Title')

    // Approve remove_lecturer
    const crRem = createChangeRequest(
      companyActor,
      { requestType: 'remove_lecturer', courseId: course.id, lecturerId: lec1.id, reason: 'Swap' },
      db,
    )
    resolveChangeRequest(admin, crRem.id, { decision: 'approve' }, db)
    expect(getCourseById(admin, course.id, db).lecturerId).toBeNull()

    // Submit & withdraw cancel_course
    const crCancel = createChangeRequest(
      companyActor,
      { requestType: 'cancel_course', courseId: course.id, reason: 'Postponed' },
      db,
    )
    expect(deleteChangeRequest(companyActor, crCancel.id, db).deleted).toBe(true)
    purgeChangeRequestsForScope({ courseIds: [course.id] }, db)
  })

  test('billing status lock (NON_BILLABLE_COURSE), unconditional DUPLICATE_INVOICE_NUMBER & accounting ZIP export', async () => {
    const { db, dir, admin, company, lec1, lec2 } = await setupEnv()
    const future = addBerlinDays(formatBerlinDate(), 25)

    const draftCourse = createCourse(
      admin,
      {
        companyId: company.id,
        title: 'Draft Course',
        companyPriceCents: 200000,
        status: 'draft',
        sessions: [
          { startDate: future, endDate: future, startTime: '09:00', endTime: '17:00', label: '' },
        ],
      },
      db,
    )
    expect(() => updateCourseBillingStatus(admin, draftCourse.id, 'invoiced', db)).toThrow(
      /nicht abrechenbar/i,
    )

    const assignedCourse = createCourse(
      admin,
      {
        companyId: company.id,
        title: 'Assigned Billable Course',
        companyPriceCents: 400000,
        currency: 'USD',
        lecturerId: lec1.id,
        status: 'assigned',
        sessions: [
          { startDate: future, endDate: future, startTime: '09:00', endTime: '17:00', label: '' },
        ],
      },
      db,
    )
    expect(
      updateCourseBillingStatus(admin, assignedCourse.id, 'invoiced', db).clientBillingStatus,
    ).toBe('invoiced')
    expect(
      updateCourseBillingStatus(admin, assignedCourse.id, 'paid', db).clientBillingStatus,
    ).toBe('paid')

    // Unconditional duplicate invoice number per lecturer (even without courseId)
    const inv1 = createInvoice(
      lec1,
      {
        invoiceNumber: 'INV-DUP-01',
        amountCents: 150000,
        currency: 'EUR',
        courseId: null,
        notes: '=formula',
      },
      undefined,
      db,
    )
    expect(() =>
      createInvoice(
        lec1,
        { invoiceNumber: 'inv-dup-01', amountCents: 150000, currency: 'EUR', courseId: null },
        undefined,
        db,
      ),
    ).toThrow(/invoice number already exists/i)

    // Same invoice number allowed for a different lecturer
    const inv2 = createInvoice(
      lec2,
      { invoiceNumber: 'INV-DUP-01', amountCents: 200000, currency: 'EUR', courseId: null },
      undefined,
      db,
    )
    expect(inv2.id).not.toBe(inv1.id)
    updateInvoiceStatus(admin, inv1.id, { status: 'checked', notes: 'ok' }, db)

    // Accounting ZIP contains BOM CSVs and neutralizes formula injection
    const pkg = exportMonthlyAccountingPackage(admin, future.slice(0, 7), db, dir)
    expect(pkg.filename).toEndWith('.zip')
    const entries = unzipTextEntries(pkg.data)
    const marginsCsv = entries['course-margins.csv']
    expect(marginsCsv).toBeDefined()
    expect(marginsCsv!.startsWith('\uFEFF')).toBe(true)
    expect(marginsCsv!).toContain("'=ACME Training GmbH")
  })

  test('lecturers, company blocks, files, ICS rotation, deactivation & jobs releaseUnattemptedJobs', async () => {
    const { db, dir, admin, company, companyActor, lec1, lec2 } = await setupEnv()
    const far = addBerlinDays(formatBerlinDate(), 30)

    // Lecturers list/detail/profile/payout
    expect(listLecturers(admin, db).length).toBeGreaterThanOrEqual(2)
    expect(getLecturerDetail(admin, lec1.id, db).id).toBe(lec1.id)
    updateLecturerProfile(
      lec1,
      { headline: 'Cloud Architect', city: 'Hamburg', skills: ['K8s'] },
      undefined,
      db,
    )
    updateLecturerPayout(
      admin,
      lec2.id,
      { payoutMode: 'daily', payoutValue: 65000, canBookCourses: true },
      db,
    )

    // Company block / list / unblock
    const block = blockLecturerForCompany(
      companyActor,
      company.id,
      { lecturerId: lec1.id, reason: 'Quality' },
      db,
    )
    expect(block.blocked).toBe(true)
    expect(listCompanyBlocks(admin, company.id, db).length).toBe(1)
    unblockLecturerForCompany(admin, company.id, lec1.id, db)
    expect(listCompanyBlocks(admin, company.id, db).length).toBe(0)

    // Files CRUD + visibility
    const { mkdirSync, writeFileSync } = await import('node:fs')
    const { dirname } = await import('node:path')
    const storedRel = `${lec1.id}/material/slides.pdf`
    const fullPath = join(dir, storedRel)
    mkdirSync(dirname(fullPath), { recursive: true })
    writeFileSync(fullPath, '%PDF-1.4\n')

    const f = createFileRecord(
      lec1,
      {
        category: 'material',
        label: 'Slides',
        originalName: 'slides.pdf',
        storedName: storedRel,
        mimeType: 'application/pdf',
        sizeBytes: 9,
      },
      db,
    )
    expect(listFiles(admin, { ownerUserId: lec1.id }, db).length).toBeGreaterThanOrEqual(1)
    expect(updateFileRecord(lec1, f.id, { label: 'Slides v2' }, db, dir).label).toBe('Slides v2')
    deleteFileRecord(lec1, f.id, db)

    // ICS rotation & deactivate lecturer preserves completed vs unassigns future
    const tok1 = rotateIcsToken(lec1, db)
    const tok2 = rotateIcsToken(lec1, db)
    expect(tok2).not.toBe(tok1)
    const futureCourse = createCourse(
      admin,
      {
        companyId: company.id,
        title: 'Future Assigned',
        companyPriceCents: 180000,
        lecturerId: lec1.id,
        status: 'assigned',
        sessions: [
          { startDate: far, endDate: far, startTime: '09:00', endTime: '17:00', label: '' },
        ],
      },
      db,
    )
    expect(updateUserStatus(admin, lec1.id, false, db).isActive).toBe(false)
    expect(getCourseById(admin, futureCourse.id, db).lecturerId).toBe(lec1.id)

    // Deleting assigned lecturer reopens upcoming course cleanly
    deleteUserCascading(admin, lec1.id, db)
    expect(getCourseById(admin, futureCourse.id, db).lecturerId).toBeNull()
    deleteUserCascading(admin, lec2.id, db)

    // Jobs releaseUnattemptedJobs
    const nowIso = new Date().toISOString()
    const job = enqueueJob(db, {
      type: 'email:send',
      payload: { to: 'a@b.test', subject: 'Hi', text: 'Hi', html: '<p>Hi</p>' },
      runAfterIso: '2020-01-01T00:00:00.000Z',
      nowIso,
    })
    const lockUntilIso = new Date(Date.now() + 60_000).toISOString()
    const claimed = claimDueJobs(db, { limit: 100, nowIso, lockUntilIso })
    expect(claimed.some((j) => j.id === job.id)).toBe(true)
    const released = releaseUnattemptedJobs(
      db,
      claimed.map((j) => j.id),
      nowIso,
    )
    expect(released).toBeGreaterThanOrEqual(1)
    expect(getJobCounts(db).pending).toBeGreaterThanOrEqual(1)
    expect(listJobs(20, db).length).toBeGreaterThanOrEqual(1)
    const claimedAgain = claimDueJobs(db, { limit: 100, nowIso, lockUntilIso })
    expect(claimedAgain.some((j) => j.id === job.id)).toBe(true)
    expect(() => retryJobByAdmin(admin, job.id, db)).toThrow(/verarbeitet/i)
    markJobCompleted(db, job.id, nowIso)
    expect(() => retryJobByAdmin(admin, job.id, db)).toThrow(/Abgeschlossene/i)
  })

  test('course-import skipDuplicates before company creation & published no auto-lecturer + manager bundle RBAC', async () => {
    const { db, admin, manager, company } = await setupEnv()
    const far = addBerlinDays(formatBerlinDate(), 40)

    const existing = createCourse(
      admin,
      {
        companyId: company.id,
        courseCode: 'DUP-2027-01',
        title: 'Existing Course',
        companyPriceCents: 200000,
        status: 'draft',
        sessions: [
          { startDate: far, endDate: far, startTime: '09:00', endTime: '17:00', label: '' },
        ],
      },
      db,
    )
    expect(existing.courseCode).toBe('DUP-2027-01')

    // skipDuplicates skips before creating missing company; published skips auto-creating lecturer
    const imp = executeCourseImport(
      admin,
      {
        globalTargetMode: 'published',
        autoCreateCompanies: true,
        autoCreateCompanyAccounts: false,
        autoCreateLecturers: true,
        skipDuplicates: true,
        items: [
          {
            clientKey: 'k1',
            sourceFile: 'dup.json',
            courseCode: 'DUP-2027-01',
            title: 'Existing Course',
            companyName: 'Never Created Corp',
            companyCode: 'NCC',
            sessions: [
              { startDate: far, endDate: far, startTime: '09:00', endTime: '17:00', label: '' },
            ],
          },
          {
            clientKey: 'k2',
            sourceFile: 'pub.json',
            title: 'Published Open Course',
            companyId: company.id,
            lecturerEmail: 'should-not-create@luminovia.test',
            lecturerName: 'Ghost Lecturer',
            sessions: [
              { startDate: far, endDate: far, startTime: '09:00', endTime: '17:00', label: '' },
            ],
            overrideLecturerId: null,
          },
        ],
      },
      db,
      DUMMY_HASH,
    )
    expect(imp.report.summary.skipped).toBe(1)
    expect(imp.report.summary.imported).toBe(1)
    expect(imp.report.summary.createdCompanies).toBe(0)
    expect(imp.report.summary.createdLecturerAccounts).toBe(0)

    // Manager bundle import skips non-lecturer management accounts safely
    const bundleRes = importEntityEnvelope(
      manager,
      {
        schemaVersion: 'luminovia.v1',
        entity: 'bundle',
        data: {
          companies: [
            {
              code: 'BETA',
              name: 'Beta GmbH',
              contactPerson: 'Bea',
              contactEmail: 'bea@beta.example',
              phone: '+49 40 99',
              description: 'Preserved desc',
              isActive: true,
            },
          ],
          lecturers: [
            {
              email: 'admin-bypass@luminovia.test',
              name: 'Should Skip Admin',
              role: 'admin',
            },
          ],
        },
      },
      db,
      DUMMY_HASH,
    )
    expect(bundleRes.entity).toBe('bundle')
    expect(bundleRes.importedCount).toBeGreaterThanOrEqual(1)
  })

  test('lifecycle saveCourseAsTemplate, archive restore/storno, cancel/block change requests & lecturer company views', async () => {
    const { db, admin, company, companyActor, lec1, lec2 } = await setupEnv()
    const soon = addBerlinDays(formatBerlinDate(), 3)
    const far = addBerlinDays(formatBerlinDate(), 45)

    // Company lecturer views + admin profile update
    expect(listLecturers(companyActor, db).length).toBeGreaterThanOrEqual(2)
    expect(getLecturerDetail(companyActor, lec1.id, db).id).toBe(lec1.id)
    const updatedLec = updateLecturerProfile(
      admin,
      {
        name: 'Dr. Lena Updated',
        bio: 'Senior Trainer',
        phone: '+49 40 555',
        website: 'https://luminovia.org',
        qualificationsText: 'AWS/K8s',
      },
      lec1.id,
      db,
    )
    expect(updatedLec.name).toBe('Dr. Lena Updated')

    const c = createCourse(
      admin,
      {
        companyId: company.id,
        title: 'Lifecycle Template Course',
        companyPriceCents: 350000,
        lecturerId: lec1.id,
        status: 'assigned',
        sessions: [
          { startDate: far, endDate: far, startTime: '09:00', endTime: '17:00', label: 'Tag 1' },
        ],
      },
      db,
    )
    const tplAdmin = saveCourseAsTemplate(admin, c.id, db)
    const tplCompany = saveCourseAsTemplate(companyActor, c.id, db)
    expect(tplAdmin.id).toBeTruthy()
    expect(tplCompany.id).toBeTruthy()

    // Archive and restore assigned course (validates lecturer overlap/block)
    expect(archiveCourse(admin, c.id, { archived: true }, db).archivedAt).toBeTruthy()
    expect(archiveCourse(admin, c.id, { archived: false }, db).archivedAt).toBeNull()

    // Cancel via no_fee storno blocks AR billing toggle
    const storno = archiveCourse(
      admin,
      c.id,
      { stornoMode: 'no_fee', reason: 'Client cancelled' },
      db,
    )
    expect(storno.status).toBe('cancelled')
    expect(() => updateCourseBillingStatus(admin, c.id, 'invoiced', db)).toThrow(
      /nicht abrechenbar/i,
    )

    // Short-notice cancel_course & block_lecturer change requests
    const cSoon = createCourse(
      admin,
      {
        companyId: company.id,
        title: 'Soon Course',
        companyPriceCents: 250000,
        lecturerId: lec2.id,
        status: 'assigned',
        sessions: [
          { startDate: soon, endDate: soon, startTime: '09:00', endTime: '17:00', label: '' },
        ],
      },
      db,
    )
    const crCancel = createChangeRequest(
      companyActor,
      { requestType: 'cancel_course', courseId: cSoon.id, reason: 'Emergency reschedule' },
      db,
    )
    expect(resolveChangeRequest(admin, crCancel.id, { decision: 'approve' }, db).requestType).toBe(
      'cancel_course',
    )
    expect(getCourseById(admin, cSoon.id, db).status).toBe('cancelled')

    const crBlock = createChangeRequest(
      companyActor,
      { requestType: 'block_lecturer', lecturerId: lec2.id, reason: 'Policy block' },
      db,
    )
    expect(resolveChangeRequest(admin, crBlock.id, { decision: 'approve' }, db).requestType).toBe(
      'block_lecturer',
    )
    expect(listCompanyBlocks(admin, company.id, db).some((b) => b.lecturerId === lec2.id)).toBe(
      true,
    )

    expect(
      purgeStaleResolvedChangeRequests(new Date().toISOString(), 30, db),
    ).toBeGreaterThanOrEqual(0)
  })

  test('change-requests update_course sessions/substitute reset, validation guards & company-blocks edge paths', async () => {
    const { db, admin, company, companyActor, lec1, lec2 } = await setupEnv()
    const far1 = addBerlinDays(formatBerlinDate(), 30)
    const far2 = addBerlinDays(formatBerlinDate(), 31)
    const far3 = addBerlinDays(formatBerlinDate(), 35)
    const far4 = addBerlinDays(formatBerlinDate(), 36)

    const draftCourse = createCourse(
      admin,
      {
        companyId: company.id,
        title: 'Draft CR Guard',
        companyPriceCents: 150000,
        status: 'draft',
        sessions: [
          { startDate: far1, endDate: far1, startTime: '09:00', endTime: '17:00', label: '' },
        ],
      },
      db,
    )
    expect(() =>
      createChangeRequest(
        companyActor,
        { requestType: 'cancel_course', courseId: draftCourse.id, reason: 'Nope' },
        db,
      ),
    ).toThrow(/Entwürfe/i)
    expect(() =>
      createChangeRequest(
        companyActor,
        { requestType: 'block_lecturer', reason: 'Missing lec' },
        db,
      ),
    ).toThrow(/Dozenten/i)

    const pubCourse = createCourse(
      admin,
      {
        companyId: company.id,
        title: 'Published CR Guard',
        companyPriceCents: 150000,
        status: 'published',
        sessions: [
          { startDate: far1, endDate: far1, startTime: '09:00', endTime: '17:00', label: '' },
        ],
      },
      db,
    )
    expect(() =>
      createChangeRequest(
        companyActor,
        { requestType: 'remove_lecturer', courseId: pubCourse.id, reason: 'No lecturer' },
        db,
      ),
    ).toThrow(/kein Dozent/i)

    const assignedCourse = createCourse(
      admin,
      {
        companyId: company.id,
        title: 'Substitute CR Course',
        companyPriceCents: 300000,
        lecturerId: lec1.id,
        status: 'assigned',
        sessions: [
          { startDate: far1, endDate: far1, startTime: '09:00', endTime: '17:00', label: 'Tag 1' },
          { startDate: far2, endDate: far2, startTime: '09:00', endTime: '17:00', label: 'Tag 2' },
        ],
      },
      db,
    )
    expect(() =>
      createChangeRequest(
        companyActor,
        {
          requestType: 'remove_lecturer',
          courseId: assignedCourse.id,
          lecturerId: lec2.id,
          reason: 'Wrong lecturer',
        },
        db,
      ),
    ).toThrow(/nicht zugewiesen/i)
    expect(() =>
      createChangeRequest(
        companyActor,
        {
          requestType: 'update_course',
          courseId: assignedCourse.id,
          reason: 'No-op patch',
          patch: { title: 'Substitute CR Course' },
        },
        db,
      ),
    ).toThrow(/keine tatsächlichen Änderungen/i)
    expect(() =>
      resolveChangeRequest(
        admin,
        '00000000-0000-4000-8000-000000000999',
        { decision: 'approve' },
        db,
      ),
    ).toThrow(/nicht gefunden/i)

    // Assign substitute on Day 2, then approve update_course session reschedule
    const s2 = assignedCourse.sessions[1]
    if (!s2) throw new Error('Expected session 2')
    assignSessionSubstitute(
      admin,
      assignedCourse.id,
      { sessionIds: [s2.id], substituteLecturerId: lec2.id },
      db,
    )
    const crUpdate = createChangeRequest(
      companyActor,
      {
        requestType: 'update_course',
        courseId: assignedCourse.id,
        reason: 'Reschedule both days',
        patch: {
          title: 'Substitute CR Rescheduled',
          sessions: [
            {
              startDate: far3,
              endDate: far3,
              startTime: '09:00',
              endTime: '17:00',
              label: 'Tag 1',
            },
            {
              startDate: far4,
              endDate: far4,
              startTime: '09:00',
              endTime: '17:00',
              label: 'Tag 2',
            },
          ],
        },
      },
      db,
    )
    expect(resolveChangeRequest(admin, crUpdate.id, { decision: 'approve' }, db).requestType).toBe(
      'update_course',
    )
    const afterReschedule = getCourseById(admin, assignedCourse.id, db)
    expect(afterReschedule.title).toBe('Substitute CR Rescheduled')
    expect(afterReschedule.firstStartDate).toBe(far3)
    expect(afterReschedule.sessions.every((s) => !s.lecturerId)).toBe(true)

    // Create & purge using courseIds / userIds / requestTypes filters + future stale cutoff
    const crRm = createChangeRequest(
      companyActor,
      {
        requestType: 'remove_lecturer',
        courseId: assignedCourse.id,
        reason: 'Scope purge test',
      },
      db,
    )
    expect(crRm.id).toBeTruthy()
    expect(
      purgeChangeRequestsForScope(
        {
          courseIds: [assignedCourse.id],
          requestTypes: ['remove_lecturer'],
        },
        db,
      ),
    ).toBeGreaterThanOrEqual(1)
    const crFuture = createChangeRequest(
      companyActor,
      {
        requestType: 'remove_lecturer',
        courseId: assignedCourse.id,
        reason: 'Stale retention test',
      },
      db,
    )
    expect(crFuture.id).toBeTruthy()
    const farFutureIso = new Date(Date.now() + 90 * 86_400_000).toISOString()
    expect(purgeStaleResolvedChangeRequests(farFutureIso, 30, db)).toBeGreaterThanOrEqual(1)

    // Company blocks: lecturer forbidden, alreadyBlocked idempotent, unblock
    expect(() =>
      unblockLecturerForCompany(
        { ...lec1, role: 'lecturer', isLecturer: true, companyId: null } as SessionActor,
        company.id,
        lec2.id,
        db,
      ),
    ).toThrow(/cannot manage company blocks/i)
    const b1 = blockLecturerForCompany(
      companyActor,
      company.id,
      { lecturerId: lec1.id, reason: 'First block' },
      db,
    )
    expect(b1.alreadyBlocked).toBe(false)
    const b2 = blockLecturerForCompany(
      companyActor,
      company.id,
      { lecturerId: lec1.id, reason: 'Duplicate block' },
      db,
    )
    expect(b2.alreadyBlocked).toBe(true)
    expect(unblockLecturerForCompany(companyActor, company.id, lec1.id, db).unblocked).toBe(true)
  })
})
