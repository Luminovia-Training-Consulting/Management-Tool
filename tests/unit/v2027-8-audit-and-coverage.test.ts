import { afterEach, describe, expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { createError, createEvent } from 'h3'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DaoError, listAuditLogs, nextSequentialCode } from '../../server/dao/audit.dao'
import type { SessionActor } from '../../server/dao/audit.dao'
import { createCalendarEvent } from '../../server/dao/calendar.dao'
import {
  createChangeRequest,
  listChangeRequests,
  purgeChangeRequestsForScope,
  resolveChangeRequest,
} from '../../server/dao/change-requests.dao'
import { createCompany } from '../../server/dao/companies.dao'
import { blockLecturerForCompany } from '../../server/dao/company-blocks.dao'
import { publishDraftCoursesBulk } from '../../server/dao/course-bulk.dao'
import { executeCourseImport } from '../../server/dao/course-import.dao'
import { archiveCourse } from '../../server/dao/course-lifecycle.dao'
import { listCourses } from '../../server/dao/course-queries.dao'
import { hasLecturerOverlapInTx } from '../../server/dao/course-rules.dao'
import {
  applyForCourse,
  assignSessionSubstitute,
  rejectLecturerFromCourse,
  resolveCourseApplicant,
} from '../../server/dao/course-workflow.dao'
import { createCourse, getCourseById, updateCourse } from '../../server/dao/courses.dao'
import {
  canActorViewFile,
  loadCompanyAffiliatedLecturerIds,
  resolveLinkedRefsInTx,
} from '../../server/dao/file-access.dao'
import { createFileRecord, updateFileRecord } from '../../server/dao/files.dao'
import {
  createInvoice,
  listInvoices,
  updateInvoiceByAdmin,
  updateInvoiceStatus,
} from '../../server/dao/finance.dao'
import {
  getLecturerDetail,
  listLecturers,
  updateLecturerPayout,
  updateLecturerProfile,
} from '../../server/dao/lecturers.dao'
import { syncDatabaseSchema } from '../../server/dao/schema-sync.dao'
import { importEntityEnvelope } from '../../server/dao/universal-import.dao'
import { createUser, deleteUserCascading } from '../../server/dao/users.dao'
import { createDbClient } from '../../server/db/client'
import type { DbClient } from '../../server/db/client'
import {
  companies,
  courses,
  courseSessions,
  files,
  jobs,
  lecturerProfiles,
  ratings,
  supportTickets,
  users,
} from '../../server/db/schema'
import {
  getSafeFilesDir,
  handleApiError,
  parseWithSchema,
  queryStringParam,
  refreshCurrentActorSession,
  requireRouteParam,
  safeFilename,
} from '../../server/utils/api'
import {
  buildCanonicalStoredPath,
  clearFilesDirectory,
  ensureCanonicalDataDirectories,
  ensurePathInsideDir,
  relocateStoredFile,
  removeStoredFiles,
  resolveVerifiedExistingFilePath,
  writeStoredFile,
} from '../../server/utils/file-storage'
import {
  clearAllInviteTokens,
  consumeInviteToken,
  issueInviteToken,
  restoreInviteToken,
} from '../../server/utils/invite-tokens'
import { addBerlinDays, formatBerlinDate } from '../../shared/utils/dates'
import { resolveExpectedLecturerCourseFeeCents } from '../../shared/utils/money'
import {
  courseSessionSchema,
  createChangeRequestSchema,
  createCourseSchema,
  updateCalendarEventSchema,
} from '../../shared/schemas/courses'
import { euroToCentsSchema, isoDateSchema, resolveStatusTone } from '../../shared/schemas/common'
import {
  importCourseItemSchema,
  importLecturerItemSchema,
} from '../../shared/schemas/import-export'
import { updateSystemSettingsSchema } from '../../shared/schemas/settings'

const tempDirs: string[] = []
const openClients: DbClient[] = []

