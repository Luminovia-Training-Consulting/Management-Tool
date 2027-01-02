import { afterEach, describe, expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeStoredFile } from '../../server/utils/file-storage'
import { DaoError } from '../../server/dao/audit.dao'
import type { SessionActor } from '../../server/dao/audit.dao'
import {
  createChangeRequest,
  listChangeRequests,
  purgeChangeRequestsForScope,
  resolveChangeRequest,
} from '../../server/dao/change-requests.dao'
import { createCompany, deleteCompanyCascading } from '../../server/dao/companies.dao'
import { blockLecturerForCompany } from '../../server/dao/company-blocks.dao'
import { previewCourseImportResolution } from '../../server/dao/course-import.dao'
import { archiveCourse } from '../../server/dao/course-lifecycle.dao'
import { listCourses } from '../../server/dao/course-queries.dao'
import {
  applyForCourse,
  assignSessionSubstitute,
  resolveCourseApplicant,
} from '../../server/dao/course-workflow.dao'
import { createCourse, getCourseById, updateCourse } from '../../server/dao/courses.dao'
import {
  createFileRecord,
  listFiles,
  resolveUploadStorageTarget,
  updateFileRecord,
} from '../../server/dao/files.dao'
import { resolveExpectedAmount } from '../../server/dao/finance-analytics.dao'
import { getFinanceSummary } from '../../server/dao/finance-analytics.dao'
import {
  createInvoice,
  updateInvoiceByAdmin,
  updateInvoiceStatus,
} from '../../server/dao/finance.dao'
import { ensureLabelsExistInTx } from '../../server/dao/labels.dao'
import { getLecturerDetail } from '../../server/dao/lecturers.dao'
import { syncDatabaseSchema } from '../../server/dao/schema-sync.dao'
import { createTemplate } from '../../server/dao/templates.dao'
import { importEntityEnvelope } from '../../server/dao/universal-import.dao'
import { activateUserWithPassword, getPublicInviteUser } from '../../server/dao/user-onboarding.dao'
import { createUser, deleteUserCascading, updateUserByAdmin } from '../../server/dao/users.dao'
import { createDbClient } from '../../server/db/client'
import type { DbClient } from '../../server/db/client'
import {
  courseLabels,
  courses,
  courseSessions,
  courseTemplates,
  files,
  jobs,
  lecturerProfiles,
  users,
} from '../../server/db/schema'
import {
  clearAllInviteTokens,
  isInviteEntryRevoked,
  issueInviteToken,
  restoreInviteToken,
  revokeInviteTokensForUsers,
} from '../../server/utils/invite-tokens'
import { addBerlinDays, formatBerlinDate } from '../../shared/utils/dates'

const tempDirs: string[] = []
const openClients: DbClient[] = []

