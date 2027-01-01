import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { createDbClient } from '../../server/db/client'
import type { DbClient } from '../../server/db/client'
import { courses, courseLabels, files, invoices, users } from '../../server/db/schema'
import { DaoError } from '../../server/dao/audit.dao'
import type { SessionActor } from '../../server/dao/audit.dao'
import { blockLecturerForCompany, createCompany } from '../../server/dao/companies.dao'
import { createCourse, updateCourse } from '../../server/dao/courses.dao'
import { applyForCourse, assignSessionSubstitute } from '../../server/dao/course-workflow.dao'
import { createFileRecord, deleteFileRecord } from '../../server/dao/files.dao'
import { createInvoice, getFinanceSummary } from '../../server/dao/finance.dao'
import { deleteLabel, ensureLabelsExistInTx } from '../../server/dao/labels.dao'
import { createRating } from '../../server/dao/ratings.dao'
import { syncDatabaseSchema } from '../../server/dao/schema-sync.dao'
import { createUser, updateUserStatus, verifySessionUser } from '../../server/dao/users.dao'
import { safeFilename } from '../../server/utils/api'
import { writeStoredFile } from '../../server/utils/file-storage'
import { computeCourseSchedule } from '../../server/dao/course-rules.dao'

let client: DbClient
let tempDir: string
let filesDir: string

const adminActor: SessionActor = {
  id: 'usr-admin-test',
  email: 'admin@test.local',
  name: 'Admin',
  role: 'admin',
  companyId: null,
  isLecturer: false,
  canBookCourses: true,
}

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'lum-v2027-3-'))
  filesDir = join(tempDir, 'files')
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
      icsToken: 'ics-admin',
      createdAt: now,
      updatedAt: now,
    })
    .run()
})

afterEach(() => {
  client.close()
  rmSync(tempDir, { recursive: true, force: true })
})