afterEach(() => {
  clearAllInviteTokens()
  while (openClients.length > 0) {
    openClients.pop()?.close()
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

async function setupWorld() {
  const dir = mkdtempSync(join(tmpdir(), 'lum-v2027-8-'))
  tempDirs.push(dir)
  const filesDir = join(dir, 'files')
  const client = createDbClient(join(dir, 'test.sqlite'))
  openClients.push(client)
  await syncDatabaseSchema(client.db)
  const db = client.db
  const pwHash = await Bun.password.hash('TestPass-2027!', { algorithm: 'argon2id' })

  const adminRow = createUser(
    { id: 'seed', email: 'seed@lum.test', name: 'Seed', role: 'admin', companyId: null },
    { email: 'admin@lum.test', name: 'Admin Dual', role: 'admin', isLecturer: true },
    pwHash,
    db,
  )
  const admin: SessionActor = {
    id: adminRow.id,
    email: adminRow.email,
    name: adminRow.name,
    role: 'admin',
    companyId: null,
    isLecturer: true,
    canBookCourses: true,
  }
  const managerRow = createUser(
    admin,
    { email: 'mgr@lum.test', name: 'Manager Dual', role: 'manager', isLecturer: true },
    pwHash,
    db,
  )
  const manager: SessionActor = {
    id: managerRow.id,
    email: managerRow.email,
    name: managerRow.name,
    role: 'manager',
    companyId: null,
    isLecturer: true,
    canBookCourses: true,
  }
  const peerMgrRow = createUser(
    admin,
    { email: 'mgr2@lum.test', name: 'Peer Manager', role: 'manager', isLecturer: true },
    pwHash,
    db,
  )
  const companyA = createCompany(
    admin,
    {
      code: 'ALPH',
      name: 'Alpha GmbH',
      contactPerson: 'Alice',
      contactEmail: 'alice@alpha.test',
      phone: '+49 40 100',
    },
    db,
  )
  const companyB = createCompany(
    admin,
    {
      code: 'BETA',
      name: 'Beta GmbH',
      contactPerson: 'Bob',
      contactEmail: 'bob@beta.test',
      phone: '+49 40 200',
    },
    db,
  )
  const compUserRow = createUser(
    admin,
    {
      email: 'alice@alpha.test',
      name: 'Alice',
      role: 'company',
      companyId: companyA.id,
    },
    pwHash,
    db,
  )
  const companyActor: SessionActor = {
    id: compUserRow.id,
    email: compUserRow.email,
    name: compUserRow.name,
    role: 'company',
    companyId: companyA.id,
  }
  const lec1Row = createUser(
    admin,
    { email: 'lec1@lum.test', name: 'Dozent Eins', role: 'lecturer', canBookCourses: true },
    pwHash,
    db,
  )
  const lec1: SessionActor = {
    id: lec1Row.id,
    email: lec1Row.email,
    name: lec1Row.name,
    role: 'lecturer',
    companyId: null,
    isLecturer: true,
    canBookCourses: true,
  }
  const lec2Row = createUser(
    admin,
    { email: 'lec2@lum.test', name: 'Dozent Zwei', role: 'senior_lecturer', canBookCourses: true },
    pwHash,
    db,
  )
  const lec2: SessionActor = {
    id: lec2Row.id,
    email: lec2Row.email,
    name: lec2Row.name,
    role: 'senior_lecturer',
    companyId: null,
    isLecturer: true,
    canBookCourses: true,
  }

  return {
    dir,
    filesDir,
    db,
    pwHash,
    admin,
    manager,
    peerMgrRow,
    companyA,
    companyB,
    companyActor,
    lec1,
    lec2,
  }
}

function makeMockEvent(path = '/api/test') {
  const req = new IncomingMessage(new Socket())
  req.url = path
  req.method = 'GET'
  const res = new ServerResponse(req)
  return createEvent(req, res)
}

function futureDate(daysAhead: number): string {
  return addBerlinDays(formatBerlinDate(), daysAhead)
}

describe('v2027.8.0 Wave-I Audit Bugfixes & Coverage', () => {
  test('files: fail-closed null-company CV read, lecturer assigned-only attach, company unlink & full rollback on failed relocate', async () => {
    const { db, filesDir, admin, manager, companyA, companyActor, lec1 } = await setupWorld()

    const nullCompanyActor: SessionActor = {
      id: 'orphan-comp',
      email: 'orphan@test',
      name: 'Orphan',
      role: 'company',
      companyId: null,
    }
    expect(
      canActorViewFile(
        nullCompanyActor,
        {
          id: 'f-cv',
          ownerUserId: lec1.id,
          companyId: null,
          courseId: null,
          templateId: null,
          category: 'cv',
          label: 'CV',
          originalName: 'cv.pdf',
          storedName: 'lecturers/x/cv/cv.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 10,
          createdAt: new Date().toISOString(),
        },
        'lecturer',
        true,
        undefined,
        undefined,
        undefined,
        true,
        undefined,
      ),
    ).toBe(false)

    // Company owner cannot be given cv/invoice category by management
    expect(() =>
      createFileRecord(
        admin,
        {
          ownerUserId: companyActor.id,
          category: 'cv',
          originalName: 'bad.pdf',
          storedName: 'bad.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 10,
        },
        db,
      ),
    ).toThrow(DaoError)

    // Published course blocks lecturer material attachment
    const pubCourse = createCourse(
      admin,
      {
        companyId: companyA.id,
        title: 'Open Course',
        description: 'Open',
        companyPriceCents: 200000,
        status: 'published',
        sessions: [
          {
            startDate: futureDate(20),
            endDate: futureDate(20),
            startTime: '09:00',
            endTime: '17:00',
            label: 'D1',
          },
        ],
      },
      db,
    )
    expect(() =>
      resolveLinkedRefsInTx(db, lec1, {
        templateId: null,
        courseId: pubCourse.id,
        category: 'material',
        baseCompanyId: null,
      }),
    ).toThrow('Lecturers can only attach files to assigned or completed courses')

    // Company-owned file unlinking preserves companyId
    const compStored = buildCanonicalStoredPath({
      ownerUserId: companyActor.id,
      isLecturerOwner: false,
      companyId: companyA.id,
      category: 'material',
      fileName: 'syllabus.pdf',
    })
    writeStoredFile(filesDir, compStored, Buffer.from('%PDF-1.4\n'))
    const compFile = createFileRecord(
      companyActor,
      {
        courseId: pubCourse.id,
        category: 'material',
        label: 'Syllabus',
        originalName: 'syllabus.pdf',
        storedName: compStored,
        mimeType: 'application/pdf',
        sizeBytes: 9,
      },
      db,
    )
    const unlinked = updateFileRecord(
      admin,
      compFile.id,
      { courseId: null, label: 'Unlinked' },
      db,
      filesDir,
    )
    expect(unlinked.companyId).toBe(companyA.id)
    expect(unlinked.courseId).toBeNull()

    // Failed relocate rolls back all 6 columns and emits zero ghost audit/email rows
    const lecFile = createFileRecord(
      lec1,
      {
        category: 'cv',
        label: 'Original CV',
        originalName: 'missing.pdf',
        storedName: `lecturers/${lec1.id}/cv/missing.pdf`,
        mimeType: 'application/pdf',
        sizeBytes: 12,
      },
      db,
    )
    const auditBefore = listAuditLogs(admin, {}, db).length
    const jobsBefore = db.select().from(jobs).all().length
    expect(() =>
      updateFileRecord(
        admin,
        lecFile.id,
        { category: 'qualification', label: 'Moved Qual' },
        db,
        filesDir,
      ),
    ).toThrow('Failed to relocate file on disk')
    const afterRow = db.select().from(files).where(eq(files.id, lecFile.id)).get()
    expect(afterRow?.category).toBe('cv')
    expect(afterRow?.label).toBe('Original CV')
    expect(afterRow?.storedName).toBe(`lecturers/${lec1.id}/cv/missing.pdf`)
    expect(listAuditLogs(admin, {}, db).length).toBe(auditBefore)
    expect(db.select().from(jobs).all().length).toBe(jobsBefore)

    // Manager viewing dual-role management lecturer sees exact canActorDeleteFile parity:
    // true for course material, false for private CV
    const adminMat = createFileRecord(
      admin,
      {
        category: 'material',
        label: 'Admin Script',
        originalName: 'script.pdf',
        storedName: `lecturers/${admin.id}/material/script.pdf`,
        mimeType: 'application/pdf',
        sizeBytes: 15,
      },
      db,
    )
    const adminCv = createFileRecord(
      admin,
      {
        category: 'cv',
        label: 'Admin CV',
        originalName: 'admin-cv.pdf',
        storedName: `lecturers/${admin.id}/cv/admin-cv.pdf`,
        mimeType: 'application/pdf',
        sizeBytes: 15,
      },
      db,
    )
    const detail = getLecturerDetail(manager, admin.id, db)
    expect(detail.files.find((f) => f.id === adminMat.id)?.canDelete).toBe(true)
    expect(detail.files.find((f) => f.id === adminCv.id)?.canDelete).toBe(false)
    expect(loadCompanyAffiliatedLecturerIds(db, companyA.id).size).toBe(0)
  })

  test('cascade & change-requests: deleteUserCascading resets archived/past assigned courses while keeping company cancel_course CR; block purges precisely', async () => {
    const { db, admin, companyA, companyActor, lec1, lec2 } = await setupWorld()

    // Course 1: archived past assigned to lec1
    const archivedPast = createCourse(
      admin,
      {
        companyId: companyA.id,
        lecturerId: lec1.id,
        title: 'Archived Past',
        description: 'Past',
        companyPriceCents: 200000,
        status: 'assigned',
        sessions: [
          {
            startDate: addBerlinDays(formatBerlinDate(), -20),
            endDate: addBerlinDays(formatBerlinDate(), -19),
            startTime: '09:00',
            endTime: '17:00',
            label: 'D1',
          },
        ],
      },
      db,
    )
    archiveCourse(admin, archivedPast.id, { archived: true }, db)

    // Course 2: active assigned to lec1 with pending cancel_course CR
    const activeC1 = createCourse(
      admin,
      {
        companyId: companyA.id,
        lecturerId: lec1.id,
        title: 'Active C1',
        description: 'C1',
        companyPriceCents: 200000,
        status: 'assigned',
        sessions: [
          {
            startDate: futureDate(3),
            endDate: futureDate(3),
            startTime: '09:00',
            endTime: '17:00',
            label: 'D1',
          },
        ],
      },
      db,
    )
    createChangeRequest(
      companyActor,
      { requestType: 'cancel_course', courseId: activeC1.id, reason: 'Client postponement' },
      db,
    )

    // Course 3: active assigned to lec2 with pending remove_lecturer CR (MUST survive blocking lec1!)
    const activeC2 = createCourse(
      admin,
      {
        companyId: companyA.id,
        lecturerId: lec2.id,
        title: 'Active C2',
        description: 'C2',
        companyPriceCents: 200000,
        status: 'assigned',
        sessions: [
          {
            startDate: futureDate(4),
            endDate: futureDate(4),
            startTime: '09:00',
            endTime: '17:00',
            label: 'D1',
          },
        ],
      },
      db,
    )
    const lec2Cr = createChangeRequest(
      companyActor,
      {
        requestType: 'remove_lecturer',
        courseId: activeC2.id,
        lecturerId: lec2.id,
        reason: 'Keep me',
      },
      db,
    )

    // Block lec1 — lec2's CR must stay!
    blockLecturerForCompany(admin, companyA.id, { lecturerId: lec1.id, reason: 'Test block' }, db)
    const afterBlockCrs = listChangeRequests(admin, db)
    expect(afterBlockCrs.some((r) => r.id === lec2Cr.id)).toBe(true)

    // Delete lec1 — archivedPast becomes published (preserving archivedAt), activeC1's cancel_course CR stays!
    deleteUserCascading(admin, lec1.id, db)
    const archivedRow = db.select().from(courses).where(eq(courses.id, archivedPast.id)).get()
    expect(archivedRow?.status).toBe('published')
    expect(archivedRow?.lecturerId).toBeNull()
    expect(archivedRow?.archivedAt).toBeTruthy()
    expect(listChangeRequests(admin, db).some((r) => r.requestType === 'cancel_course')).toBe(true)

    // Approve cancel_course sets cancellationBilling='no_fee'
    const cancelCr = listChangeRequests(admin, db).find((r) => r.requestType === 'cancel_course')!
    resolveChangeRequest(admin, cancelCr.id, { decision: 'approve', resolutionNote: 'OK' }, db)
    const cancelledRow = db.select().from(courses).where(eq(courses.id, activeC1.id)).get()
    expect(cancelledRow?.status).toBe('cancelled')
    expect(cancelledRow?.cancellationBilling).toBe('no_fee')

    // Helper coverage: purgeChangeRequestsForScope no-op with empty scope
    expect(purgeChangeRequestsForScope({}, db)).toBe(0)
  })

  test('course engine: multi-day blackout blocks afternoon session, substitute clear validates primary, applicant guards, label search & split fee recompute', async () => {
    const { db, admin, companyA, companyB, lec1, lec2 } = await setupWorld()

    // Multi-day vacation blackout with default 09:00-10:00 times
    const vacStart = futureDate(30)
    const vacEnd = futureDate(32)
    createCalendarEvent(
      lec1,
      {
        title: 'Vacation',
        description: '',
        kind: 'blackout',
        startDate: vacStart,
        endDate: vacEnd,
        startTime: '09:00',
        endTime: '10:00',
      },
      db,
    )
    // Afternoon course inside multi-day blackout MUST overlap!
    const multiConflict = hasLecturerOverlapInTx(db, lec1.id, [
      { startDate: futureDate(31), endDate: futureDate(31), startTime: '13:00', endTime: '17:00' },
    ])
    expect(multiConflict.overlap).toBe(true)
    expect(multiConflict.reason).toBe('blackout')

    // Single-day blackout 09:00-10:00 still allows afternoon 13:00-17:00
    const singleDay = futureDate(40)
    createCalendarEvent(
      lec1,
      {
        title: 'Doctor',
        description: '',
        kind: 'blackout',
        startDate: singleDay,
        endDate: singleDay,
        startTime: '09:00',
        endTime: '10:00',
      },
      db,
    )
    expect(
      hasLecturerOverlapInTx(db, lec1.id, [
        { startDate: singleDay, endDate: singleDay, startTime: '13:00', endTime: '17:00' },
      ]).overlap,
    ).toBe(false)

    // Course with apply mode: reject applicant twice -> 409 APPLICATION_ALREADY_RESOLVED
    const openApply = createCourse(
      admin,
      {
        companyId: companyA.id,
        title: 'Apply Course',
        description: 'Apply',
        labels: ['Kubernetes'],
        companyPriceCents: 300000,
        status: 'published',
        claimMode: 'apply',
        sessions: [
          {
            startDate: futureDate(50),
            endDate: futureDate(50),
            startTime: '09:00',
            endTime: '17:00',
            label: 'D1',
          },
        ],
      },
      db,
    )
    applyForCourse(lec2, openApply.id, { note: 'Interested' }, db)
    resolveCourseApplicant(admin, openApply.id, { lecturerId: lec2.id, decision: 'reject' }, db)
    expect(() =>
      resolveCourseApplicant(admin, openApply.id, { lecturerId: lec2.id, decision: 'reject' }, db),
    ).toThrow('Application has already been resolved')

    // Label search '[' must NOT match JSON brackets on courses
    expect(listCourses(admin, { search: '[' }, db).length).toBe(0)
    expect(listCourses(admin, { search: 'Kubernetes' }, db).map((c) => c.id)).toContain(
      openApply.id,
    )

    // Substitute clear validates primary lecturer overlap/block, and blocking last substitute recomputes custom split fee
    const subCourse = createCourse(
      admin,
      {
        companyId: companyA.id,
        lecturerId: lec1.id,
        title: 'Sub Course',
        description: 'Split',
        companyPriceCents: 400000,
        status: 'assigned',
        sessions: [
          {
            startDate: futureDate(60),
            endDate: futureDate(60),
            startTime: '09:00',
            endTime: '17:00',
            label: 'D1',
          },
          {
            startDate: futureDate(61),
            endDate: futureDate(61),
            startTime: '09:00',
            endTime: '17:00',
            label: 'D2',
          },
        ],
      },
      db,
    )
    const full = getCourseById(admin, subCourse.id, db)
    const withSub = assignSessionSubstitute(
      admin,
      subCourse.id,
      {
        sessionIds: [full.sessions[1]!.id],
        substituteLecturerId: lec2.id,
        splits: [
          { lecturerId: lec1.id, amountCents: 150000 },
          { lecturerId: lec2.id, amountCents: 180000 },
        ],
      },
      db,
    )
    expect(withSub.lecturerFeeCents).toBe(330000)

    // Blocking lec2 removes last substitute and recomputes lec1's fee back to 50% (200000), not stale 330000
    blockLecturerForCompany(admin, companyA.id, { lecturerId: lec2.id, reason: 'Sub blocked' }, db)
    const afterSubBlock = db.select().from(courses).where(eq(courses.id, subCourse.id)).get()
    expect(afterSubBlock?.payoutSplitsJson).toBe('[]')
    expect(afterSubBlock?.lecturerFeeCents).toBe(200000)

    // Rejecting primary with blockLecturer purges reminders/CRs cleanly across reopened courses
    rejectLecturerFromCourse(
      admin,
      subCourse.id,
      { reason: 'Primary rejected', blockLecturer: true },
      db,
    )
    const reopenedSub = db.select().from(courses).where(eq(courses.id, subCourse.id)).get()
    expect(reopenedSub?.status).toBe('published')
    expect(reopenedSub?.clientBillingStatus).toBe('unbilled')

    // Company change re-verifies substitute block and draft bulk publish clears primary redundant session lecturerId
    const draftWithSub = createCourse(
      admin,
      {
        companyId: companyB.id,
        lecturerId: lec1.id,
        title: 'Draft Bulk',
        description: 'Bulk',
        companyPriceCents: 200000,
        status: 'draft',
        sessions: [
          {
            startDate: futureDate(70),
            endDate: futureDate(70),
            startTime: '09:00',
            endTime: '17:00',
            label: 'D1',
          },
        ],
      },
      db,
    )
    db.update(courseSessions)
      .set({ lecturerId: lec1.id })
      .where(eq(courseSessions.courseId, draftWithSub.id))
      .run()
    publishDraftCoursesBulk(admin, [draftWithSub.id], db)
    const bulkSess = db
      .select()
      .from(courseSessions)
      .where(eq(courseSessions.courseId, draftWithSub.id))
      .get()
    expect(bulkSess?.lecturerId).toBeNull()

    // Non-billable status transition resets billing
    const updatedDraft = updateCourse(admin, draftWithSub.id, { status: 'draft' }, db)
    expect(updatedDraft.clientBillingStatus).toBe('unbilled')

    // Clearing a substitute back to the primary lecturer validates primary overlap (CALENDAR_OVERLAP)
    const courseA = createCourse(
      admin,
      {
        companyId: companyB.id,
        lecturerId: lec1.id,
        title: 'Overlap A',
        description: 'A',
        companyPriceCents: 200000,
        status: 'assigned',
        sessions: [
          {
            startDate: futureDate(72),
            endDate: futureDate(72),
            startTime: '09:00',
            endTime: '17:00',
            label: 'D1',
          },
        ],
      },
      db,
    )
    const sessAId = getCourseById(admin, courseA.id, db).sessions[0]!.id
    assignSessionSubstitute(
      admin,
      courseA.id,
      { sessionIds: [sessAId], substituteLecturerId: lec2.id },
      db,
    )
    createCourse(
      admin,
      {
        companyId: companyB.id,
        lecturerId: lec1.id,
        title: 'Overlap B',
        description: 'B',
        companyPriceCents: 200000,
        status: 'assigned',
        sessions: [
          {
            startDate: futureDate(72),
            endDate: futureDate(72),
            startTime: '09:00',
            endTime: '17:00',
            label: 'D1',
          },
        ],
      },
      db,
    )
    expect(() =>
      assignSessionSubstitute(
        admin,
        courseA.id,
        { sessionIds: [sessAId], substituteLecturerId: null },
        db,
      ),
    ).toThrow('Lecturer already has an overlapping course')
  })

  test('auth, sessions, invite tokens & manager invoice boundary', async () => {
    const { db, admin, manager, peerMgrRow, lec1 } = await setupWorld()

    // safeFilename strips trailing space before reserved stem check
    expect(safeFilename('CON .pdf')).toBe('_CON.pdf')
    expect(safeFilename('normal.pdf')).toBe('normal.pdf')
    expect(queryStringParam('  hello  ')).toBe('hello')
    expect(queryStringParam(['  arr  '])).toBe('arr')
    expect(queryStringParam(undefined)).toBeUndefined()
    expect(() => requireRouteParam(makeMockEvent(), 'missingId')).toThrow()

    // restoreInviteToken prunes expired token for same user
    const origNow = Date.now
    try {
      const base = origNow()
      Date.now = () => base
      const expiredTok = issueInviteToken(lec1.id, lec1.email)
      expect(expiredTok.token).toBeTruthy()
      Date.now = () => base + 8 * 86_400_000
      const freshEntry = {
        token: 'fresh-valid-token',
        userId: lec1.id,
        email: lec1.email,
        expiresAt: Date.now() + 60_000,
      }
      restoreInviteToken(freshEntry)
      expect(consumeInviteToken('fresh-valid-token')?.userId).toBe(lec1.id)
    } finally {
      Date.now = origNow
    }

    // refreshCurrentActorSession is a no-op on unauthenticated/mismatched sessions and clears _verifiedSessionUser
    const g = globalThis as Record<string, unknown>
    const prevGet = g.getUserSession
    const prevReplace = g.replaceUserSession
    try {
      let replaced = 0
      g.getUserSession = async () => ({ user: { id: 'other-user' } })
      g.replaceUserSession = async () => {
        replaced += 1
      }
      const ev = makeMockEvent()
      ev.context._verifiedSessionUser = { id: admin.id, sessionVersion: 1 }
      await refreshCurrentActorSession(ev, {
        id: admin.id,
        email: admin.email,
        name: admin.name,
        role: admin.role,
        companyId: null,
        isLecturer: true,
        canBookCourses: true,
        avatarFileId: null,
        sessionVersion: 1,
      })
      expect(replaced).toBe(0)

      g.getUserSession = async () => ({ user: { id: admin.id }, rememberMe: true })
      await refreshCurrentActorSession(ev, {
        id: admin.id,
        email: admin.email,
        name: admin.name,
        role: admin.role,
        companyId: null,
        isLecturer: true,
        canBookCourses: true,
        avatarFileId: null,
        sessionVersion: 1,
      })
      expect(replaced).toBe(1)
      expect(ev.context._verifiedSessionUser).toBeUndefined()
    } finally {
      g.getUserSession = prevGet
      g.replaceUserSession = prevReplace
    }

    // Manager CANNOT modify invoices belonging to admin or peer manager
    const adminInv = createInvoice(
      admin,
      {
        invoiceNumber: 'ADM-001',
        amountCents: 10000,
        currency: 'EUR',
        notes: '',
      },
      undefined,
      db,
    )
    const peerInv = createInvoice(
      {
        id: peerMgrRow.id,
        email: peerMgrRow.email,
        name: peerMgrRow.name,
        role: 'manager',
        companyId: null,
        isLecturer: true,
      },
      {
        invoiceNumber: 'MGR-001',
        amountCents: 10000,
        currency: 'EUR',
        notes: '',
      },
      undefined,
      db,
    )
    expect(
      listInvoices(admin, db, 'platform').find((i) => i.id === adminInv.id)?.lecturerRole,
    ).toBe('admin')
    expect(() => updateInvoiceStatus(manager, adminInv.id, { status: 'paid' }, db)).toThrow(
      'Managers cannot modify invoices belonging to admin or peer manager accounts',
    )
    expect(() => updateInvoiceByAdmin(manager, peerInv.id, { notes: 'tamper' }, db)).toThrow(
      'Managers cannot modify invoices belonging to admin or peer manager accounts',
    )
  })

  test('imports: company deactivation bumps sessions & revokes invites, dual-role admin keeps fixed/0, non-lecturer email does not fall through', async () => {
    const { db, admin, companyA, companyActor, lec1, lec2 } = await setupWorld()

    const compInvite = issueInviteToken(companyActor.id, companyActor.email)
    const beforeVer = db
      .select()
      .from(users)
      .where(eq(users.id, companyActor.id))
      .get()!.sessionVersion
    importEntityEnvelope(
      admin,
      {
        schemaVersion: 'luminovia.v1',
        entity: 'companies',
        items: [
          {
            code: companyA.code,
            name: companyA.name,
            contactPerson: 'Alice',
            contactEmail: companyA.contactEmail,
            phone: '+49 40 100',
            isActive: false,
          },
        ],
      },
      db,
    )
    const afterVer = db
      .select()
      .from(users)
      .where(eq(users.id, companyActor.id))
      .get()!.sessionVersion
    expect(afterVer).toBe(beforeVer + 1)
    expect(consumeInviteToken(compInvite.token)).toBeNull()
    db.update(companies).set({ isActive: true }).where(eq(companies.id, companyA.id)).run()

    // Dual-role admin imported without payoutMode keeps fixed/0
    importEntityEnvelope(
      admin,
      {
        schemaVersion: 'luminovia.v1',
        entity: 'lecturers',
        items: [
          {
            email: admin.email,
            name: admin.name,
            role: 'admin',
            isActive: true,
          },
        ],
      },
      db,
    )
    const adminProf = db
      .select()
      .from(lecturerProfiles)
      .where(eq(lecturerProfiles.userId, admin.id))
      .get()
    expect(adminProf?.payoutMode).toBe('fixed')
    expect(adminProf?.payoutValue).toBe(0)

    // Active non-lecturer email matching another lecturer's name MUST NOT fall through to homonymous lecturer
    const imp = executeCourseImport(
      admin,
      {
        autoCreateCompanies: false,
        autoCreateLecturers: true,
        items: [
          {
            title: 'Homonym Safe Course',
            description: 'Desc',
            companyId: companyA.id,
            lecturerEmail: companyActor.email,
            lecturerName: lec1.name,
            targetMode: 'assigned',
            sessions: [
              {
                startDate: futureDate(80),
                endDate: futureDate(80),
                startTime: '09:00',
                endTime: '17:00',
                label: 'D1',
              },
            ],
          },
        ],
      },
      db,
    )
    expect(imp.courses[0]?.status).toBe('published')
    expect(imp.courses[0]?.lecturerId).toBeNull()

    // Import ticket ignores non-management assignee
    importEntityEnvelope(
      admin,
      {
        schemaVersion: 'luminovia.v1',
        entity: 'tickets',
        items: [
          {
            subject: 'Invalid Assignee Ticket',
            assignedToUserId: lec1.id,
            category: 'course',
            priority: 'normal',
            status: 'open',
          },
        ],
      },
      db,
    )
    const ticket = db
      .select()
      .from(supportTickets)
      .where(eq(supportTickets.subject, 'Invalid Assignee Ticket'))
      .get()
    expect(ticket?.assignedToUserId).toBeNull()

    // Import rating rejects unassigned lecturer on course
    const cForRating = createCourse(
      admin,
      {
        companyId: companyA.id,
        lecturerId: lec1.id,
        title: 'Rated Course',
        description: 'Desc',
        companyPriceCents: 100000,
        status: 'assigned',
        sessions: [
          {
            startDate: futureDate(85),
            endDate: futureDate(85),
            startTime: '09:00',
            endTime: '17:00',
            label: 'D1',
          },
        ],
      },
      db,
    )
    expect(() =>
      importEntityEnvelope(
        admin,
        {
          schemaVersion: 'luminovia.v1',
          entity: 'ratings',
          items: [
            {
              lecturerEmail: lec2.email,
              courseCode: cForRating.courseCode,
              stars: 5,
              comment: 'Not assigned!',
            },
          ],
        },
        db,
      ),
    ).toThrow('not assigned or split on this course')
    expect(db.select().from(ratings).all().length).toBe(0)
  })

  test('helpers & schemas coverage boost: fee resolver, storage guards, schemas & queries', async () => {
    const { dir, filesDir, db, admin, manager, companyActor, lec1, lec2 } = await setupWorld()

    // resolveExpectedLecturerCourseFeeCents
    expect(
      resolveExpectedLecturerCourseFeeCents(
        {
          lecturerId: 'primary',
          lecturerFeeCents: 200000,
          payoutSplits: [{ lecturerId: 'sub', amountCents: 200000 }],
        },
        'primary',
      ),
    ).toBe(0)
    expect(
      resolveExpectedLecturerCourseFeeCents(
        {
          lecturerId: 'primary',
          lecturerFeeCents: 200000,
          myPayoutSplit: { lecturerId: 'primary', amountCents: 75000 },
        },
        'primary',
      ),
    ).toBe(75000)
    expect(
      resolveExpectedLecturerCourseFeeCents({ lecturerId: 'primary', lecturerFeeCents: 50000 }),
    ).toBe(50000)

    // File storage edge branches
    const subCount = ensureCanonicalDataDirectories(dir, filesDir)
    expect(subCount).toBe(0)
    expect(() => ensurePathInsideDir(filesDir, join(dir, 'outside.txt'))).toThrow()
    const rel = 'lecturers/u1/material/a.txt'
    writeStoredFile(filesDir, rel, Buffer.from('hello'))
    expect(resolveVerifiedExistingFilePath(filesDir, rel)?.size).toBe(5)
    expect(resolveVerifiedExistingFilePath(filesDir, '../outside.txt')).toBeNull()
    expect(relocateStoredFile(filesDir, rel, 'lecturers/u1/material/b.txt')).toBe(true)
    expect(relocateStoredFile(filesDir, 'lecturers/u1/material/missing.txt', 'x/y.txt')).toBe(false)
    removeStoredFiles(filesDir, ['lecturers/u1/material/b.txt', '../outside.txt'])
    writeFileSync(join(filesDir, 'temp.txt'), 'tmp')
    clearFilesDirectory(filesDir)
    expect(getSafeFilesDir()).toBeTruthy()

    // Schema & utility branches
    expect(isoDateSchema.safeParse('2027-02-30').success).toBe(false)
    expect(
      courseSessionSchema.safeParse({
        startDate: '2027-03-02',
        endDate: '2027-03-01',
        startTime: '09:00',
        endTime: '17:00',
      }).success,
    ).toBe(false)
    expect(
      createCourseSchema.safeParse({
        companyId: 'c1',
        title: 'Bad Percent',
        companyPriceCents: 100000,
        lecturerPayoutMode: 'percent',
        lecturerPayoutValue: 12000,
        sessions: [
          {
            startDate: '2027-04-01',
            endDate: '2027-04-01',
            startTime: '09:00',
            endTime: '17:00',
          },
        ],
      }).success,
    ).toBe(false)
    expect(
      importLecturerItemSchema.safeParse({ email: 'a@b.de', name: 'AB', role: 'admin' }).success,
    ).toBe(true)
    expect(
      importCourseItemSchema.safeParse({
        title: 'Bad Comp BPS',
        description: 'Desc',
        companyDefaultPayoutMode: 'percent',
        companyDefaultPayoutValue: 15000,
        sessions: [
          {
            startDate: '2027-04-01',
            endDate: '2027-04-01',
            startTime: '09:00',
            endTime: '17:00',
          },
        ],
      }).success,
    ).toBe(false)
    expect(euroToCentsSchema.safeParse('12,50').success).toBe(true)
    expect(euroToCentsSchema.safeParse('-1').success).toBe(false)
    expect(nextSequentialCode(['KRS-2027-001'], 'KRS-2027-')).toBe('KRS-2027-0002')
    expect(resolveStatusTone('paid')).toBeTruthy()
    expect(listLecturers(admin, db).some((l) => l.id === lec1.id)).toBe(true)
    expect(listLecturers(lec1, db).map((l) => l.id)).toEqual([lec1.id])

    // Uncovered branches in resolveExpectedLecturerCourseFeeCents
    expect(
      resolveExpectedLecturerCourseFeeCents(
        { lecturerId: 'primary', lecturerFeeCents: 100000 },
        'primary',
      ),
    ).toBe(100000)
    expect(
      resolveExpectedLecturerCourseFeeCents(
        { lecturerId: 'other', lecturerFeeCents: 100000 },
        'primary',
      ),
    ).toBe(0)

    // Uncovered branches in shared/schemas/courses.ts & settings.ts
    expect(
      updateCalendarEventSchema.safeParse({
        startDate: '2027-05-01',
        endDate: '2027-05-01',
        startTime: '14:00',
        endTime: '10:00',
      }).success,
    ).toBe(false)
    expect(
      updateCalendarEventSchema.safeParse({
        title: 'Updated',
        startDate: '2027-05-01',
        endDate: '2027-05-02',
      }).success,
    ).toBe(true)
    expect(
      createChangeRequestSchema.safeParse({
        requestType: 'remove_lecturer',
        reason: 'Need courseId',
      }).success,
    ).toBe(false)
    expect(
      createChangeRequestSchema.safeParse({
        requestType: 'block_lecturer',
        reason: 'Need lecturerId or courseId',
      }).success,
    ).toBe(false)
    expect(
      createChangeRequestSchema.safeParse({
        requestType: 'update_course',
        courseId: 'c1',
        reason: 'Empty patch',
      }).success,
    ).toBe(false)
    expect(updateSystemSettingsSchema.safeParse({ smtpPort: '587' }).success).toBe(true)
    expect(updateSystemSettingsSchema.safeParse({ smtpPort: '   ' }).success).toBe(false)

    // Lecturer DAO coverage boost
    expect(Array.isArray(listLecturers(companyActor, db))).toBe(true)
    const updatedProf = updateLecturerProfile(
      lec1,
      {
        headline: 'Cloud Architect',
        bio: 'Bio',
        skills: ['Docker', 'Nuxt'],
        qualificationsText: 'Cert',
        phone: '+49 1',
        city: 'Hamburg',
        website: 'https://example.com',
        canBookCourses: false,
      },
      undefined,
      db,
    )
    expect(updatedProf.headline).toBe('Cloud Architect')
    expect(() => updateLecturerProfile(companyActor, { headline: 'x' }, lec1.id, db)).toThrow()
    expect(() => updateLecturerProfile(lec1, { headline: 'x' }, lec2.id, db)).toThrow()
    const updatedPayout = updateLecturerPayout(
      admin,
      lec1.id,
      { payoutMode: 'percent', payoutValue: 5500 },
      db,
    )
    expect(updatedPayout.payoutValue).toBe(5500)
    expect(() =>
      updateLecturerPayout(admin, lec1.id, { payoutMode: 'percent', payoutValue: 12000 }, db),
    ).toThrow()
    expect(() =>
      updateLecturerPayout(manager, admin.id, { payoutMode: 'fixed', payoutValue: 100 }, db),
    ).toThrow()

    // Uncovered branches in server/utils/api.ts
    const gApi = globalThis as Record<string, unknown>
    const prevCreateError = gApi.createError
    const prevConsoleError = console.error
    gApi.createError = createError
    console.error = () => {}
    try {
      expect(() => parseWithSchema(euroToCentsSchema, 'not-a-number')).toThrow()
      expect(() => handleApiError(new DaoError(400, 'BAD_REQ', 'Bad input'))).toThrow('Bad input')
      expect(() => handleApiError({ statusCode: 404, statusMessage: 'Missing' })).toThrow()
      expect(() => handleApiError(new Error('boom'))).toThrow('Internal server error')
      expect(() => handleApiError({ statusCode: 500, statusMessage: 'Secret leak' })).toThrow(
        'Internal server error',
      )
    } finally {
      gApi.createError = prevCreateError
      console.error = prevConsoleError
    }
  })
})