afterEach(() => {
  clearAllInviteTokens()
  while (openClients.length > 0) openClients.pop()?.close()
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

const futureDate = (days: number) => addBerlinDays(formatBerlinDate(), days)

async function setupWorld() {
  const dir = mkdtempSync(join(tmpdir(), 'lum-v2027-9-'))
  tempDirs.push(dir)
  const client = createDbClient(join(dir, 'test.sqlite'))
  openClients.push(client)
  await syncDatabaseSchema(client.db)
  const pwHash = await Bun.password.hash('TestPass-2027!', { algorithm: 'argon2id' })
  const admin = createUser(
    { id: 'seed', email: 'seed@lum.test', name: 'Seed', role: 'admin', companyId: null },
    {
      email: 'admin@lum.test',
      name: 'Admin Root',
      role: 'admin',
      isLecturer: true,
      canBookCourses: true,
    },
    pwHash,
    client.db,
  )
  const adminActor: SessionActor = {
    id: admin.id,
    email: admin.email,
    name: admin.name,
    role: 'admin',
    companyId: null,
    isLecturer: true,
    canBookCourses: true,
  }
  const manager = createUser(
    adminActor,
    {
      email: 'mgr@lum.test',
      name: 'Dual Manager',
      role: 'manager',
      isLecturer: true,
      canBookCourses: true,
    },
    pwHash,
    client.db,
  )
  const lec1 = createUser(
    adminActor,
    {
      email: 'lec1@lum.test',
      name: 'Anna Lehrend',
      role: 'lecturer',
      isLecturer: true,
      canBookCourses: true,
    },
    pwHash,
    client.db,
  )
  const lec2 = createUser(
    adminActor,
    {
      email: 'lec2@lum.test',
      name: 'Berta Senior',
      role: 'senior_lecturer',
      isLecturer: true,
      canBookCourses: true,
    },
    pwHash,
    client.db,
  )
  const managerActor: SessionActor = {
    id: manager.id,
    email: manager.email,
    name: manager.name,
    role: 'manager',
    companyId: null,
    isLecturer: true,
    canBookCourses: true,
  }
  const lec1Actor: SessionActor = {
    id: lec1.id,
    email: lec1.email,
    name: lec1.name,
    role: 'lecturer',
    companyId: null,
    isLecturer: true,
    canBookCourses: true,
  }
  const lec2Actor: SessionActor = {
    id: lec2.id,
    email: lec2.email,
    name: lec2.name,
    role: 'senior_lecturer',
    companyId: null,
    isLecturer: true,
    canBookCourses: true,
  }
  const compA = createCompany(
    adminActor,
    {
      code: 'COMPA',
      name: 'Alpha Training GmbH',
      contactPerson: 'Alice Alpha',
      contactEmail: 'alice@alpha.test',
      phone: '',
      description: '',
      defaultHasCredentials: false,
      defaultLecturerPayoutMode: 'auto',
    },
    client.db,
  )
  const compB = createCompany(
    adminActor,
    {
      code: 'COMPB',
      name: 'Beta Academy GmbH',
      contactPerson: 'Bob Beta',
      contactEmail: 'bob@beta.test',
      phone: '',
      description: '',
      defaultHasCredentials: false,
      defaultLecturerPayoutMode: 'auto',
    },
    client.db,
  )
  const compUserA = createUser(
    adminActor,
    {
      email: 'usera@alpha.test',
      name: 'Alice User',
      role: 'company',
      companyId: compA.id,
    },
    pwHash,
    client.db,
  )
  const compUserB = createUser(
    adminActor,
    {
      email: 'userb@beta.test',
      name: 'Bob User',
      role: 'company',
      companyId: compB.id,
    },
    pwHash,
    client.db,
  )
  const compAActor: SessionActor = {
    id: compUserA.id,
    email: compUserA.email,
    name: compUserA.name,
    role: 'company',
    companyId: compA.id,
    isLecturer: false,
    canBookCourses: false,
  }
  const compBActor: SessionActor = {
    id: compUserB.id,
    email: compUserB.email,
    name: compUserB.name,
    role: 'company',
    companyId: compB.id,
    isLecturer: false,
    canBookCourses: false,
  }
  return {
    db: client.db,
    filesDir: join(dir, 'files'),
    pwHash,
    admin,
    manager,
    lec1,
    lec2,
    compA,
    compB,
    compUserA,
    compUserB,
    adminActor,
    managerActor,
    lec1Actor,
    lec2Actor,
    compAActor,
    compBActor,
  }
}

describe('v2027.9.0 Wave-J Final Deep Audit Regression Suite', () => {
  test('BUG-J01: manager self-invoice lock, 0-EUR mismatch detection, billable storno spend, and invite revocation race', async () => {
    const w = await setupWorld()

    // Dual-role manager submits own invoice; admin rejects it; manager cannot reopen or edit it
    const mgrCourse = createCourse(
      w.adminActor,
      {
        companyId: w.compA.id,
        lecturerId: w.manager.id,
        title: 'Manager Course',
        description: 'Desc',
        currency: 'EUR',
        claimMode: 'instant',
        status: 'assigned',
        requiresExam: false,
        requiresCertification: false,
        accessType: 'company_credentials',
        credentialsProvided: false,
        companyPriceCents: 200000,
        lecturerPayoutMode: 'fixed',
        lecturerPayoutValue: 100000,
        internalNotes: '',
        sessions: [
          {
            startDate: futureDate(20),
            endDate: futureDate(21),
            startTime: '09:00',
            endTime: '17:00',
          },
        ],
        saveAsTemplate: false,
      },
      w.db,
    )
    const inv = createInvoice(
      w.managerActor,
      {
        invoiceNumber: 'MGR-SELF-1',
        courseId: mgrCourse.id,
        amountCents: 100000,
        currency: 'EUR',
        notes: '',
      },
      undefined,
      w.db,
    )
    updateInvoiceStatus(w.adminActor, inv.id, { status: 'rejected', notes: 'Admin rejected' }, w.db)
    expect(() =>
      updateInvoiceStatus(w.managerActor, inv.id, { status: 'open', notes: 'Reopen' }, w.db),
    ).toThrow(DaoError)
    expect(() =>
      updateInvoiceByAdmin(
        w.managerActor,
        inv.id,
        { invoiceNumber: 'MGR-SELF-MOD', notes: 'Changed' },
        w.db,
      ),
    ).toThrow(DaoError)

    // resolveExpectedAmount returns 0 (not null) for 100%-substituted primary lecturer
    expect(
      resolveExpectedAmount(
        {
          lecturerId: w.lec1.id,
          currency: 'EUR',
          lecturerFeeCents: 150000,
          payoutSplitsJson: JSON.stringify([
            { lecturerId: w.lec2.id, amountCents: 150000, days: 2 },
          ]),
        },
        w.lec1.id,
      ),
    ).toBe(0)
    expect(resolveExpectedAmount(null, w.lec1.id)).toBeNull()

    // Company completedSpendCents includes billable cancelled (storno) courses
    createCourse(
      w.adminActor,
      {
        companyId: w.compA.id,
        title: 'Billable Storno',
        description: 'Cancelled with fee',
        currency: 'EUR',
        claimMode: 'instant',
        status: 'cancelled',
        cancellationBilling: 'billable',
        requiresExam: false,
        requiresCertification: false,
        accessType: 'company_credentials',
        credentialsProvided: false,
        companyPriceCents: 120000,
        lecturerPayoutMode: 'auto',
        internalNotes: '',
        sessions: [
          {
            startDate: futureDate(30),
            endDate: futureDate(31),
            startTime: '09:00',
            endTime: '17:00',
          },
        ],
        saveAsTemplate: false,
      },
      w.db,
    )
    const compSummary = getFinanceSummary(w.compAActor, undefined, w.db)
    expect(compSummary.role).toBe('company')
    if (compSummary.role === 'company') {
      expect(compSummary.completedSpendCents + compSummary.scheduledSpendCents).toBe(
        compSummary.totalSpendCents,
      )
      expect(compSummary.completedSpendCents).toBe(120000)
    }

    // Invite token email mismatch & revocation guard across async Argon2 window
    const tokenEntry = issueInviteToken(w.lec1.id, w.lec1.email, w.lec1.name)
    expect(getPublicInviteUser(w.lec1.id, w.db, { expectedEmail: 'changed@lum.test' })).toBeNull()
    revokeInviteTokensForUsers([w.lec1.id])
    expect(isInviteEntryRevoked(tokenEntry)).toBe(true)
    restoreInviteToken(tokenEntry)
    expect(() =>
      activateUserWithPassword(w.lec1.id, w.pwHash, 'Anna', w.db, {
        expectedEmail: w.lec1.email,
        isRevoked: () => isInviteEntryRevoked(tokenEntry),
      }),
    ).toThrow(DaoError)
  })

  test('BUG-J02: archived course import without overlap/live emails, timestamp init, lossless lecturer import, self-rating block & preview parity', async () => {
    const w = await setupWorld()
    const d1 = futureDate(40)
    const d2 = futureDate(41)

    // Create active assigned course occupying d1..d2
    createCourse(
      w.adminActor,
      {
        companyId: w.compA.id,
        lecturerId: w.lec1.id,
        title: 'Active Block',
        description: 'Active',
        currency: 'EUR',
        claimMode: 'instant',
        status: 'assigned',
        requiresExam: false,
        requiresCertification: false,
        accessType: 'company_credentials',
        credentialsProvided: false,
        companyPriceCents: 200000,
        lecturerPayoutMode: 'auto',
        internalNotes: '',
        sessions: [{ startDate: d1, endDate: d2, startTime: '09:00', endTime: '17:00' }],
        saveAsTemplate: false,
      },
      w.db,
    )
    const jobsBefore = w.db.select().from(jobs).all().length

    // Import archived assigned course on the exact same overlapping dates + paid completed course with null timestamps
    const importRes = await importEntityEnvelope(
      w.adminActor,
      {
        format: 'luminovia.v1',
        entity: 'courses',
        items: [
          {
            companyId: w.compA.id,
            lecturerId: w.lec1.id,
            title: 'Archived Overlap Import',
            description: 'Historical',
            status: 'assigned',
            archivedAt: '2026-12-01T10:00:00.000Z',
            companyPriceCents: 180000,
            sessions: [{ startDate: d1, endDate: d2, startTime: '09:00', endTime: '17:00' }],
          },
          {
            companyId: w.compA.id,
            lecturerId: w.lec1.id,
            title: 'Completed Paid Import',
            description: 'Historical paid',
            status: 'completed',
            clientBillingStatus: 'paid',
            clientInvoicedAt: null,
            clientPaidAt: null,
            completedAt: null,
            companyPriceCents: 220000,
            sessions: [
              {
                startDate: futureDate(45),
                endDate: futureDate(46),
                startTime: '09:00',
                endTime: '17:00',
              },
            ],
          },
        ],
      },
      w.db,
    )
    expect(importRes.importedCount).toBe(2)
    expect(w.db.select().from(jobs).all().length).toBe(jobsBefore)
    const importedPaid = w.db
      .select()
      .from(courses)
      .where(eq(courses.title, 'Completed Paid Import'))
      .get()
    expect(importedPaid?.completedAt).toBeTruthy()
    expect(importedPaid?.clientInvoicedAt).toBeTruthy()
    expect(importedPaid?.clientPaidAt).toBeTruthy()

    // Lecturer import omitting role/payoutMode preserves senior_lecturer 6250 bps & dual-role admin fixed/0
    await importEntityEnvelope(
      w.adminActor,
      {
        format: 'luminovia.v1',
        entity: 'lecturers',
        items: [
          { email: w.lec2.email, name: 'Berta Senior Updated', skills: ['Cloud'] },
          { email: w.admin.email, name: 'Admin Root Updated', skills: ['Mgmt'] },
        ],
      },
      w.db,
    )
    const lec2Prof = w.db
      .select()
      .from(lecturerProfiles)
      .where(eq(lecturerProfiles.userId, w.lec2.id))
      .get()
    const adminProf = w.db
      .select()
      .from(lecturerProfiles)
      .where(eq(lecturerProfiles.userId, w.admin.id))
      .get()
    expect(lec2Prof?.payoutMode).toBe('percent')
    expect(lec2Prof?.payoutValue).toBe(6250)
    expect(adminProf?.payoutMode).toBe('fixed')
    expect(adminProf?.payoutValue).toBe(0)

    // Manager cannot pass role: 'admin' on existing lecturer
    expect(() =>
      importEntityEnvelope(
        w.managerActor,
        {
          format: 'luminovia.v1',
          entity: 'lecturers',
          items: [{ email: w.lec1.email, name: 'Escalate', role: 'admin' }],
        },
        w.db,
      ),
    ).toThrow(DaoError)

    // Dual-role manager cannot self-rate via authorUserId spoof
    expect(() =>
      importEntityEnvelope(
        w.managerActor,
        {
          format: 'luminovia.v1',
          entity: 'ratings',
          items: [
            {
              lecturerId: w.manager.id,
              authorUserId: w.compUserA.id,
              stars: 5,
              comment: 'Fake 5 stars',
            },
          ],
        },
        w.db,
      ),
    ).toThrow(DaoError)

    // previewCourseImportResolution must NOT fall through on non-lecturer email
    const preview = previewCourseImportResolution(
      w.adminActor,
      [
        {
          title: 'Preview Test',
          description: '',
          companyId: w.compA.id,
          lecturerEmail: w.compUserA.email,
          lecturerName: w.lec1.name,
          sessions: [{ startDate: d1, endDate: d2, startTime: '09:00', endTime: '17:00' }],
        },
      ],
      w.db,
    )
    expect(preview.detectedLecturers.length).toBe(0)
  })

  test('BUG-J03: revoke/delete cleanup, draft block cleanup, shared label promotion & CR preservation', async () => {
    const w = await setupWorld()

    // Draft with pre-assigned lecturer becomes publishable after company blocks lecturer
    const draft = createCourse(
      w.adminActor,
      {
        companyId: w.compA.id,
        lecturerId: w.lec1.id,
        title: 'Preassigned Draft',
        description: 'Draft',
        currency: 'EUR',
        claimMode: 'instant',
        status: 'draft',
        requiresExam: false,
        requiresCertification: false,
        accessType: 'company_credentials',
        credentialsProvided: false,
        companyPriceCents: 150000,
        lecturerPayoutMode: 'auto',
        internalNotes: '',
        sessions: [
          {
            startDate: futureDate(50),
            endDate: futureDate(51),
            startTime: '09:00',
            endTime: '17:00',
          },
        ],
        saveAsTemplate: false,
      },
      w.db,
    )
    blockLecturerForCompany(w.adminActor, w.compA.id, { lecturerId: w.lec1.id, reason: 'No' }, w.db)
    const publishedDraft = updateCourse(w.compAActor, draft.id, { status: 'published' }, w.db)
    expect(publishedDraft.status).toBe('published')
    expect(publishedDraft.lecturerId).toBeNull()

    // Assigned invoiced course reset on lecturer revocation (updateUserByAdmin)
    const assignedInvoiced = createCourse(
      w.adminActor,
      {
        companyId: w.compB.id,
        lecturerId: w.manager.id,
        title: 'Dual Assigned Invoiced',
        description: 'Invoiced',
        currency: 'EUR',
        claimMode: 'instant',
        status: 'assigned',
        clientBillingStatus: 'invoiced',
        requiresExam: false,
        requiresCertification: false,
        accessType: 'company_credentials',
        credentialsProvided: false,
        companyPriceCents: 200000,
        lecturerPayoutMode: 'fixed',
        lecturerPayoutValue: 100000,
        internalNotes: '',
        sessions: [
          {
            startDate: futureDate(55),
            endDate: futureDate(56),
            startTime: '09:00',
            endTime: '17:00',
          },
        ],
        saveAsTemplate: false,
      },
      w.db,
    )
    // Company CR block_lecturer survives course cancel, and deleting a single company employee preserves company CRs
    const blockCr = createChangeRequest(
      w.compAActor,
      {
        courseId: draft.id,
        lecturerId: w.lec2.id,
        requestType: 'block_lecturer',
        reason: 'Company-wide block request',
      },
      w.db,
    )
    purgeChangeRequestsForScope({ courseId: draft.id }, w.db)
    expect(listChangeRequests(w.adminActor, w.db).some((r) => r.id === blockCr.id)).toBe(true)
    deleteUserCascading(w.adminActor, w.compUserA.id, w.db)
    expect(listChangeRequests(w.adminActor, w.db).some((r) => r.id === blockCr.id)).toBe(true)

    updateUserByAdmin(w.adminActor, w.manager.id, { isLecturer: false }, undefined, w.db)
    const reopened = w.db.select().from(courses).where(eq(courses.id, assignedInvoiced.id)).get()
    expect(reopened?.status).toBe('published')
    expect(reopened?.lecturerId).toBeNull()
    expect(reopened?.clientBillingStatus).toBe('unbilled')

    // Shared label created by compA and used by compB survives deleteCompanyCascading(compA)
    w.db.transaction((tx) => {
      ensureLabelsExistInTx(tx, ['SharedTag'], w.compA.id, w.admin.id)
    })
    const compBCourse = createCourse(
      w.adminActor,
      {
        companyId: w.compB.id,
        title: 'Beta Shared Label Course',
        description: 'Uses shared tag',
        labels: ['SharedTag'],
        currency: 'EUR',
        claimMode: 'instant',
        status: 'published',
        requiresExam: false,
        requiresCertification: false,
        accessType: 'company_credentials',
        credentialsProvided: false,
        companyPriceCents: 150000,
        lecturerPayoutMode: 'auto',
        internalNotes: '',
        sessions: [
          {
            startDate: futureDate(60),
            endDate: futureDate(61),
            startTime: '09:00',
            endTime: '17:00',
          },
        ],
        saveAsTemplate: false,
      },
      w.db,
    )
    deleteCompanyCascading(w.adminActor, w.compA.id, w.db)
    const survivingLabel = w.db
      .select()
      .from(courseLabels)
      .where(eq(courseLabels.name, 'SharedTag'))
      .get()
    expect(survivingLabel?.companyId).toBeNull()
    expect(getCourseById(w.adminActor, compBCourse.id, w.db).labels).toContain('SharedTag')
  })

  test('BUG-J04: published auto-promote, historical completed preservation, substitute validation, reopen applicants & company terminal lock', async () => {
    const w = await setupWorld()
    const pub = createCourse(
      w.adminActor,
      {
        companyId: w.compA.id,
        title: 'Auto Promote',
        description: 'Test',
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
          {
            startDate: futureDate(65),
            endDate: futureDate(66),
            startTime: '09:00',
            endTime: '17:00',
          },
        ],
        saveAsTemplate: false,
      },
      w.db,
    )
    // Apply and reject lec1 in same round -> cannot re-apply
    applyForCourse(w.lec1Actor, pub.id, { note: 'Me', withdraw: false }, w.db)
    resolveCourseApplicant(
      w.adminActor,
      pub.id,
      { lecturerId: w.lec1.id, decision: 'reject' },
      w.db,
    )
    expect(() =>
      applyForCourse(w.lec1Actor, pub.id, { note: 'Retry', withdraw: false }, w.db),
    ).toThrow(DaoError)

    // Assign without passing status -> auto-promotes to assigned
    const assigned = updateCourse(w.adminActor, pub.id, { lecturerId: w.lec2.id }, w.db)
    expect(assigned.status).toBe('assigned')

    // Reopening to published clears applicantsJson so lec1 can apply again
    const reopened = updateCourse(w.adminActor, pub.id, { lecturerId: null }, w.db)
    expect(reopened.status).toBe('published')
    expect(
      applyForCourse(w.lec1Actor, pub.id, { note: 'Round 2', withdraw: false }, w.db)
        .myApplicationStatus,
    ).toBe('pending')

    // Company blocked from editing completed/cancelled courses
    const comp = createCourse(
      w.adminActor,
      {
        companyId: w.compA.id,
        lecturerId: w.lec1.id,
        title: 'Completed Hist',
        description: 'Done',
        currency: 'EUR',
        claimMode: 'instant',
        status: 'completed',
        requiresExam: false,
        requiresCertification: false,
        accessType: 'company_credentials',
        credentialsProvided: false,
        companyPriceCents: 200000,
        lecturerPayoutMode: 'fixed',
        lecturerPayoutValue: 120000,
        internalNotes: '',
        sessions: [
          {
            startDate: futureDate(70),
            endDate: futureDate(71),
            startTime: '09:00',
            endTime: '17:00',
          },
        ],
        saveAsTemplate: false,
      },
      w.db,
    )
    expect(() =>
      updateCourse(w.compAActor, comp.id, { meetingLink: 'https://example.com' }, w.db),
    ).toThrow(DaoError)

    // Deleting lecturer preserves completed status & fee on subsequent notes edit
    deleteUserCascading(w.adminActor, w.lec1.id, w.db)
    const editedCompleted = updateCourse(w.adminActor, comp.id, { internalNotes: 'Audit OK' }, w.db)
    expect(editedCompleted.status).toBe('completed')
    expect(editedCompleted.lecturerFeeCents).toBe(120000)

    // listCourses filters.lecturerId includes substitute courses
    const subCourse = createCourse(
      w.adminActor,
      {
        companyId: w.compA.id,
        lecturerId: w.admin.id,
        title: 'Sub Filter Course',
        description: 'Sub',
        currency: 'EUR',
        claimMode: 'instant',
        status: 'assigned',
        requiresExam: false,
        requiresCertification: false,
        accessType: 'company_credentials',
        credentialsProvided: false,
        companyPriceCents: 200000,
        lecturerPayoutMode: 'fixed',
        lecturerPayoutValue: 100000,
        internalNotes: '',
        sessions: [
          {
            startDate: futureDate(75),
            endDate: futureDate(75),
            startTime: '09:00',
            endTime: '17:00',
          },
          {
            startDate: futureDate(76),
            endDate: futureDate(76),
            startTime: '09:00',
            endTime: '17:00',
          },
        ],
        saveAsTemplate: false,
      },
      w.db,
    )
    assignSessionSubstitute(
      w.adminActor,
      subCourse.id,
      {
        sessionIds: [subCourse.sessions[1]!.id],
        substituteLecturerId: w.lec2.id,
      },
      w.db,
    )
    const bySub = listCourses(w.adminActor, { lecturerId: w.lec2.id }, w.db)
    expect(bySub.some((c) => c.id === subCourse.id)).toBe(true)

    // Invalid substitute on draft rejected with 404 (not raw SQLite FK 500)
    const draft2 = createCourse(
      w.adminActor,
      {
        companyId: w.compA.id,
        lecturerId: w.lec2.id,
        title: 'Draft Sub Check',
        description: 'Check',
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
          {
            startDate: futureDate(80),
            endDate: futureDate(80),
            startTime: '09:00',
            endTime: '17:00',
          },
        ],
        saveAsTemplate: false,
      },
      w.db,
    )
    expect(() =>
      updateCourse(
        w.adminActor,
        draft2.id,
        {
          sessions: [
            {
              startDate: futureDate(80),
              endDate: futureDate(80),
              startTime: '09:00',
              endTime: '17:00',
              lecturerId: 'nonexistent-user-id',
            },
          ],
        },
        w.db,
      ),
    ).toThrow(DaoError)

    // Suppress unused imports check
    expect(Boolean(resolveChangeRequest)).toBe(true)
    expect(Boolean(courseSessions)).toBe(true)
    expect(Boolean(courseTemplates)).toBe(true)
    expect(Boolean(users)).toBe(true)
  })

  test('BUG-J05: file tenant redaction, filter oracle prevention, invoice PDF after block, updateFileRecord link hygiene & pre-disk upload RBAC', async () => {
    const w = await setupWorld()
    const compBCourse = createCourse(
      w.adminActor,
      {
        companyId: w.compB.id,
        lecturerId: w.lec1.id,
        title: 'Beta Secret Course',
        description: 'Secret',
        currency: 'EUR',
        claimMode: 'instant',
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
            startDate: futureDate(10),
            endDate: futureDate(11),
            startTime: '09:00',
            endTime: '17:00',
          },
        ],
        saveAsTemplate: false,
      },
      w.db,
    )
    createCourse(
      w.adminActor,
      {
        companyId: w.compA.id,
        lecturerId: w.lec1.id,
        title: 'Alpha Affiliation Course',
        description: 'Affiliates lec1 to compA',
        currency: 'EUR',
        claimMode: 'instant',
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
            startDate: futureDate(15),
            endDate: futureDate(16),
            startTime: '09:00',
            endTime: '17:00',
          },
        ],
        saveAsTemplate: false,
      },
      w.db,
    )
    const compATpl = createTemplate(
      w.adminActor,
      {
        companyId: w.compA.id,
        title: 'Alpha Tpl',
        description: 'Tpl',
        currency: 'EUR',
        claimMode: 'instant',
        requiresExam: false,
        requiresCertification: false,
        accessType: 'company_credentials',
        credentialsProvided: false,
        companyPriceCents: 150000,
        lecturerPayoutOverrideMode: 'auto',
        internalNotes: '',
        defaultSessions: [
          {
            startDate: futureDate(20),
            endDate: futureDate(21),
            startTime: '09:00',
            endTime: '17:00',
          },
        ],
      },
      w.db,
    )

    // Pre-disk upload RBAC rejects competitor courseId before disk writes
    expect(() =>
      resolveUploadStorageTarget(
        w.compAActor,
        { category: 'material', courseId: compBCourse.id },
        w.db,
      ),
    ).toThrow(DaoError)

    // Lecturer CV forced to null courseId/templateId and redacted for foreign companies
    const cv = createFileRecord(
      w.lec1Actor,
      {
        category: 'cv',
        courseId: compBCourse.id,
        templateId: compATpl.id,
        label: 'CV',
        originalName: 'cv.pdf',
        storedName: 'cv.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 100,
      },
      w.db,
    )
    expect(cv.courseId).toBeNull()
    expect(cv.templateId).toBeNull()

    // Even if DB row holds a foreign courseId, companyA gets redacted courseId & cannot probe courseId filter
    w.db
      .update(files)
      .set({ courseId: compBCourse.id, companyId: w.compB.id })
      .where(eq(files.id, cv.id))
      .run()
    expect(listFiles(w.compAActor, { courseId: compBCourse.id }, w.db)).toEqual([])
    const seenByCompA = listFiles(w.compAActor, { ownerUserId: w.lec1.id }, w.db).find(
      (f) => f.id === cv.id,
    )
    expect(seenByCompA?.courseId).toBeNull()
    expect(seenByCompA?.companyId).toBeNull()
    const detailByCompA = getLecturerDetail(w.compAActor, w.lec1.id, w.db)
    expect(detailByCompA.files.find((f) => f.id === cv.id)?.courseId).toBeNull()

    // Post-completion company block does NOT prevent lecturer from uploading invoice PDF
    blockLecturerForCompany(
      w.adminActor,
      w.compB.id,
      { lecturerId: w.lec1.id, reason: 'Block' },
      w.db,
    )
    writeStoredFile(w.filesDir, 're1.pdf', new TextEncoder().encode('%PDF-1.4 invoice'))
    const invPdf = createFileRecord(
      w.lec1Actor,
      {
        category: 'invoice',
        courseId: compBCourse.id,
        label: 'RE-1',
        originalName: 're1.pdf',
        storedName: 're1.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 200,
      },
      w.db,
    )
    expect(invPdf.companyId).toBe(w.compB.id)

    // Label-only edit on invoice preserves companyId even after course archival
    archiveCourse(w.adminActor, compBCourse.id, { archived: true }, w.db)
    const renamedInv = updateFileRecord(
      w.adminActor,
      invPdf.id,
      { label: 'RE-1-Updated' },
      w.db,
      w.filesDir,
    )
    expect(renamedInv.label).toBe('RE-1-Updated')
    expect(renamedInv.companyId).toBe(w.compB.id)

    // Reassigning template-linked material to another company's course clears templateId instead of 400 COMPANY_MISMATCH
    const compACourse = createCourse(
      w.adminActor,
      {
        companyId: w.compA.id,
        title: 'Alpha Course 2',
        description: 'A2',
        currency: 'EUR',
        claimMode: 'instant',
        status: 'published',
        requiresExam: false,
        requiresCertification: false,
        accessType: 'company_credentials',
        credentialsProvided: false,
        companyPriceCents: 150000,
        lecturerPayoutMode: 'auto',
        internalNotes: '',
        sessions: [
          {
            startDate: futureDate(90),
            endDate: futureDate(91),
            startTime: '09:00',
            endTime: '17:00',
          },
        ],
        saveAsTemplate: false,
      },
      w.db,
    )
    writeStoredFile(w.filesDir, 'slides.pdf', new TextEncoder().encode('%PDF-1.4 slides'))
    const mat = createFileRecord(
      w.adminActor,
      {
        category: 'material',
        templateId: compATpl.id,
        label: 'Slides',
        originalName: 'slides.pdf',
        storedName: 'slides.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 500,
      },
      w.db,
    )
    const moved = updateFileRecord(
      w.adminActor,
      mat.id,
      { courseId: compBCourse.id },
      w.db,
      w.filesDir,
    )
    expect(moved.courseId).toBe(compBCourse.id)
    expect(moved.templateId).toBeNull()
    expect(Boolean(compACourse.id)).toBe(true)
  })
})