describe('v2027.3.0 hardening regression tests', () => {
  test('safeFilename preserves tail extension, strips bidi overrides, and avoids surrogate split', () => {
    const spoofed = `report_${'a'.repeat(169)}.pdf.exe`
    expect(safeFilename(spoofed).endsWith('.exe')).toBe(true)
    expect(safeFilename('invoice_\u202Efdp.zip')).toBe('invoice_fdp.zip')
    const emojiName = `${'📄'.repeat(100)}.pdf`
    const out = safeFilename(emojiName)
    expect(out.endsWith('.pdf')).toBe(true)
    expect(() => encodeURIComponent(out)).not.toThrow()
  })

  test('computeCourseSchedule preserves earlier session days when switching to >366-day fallback', () => {
    const sched = computeCourseSchedule([
      { startDate: '2027-01-01', endDate: '2027-01-05', startTime: '09:00', endTime: '17:00' },
      { startDate: '2027-02-01', endDate: '2028-04-01', startTime: '09:00', endTime: '17:00' },
    ])
    expect(sched.totalDays).toBeGreaterThanOrEqual(426)
  })

  test('reconciles payout splits on fee edit & keeps admin perLecturer analytics split-aware', () => {
    const comp = createCompany(
      adminActor,
      {
        code: 'SPL',
        name: 'Split Corp',
        contactPerson: 'Jane',
        contactEmail: 'jane@spl.test',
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
        email: 'a@spl.test',
        name: 'Lec A',
        role: 'lecturer',
        isLecturer: true,
        canBookCourses: true,
        useDefaultPassword: false,
        sendInvite: false,
        payoutMode: 'fixed',
        payoutValue: 100000,
      },
      'hash',
      client.db,
    )
    const lecB = createUser(
      adminActor,
      {
        email: 'b@spl.test',
        name: 'Lec B',
        role: 'lecturer',
        isLecturer: true,
        canBookCourses: true,
        useDefaultPassword: false,
        sendInvite: false,
        payoutMode: 'fixed',
        payoutValue: 100000,
      },
      'hash',
      client.db,
    )

    const course = createCourse(
      adminActor,
      {
        companyId: comp.id,
        lecturerId: lecA.id,
        title: 'Split Course',
        description: 'Desc',
        className: '',
        labels: [],
        currency: 'EUR',
        claimMode: 'instant',
        status: 'assigned',
        requiresExam: false,
        requiresCertification: false,
        accessType: 'company_credentials',
        credentialsProvided: true,
        companyPriceCents: 400000,
        lecturerPayoutMode: 'fixed',
        lecturerPayoutValue: 200000,
        internalNotes: '',
        sessions: [
          { startDate: '2027-06-01', endDate: '2027-06-02', startTime: '09:00', endTime: '17:00' },
          { startDate: '2027-06-03', endDate: '2027-06-04', startTime: '09:00', endTime: '17:00' },
        ],
        saveAsTemplate: false,
      },
      client.db,
    )

    const substituted = assignSessionSubstitute(
      adminActor,
      course.id,
      {
        sessionIds: [course.sessions[1]!.id],
        substituteLecturerId: lecB.id,
        splits: [
          { lecturerId: lecA.id, amountCents: 100000, days: 2, note: '' },
          { lecturerId: lecB.id, amountCents: 100000, days: 2, note: '' },
        ],
      },
      client.db,
    )
    expect(substituted.payoutSplits?.length).toBe(2)

    // Edit fee -> splits should reconcile to sum 300000
    updateCourse(
      adminActor,
      course.id,
      { lecturerPayoutMode: 'fixed', lecturerPayoutValue: 300000 },
      client.db,
    )
    const summary = getFinanceSummary(adminActor, 2027, client.db)
    if (summary.role === 'admin') {
      const aRow = summary.perLecturer.find((r) => r.lecturerId === lecA.id)
      const bRow = summary.perLecturer.find((r) => r.lecturerId === lecB.id)
      expect(aRow?.totalFeeCents).toBe(150000)
      expect(bRow?.totalFeeCents).toBe(150000)
      expect(aRow?.taughtDays).toBe(2)
      expect(bRow?.taughtDays).toBe(2)
    } else {
      throw new Error('Expected admin finance summary')
    }

    // Company block cleans pending applications and substitute sessions on future courses
    const openCourse = createCourse(
      adminActor,
      {
        companyId: comp.id,
        title: 'Apply Course',
        description: 'Desc',
        className: '',
        labels: [],
        currency: 'EUR',
        claimMode: 'apply',
        status: 'published',
        requiresExam: false,
        requiresCertification: false,
        accessType: 'company_credentials',
        credentialsProvided: false,
        companyPriceCents: 200000,
        lecturerPayoutMode: 'auto',
        internalNotes: '',
        sessions: [
          { startDate: '2027-07-01', endDate: '2027-07-02', startTime: '09:00', endTime: '17:00' },
        ],
        saveAsTemplate: false,
      },
      client.db,
    )
    const lecBActor: SessionActor = {
      id: lecB.id,
      email: lecB.email,
      name: lecB.name,
      role: 'lecturer',
      companyId: null,
      isLecturer: true,
      canBookCourses: true,
    }
    applyForCourse(lecBActor, openCourse.id, { note: 'Interested', withdraw: false }, client.db)
    blockLecturerForCompany(adminActor, comp.id, { lecturerId: lecB.id, reason: 'Test' }, client.db)
    const rawOpen = client.db.select().from(courses).where(eq(courses.id, openCourse.id)).get()
    expect(rawOpen?.applicantsJson).toContain('"rejected"')

    // Shared label promoted to global so company deletion cannot strip other company's courses
    const comp2 = createCompany(
      adminActor,
      {
        code: 'SP2',
        name: 'Second Corp',
        contactPerson: 'Max',
        contactEmail: 'max@sp2.test',
        phone: '',
        description: '',
        defaultHasCredentials: false,
        defaultLecturerPayoutMode: 'auto',
      },
      client.db,
    )
    client.db.transaction((tx) => {
      ensureLabelsExistInTx(tx, ['Python'], comp.id, adminActor.id)
      ensureLabelsExistInTx(tx, ['Python'], comp2.id, adminActor.id)
    })
    const lbl = client.db.select().from(courseLabels).where(eq(courseLabels.name, 'Python')).get()
    expect(lbl?.companyId).toBeNull()
    expect(() => deleteLabel(adminActor, lbl!.id, client.db)).not.toThrow()
  })

  test('protects invoice-linked PDFs, blocks draft ratings/invoices, and rejects unlinked company session', () => {
    const comp = createCompany(
      adminActor,
      {
        code: 'SEC',
        name: 'Sec Corp',
        contactPerson: 'Boss',
        contactEmail: 'boss@sec.test',
        phone: '',
        description: '',
        defaultHasCredentials: false,
        defaultLecturerPayoutMode: 'auto',
      },
      client.db,
    )
    const lec = createUser(
      adminActor,
      {
        email: 'lec@sec.test',
        name: 'Sec Lec',
        role: 'lecturer',
        isLecturer: true,
        canBookCourses: true,
        useDefaultPassword: false,
        sendInvite: false,
        payoutMode: 'fixed',
        payoutValue: 100000,
      },
      'hash',
      client.db,
    )
    const lecActor: SessionActor = {
      id: lec.id,
      email: lec.email,
      name: lec.name,
      role: 'lecturer',
      companyId: null,
      isLecturer: true,
      canBookCourses: true,
    }
    const storedName = `lecturers/${lec.id}/invoice/inv.pdf`
    writeStoredFile(filesDir, storedName, new Uint8Array([37, 80, 68, 70]))
    expect(existsSync(join(filesDir, storedName))).toBe(true)

    const { replacedStoredNames: _r, ...fileDto } = createFileRecord(
      lecActor,
      {
        category: 'invoice',
        originalName: 'inv.pdf',
        storedName,
        mimeType: 'application/pdf',
        sizeBytes: 4,
      },
      client.db,
    )
    const draftCourse = createCourse(
      adminActor,
      {
        companyId: comp.id,
        lecturerId: lec.id,
        title: 'Draft Course',
        description: 'Desc',
        className: '',
        labels: [],
        currency: 'EUR',
        claimMode: 'instant',
        status: 'draft',
        requiresExam: false,
        requiresCertification: false,
        accessType: 'company_credentials',
        credentialsProvided: false,
        companyPriceCents: 200000,
        lecturerPayoutMode: 'auto',
        internalNotes: '',
        sessions: [
          { startDate: '2027-08-01', endDate: '2027-08-02', startTime: '09:00', endTime: '17:00' },
        ],
        saveAsTemplate: false,
      },
      client.db,
    )
    expect(() =>
      createRating(
        adminActor,
        { lecturerId: lec.id, courseId: draftCourse.id, stars: 5, comment: 'Too early' },
        client.db,
      ),
    ).toThrow(DaoError)

    expect(() =>
      createInvoice(
        lecActor,
        {
          invoiceNumber: 'RE-2027-DRAFT',
          courseId: draftCourse.id,
          fileId: fileDto.id,
          amountCents: 100000,
          currency: 'EUR',
          dueDate: '2027-08-15',
          notes: '',
        },
        undefined,
        client.db,
      ),
    ).toThrow(DaoError)

    const assignedCourse = updateCourse(
      adminActor,
      draftCourse.id,
      { status: 'assigned' },
      client.db,
    )
    createRating(
      adminActor,
      { lecturerId: lec.id, courseId: assignedCourse.id, stars: 5, comment: 'Great' },
      client.db,
    )
    expect(() =>
      createRating(
        adminActor,
        { lecturerId: lec.id, courseId: assignedCourse.id, stars: 4, comment: 'Duplicate' },
        client.db,
      ),
    ).toThrow(DaoError)

    createInvoice(
      lecActor,
      {
        invoiceNumber: 'RE-2027-001',
        courseId: assignedCourse.id,
        fileId: fileDto.id,
        amountCents: 100000,
        currency: 'EUR',
        dueDate: '2027-08-15',
        notes: '',
      },
      undefined,
      client.db,
    )
    expect(
      client.db.select().from(invoices).where(eq(invoices.fileId, fileDto.id)).all().length,
    ).toBe(1)
    expect(() => deleteFileRecord(lecActor, fileDto.id, client.db)).toThrow(DaoError)

    // Verify orphaned company user (companyId = null) fails session check
    const orphanId = 'usr-orphan-comp'
    const now = new Date().toISOString()
    client.db
      .insert(users)
      .values({
        id: orphanId,
        email: 'orphan@sec.test',
        name: 'Orphan',
        role: 'company',
        companyId: null,
        passwordHash: 'hash',
        isActive: true,
        sessionVersion: 1,
        icsToken: 'ics-orphan',
        createdAt: now,
        updatedAt: now,
      })
      .run()
    expect(verifySessionUser(orphanId, 1, client.db)).toBeNull()
    expect(client.db.select().from(files).where(eq(files.id, fileDto.id)).all().length).toBe(1)

    // Deactivating user succeeds & blocks session
    updateUserStatus(adminActor, lec.id, false, client.db)
    expect(verifySessionUser(lec.id, 2, client.db)).toBeNull()
  })
})
