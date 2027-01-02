import { describe, expect, test } from 'bun:test'
import { DaoError, enqueueEmailInTx } from '../../server/dao/audit.dao'
import type { SessionActor } from '../../server/dao/audit.dao'
import {
  createCompany,
  deleteCompanyCascading,
  getCompanyById,
  listCompanies,
  updateCompany,
} from '../../server/dao/companies.dao'
import {
  enrichCoursesWithCompanionEntities,
  executeCourseImportWithProvisioning,
  previewCourseImportResolution,
} from '../../server/dao/course-import.dao'
import { archiveCourse } from '../../server/dao/course-lifecycle.dao'
import { applyForCourse, assignSessionSubstitute } from '../../server/dao/course-workflow.dao'
import {
  createCourse,
  getCourseById,
  listCourses,
  updateCourse,
} from '../../server/dao/courses.dao'
import { createFileRecord } from '../../server/dao/files.dao'
import { getFinanceSummary } from '../../server/dao/finance-analytics.dao'
import { createInvoice } from '../../server/dao/finance.dao'
import { exportEntityData } from '../../server/dao/import-export.dao'
import { listNotifications } from '../../server/dao/jobs.dao'
import { createLabel, deleteLabel } from '../../server/dao/labels.dao'
import { syncDatabaseSchema } from '../../server/dao/schema-sync.dao'
import { resetPlatformDataset } from '../../server/dao/settings.dao'
import { createTemplate, listTemplates } from '../../server/dao/templates.dao'
import { createUser, deleteUserCascading } from '../../server/dao/users.dao'
import { createDbClient } from '../../server/db/client'
import { files as filesTable } from '../../server/db/schema'
import { readAccessRemindersMap, writeAccessRemindersMap } from '../../server/utils/audit-file'
import { issueInviteToken, peekInviteToken } from '../../server/utils/invite-tokens'
import { createCompanySchema } from '../../shared/schemas/auth'
import { createCourseSchema, courseTemplateSchema } from '../../shared/schemas/courses'
import type { ImportCourseItem } from '../../shared/schemas/import-export'

const DUMMY_HASH = '$argon2id$v=19$m=65536,t=2,p=1$dummy$dummyhashvalue'

async function setupWorld() {
  const client = createDbClient(':memory:')
  await syncDatabaseSchema(client.db)
  const bootstrap: SessionActor = {
    id: 'bootstrap-admin',
    email: 'bootstrap@luminovia.test',
    name: 'Bootstrap',
    role: 'admin',
    companyId: null,
  }
  const adminRow = createUser(
    bootstrap,
    {
      email: 'admin@luminovia.test',
      name: 'Carina Admin',
      role: 'admin',
      isLecturer: true,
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
  const mgrRow = createUser(
    admin,
    {
      email: 'manager@luminovia.test',
      name: 'Max Manager',
      role: 'manager',
      password: 'Password123!',
    },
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
  const cbw = createCompany(
    admin,
    createCompanySchema.parse({
      code: 'CBW',
      name: 'CBW Test GmbH',
      contactPerson: 'Petra Partner',
      contactEmail: 'cbw@partner.test',
      defaultLecturerPayoutMode: 'fixed',
      defaultLecturerPayoutValue: 200000,
      defaultSeniorPayoutValue: 250000,
    }),
    client.db,
  )
  const otherComp = createCompany(
    admin,
    createCompanySchema.parse({
      code: 'OTHER',
      name: 'Other Client GmbH',
      contactPerson: 'Otto Other',
      contactEmail: 'other@partner.test',
    }),
    client.db,
  )
  const compUserRow = createUser(
    admin,
    {
      email: 'cbw@partner.test',
      name: 'Petra Partner',
      role: 'company',
      companyId: cbw.id,
      password: 'Password123!',
    },
    DUMMY_HASH,
    client.db,
  )
  const company: SessionActor = {
    id: compUserRow.id,
    email: compUserRow.email,
    name: compUserRow.name,
    role: 'company',
    companyId: cbw.id,
  }
  const stdLecRow = createUser(
    admin,
    {
      email: 'std@luminovia.test',
      name: 'Leo Lecturer',
      role: 'lecturer',
      canBookCourses: true,
      payoutMode: 'percent',
      payoutValue: 7500, // 75% profile must NOT override CBW company fixed rule ("egal wie")
      password: 'Password123!',
    },
    DUMMY_HASH,
    client.db,
  )
  const lecturer: SessionActor = {
    id: stdLecRow.id,
    email: stdLecRow.email,
    name: stdLecRow.name,
    role: 'lecturer',
    companyId: null,
  }
  const senLecRow = createUser(
    admin,
    {
      email: 'senior@luminovia.test',
      name: 'Sina Senior',
      role: 'senior_lecturer',
      canBookCourses: true,
      password: 'Password123!',
    },
    DUMMY_HASH,
    client.db,
  )
  const senior: SessionActor = {
    id: senLecRow.id,
    email: senLecRow.email,
    name: senLecRow.name,
    role: 'senior_lecturer',
    companyId: null,
  }
  return { client, db: client.db, admin, manager, company, lecturer, senior, cbw, otherComp }
}

function expectDaoCode(fn: () => unknown, status: number, code?: string) {
  let caught: unknown
  try {
    fn()
  } catch (e) {
    caught = e
  }
  expect(caught).toBeInstanceOf(DaoError)
  const err = caught as DaoError
  expect(err.statusCode).toBe(status)
  if (code) expect(err.code).toBe(code)
}

describe('v2027.2.0 Senior Dozent dual-tier payout & DTO isolation', () => {
  test('CBW €4,000 course applies 2000€ standard, 2500€ senior, 0€ dual-role admin, and course override', async () => {
    const w = await setupWorld()
    try {
      const baseInput = {
        companyId: w.cbw.id,
        description: '9-Tage Intensivkurs',
        companyPriceCents: 400000,
        status: 'assigned',
      }
      const cStd = createCourse(
        w.admin,
        createCourseSchema.parse({
          ...baseInput,
          title: 'Standard CBW Kurs',
          lecturerId: w.lecturer.id,
          sessions: [{ startDate: '2027-04-01', endDate: '2027-04-09' }],
        }),
        w.db,
      )
      expect(cStd.lecturerFeeCents).toBe(200000)

      const cSen = createCourse(
        w.admin,
        createCourseSchema.parse({
          ...baseInput,
          title: 'Senior CBW Kurs',
          lecturerId: w.senior.id,
          sessions: [{ startDate: '2027-04-12', endDate: '2027-04-20' }],
        }),
        w.db,
      )
      expect(cSen.lecturerFeeCents).toBe(250000)

      const cDual = createCourse(
        w.admin,
        createCourseSchema.parse({
          ...baseInput,
          title: 'Dual Admin Kurs',
          lecturerId: w.admin.id,
          sessions: [{ startDate: '2027-04-22', endDate: '2027-04-30' }],
        }),
        w.db,
      )
      expect(cDual.lecturerFeeCents).toBe(0)

      const cOverride = createCourse(
        w.admin,
        createCourseSchema.parse({
          ...baseInput,
          title: 'Senior Override Kurs',
          lecturerId: w.senior.id,
          lecturerPayoutMode: 'fixed',
          lecturerPayoutValue: 210000,
          seniorLecturerPayoutValue: 280000,
          sessions: [{ startDate: '2027-05-03', endDate: '2027-05-11' }],
        }),
        w.db,
      )
      expect(cOverride.lecturerFeeCents).toBe(280000)

      // Strict stripping for company & senior_lecturer
      const tpl = createTemplate(
        w.admin,
        courseTemplateSchema.parse({
          companyId: w.cbw.id,
          title: 'CBW Blueprint',
          description: 'Template desc',
          companyPriceCents: 400000,
          lecturerPayoutOverrideMode: 'fixed',
          lecturerPayoutOverrideValue: 200000,
          seniorLecturerPayoutOverrideValue: 250000,
          defaultSessions: [{ startDate: '2027-06-01', endDate: '2027-06-09' }],
        }),
        w.db,
      )
      expect(tpl.seniorLecturerPayoutOverrideValue).toBe(250000)

      const compView = getCourseById(w.company, cOverride.id, w.db)
      expect(compView.lecturerFeeCents).toBeUndefined()
      expect(compView.seniorLecturerPayoutValue).toBeUndefined()
      expect(compView.marginCents).toBeUndefined()

      const compDto = getCompanyById(w.company, w.cbw.id, w.db)
      expect(compDto.defaultLecturerPayoutMode).toBeUndefined()
      expect(compDto.defaultLecturerPayoutValue).toBeUndefined()
      expect(compDto.defaultSeniorPayoutValue).toBeUndefined()

      const senView = getCourseById(w.senior, cSen.id, w.db)
      expect(senView.lecturerFeeCents).toBe(250000)
      expect(senView.companyPriceCents).toBeUndefined()
      expect(senView.marginCents).toBeUndefined()
      expect(senView.seniorLecturerPayoutValue).toBeUndefined()
    } finally {
      w.client.close()
    }
  })
})

describe('v2027.2.0 smart import, provisioning, savepoints & report', () => {
  test('enriches companions, provisions company/logins/senior lecturer, skips duplicates, isolates failures via savepoints', async () => {
    const w = await setupWorld()
    try {
      const items: ImportCourseItem[] = [
        {
          clientKey: 'k1',
          sourceFile: 'courses.json',
          courseCode: 'IMP-NEW-001',
          title: 'Provisioned Senior Course',
          description: 'Auto create company & senior lecturer',
          className: 'CL-1',
          labels: ['AI'],
          currency: 'EUR',
          claimMode: 'instant',
          companyCode: 'ACME',
          companyName: 'Acme Academy GmbH',
          lecturerName: 'Dr. Hanna Hoch',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 400000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          sessions: [
            {
              startDate: '2027-07-05',
              endDate: '2027-07-09',
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
        },
      ]
      enrichCoursesWithCompanionEntities(
        [
          {
            sourceFile: 'companies.json',
            parsed: {
              entity: 'companies',
              items: [
                {
                  code: 'ACME',
                  name: 'Acme Academy GmbH',
                  contactEmail: 'hr@acme.test',
                  contactPerson: 'Hans HR',
                },
              ],
            },
          },
          {
            sourceFile: 'lecturers.json',
            parsed: {
              entity: 'lecturers',
              items: [
                {
                  name: 'Dr. Hanna Hoch',
                  email: 'hanna@hoch.test',
                  role: 'senior_lecturer',
                  skills: ['AI'],
                },
              ],
            },
          },
        ],
        items,
      )
      expect(items[0]?.companyContactEmail).toBe('hr@acme.test')
      expect(items[0]?.lecturerRole).toBe('senior_lecturer')

      const preview = previewCourseImportResolution(w.admin, items, w.db)
      expect(preview.detectedCompanies[0]?.status).toBe('will_create')
      expect(preview.detectedLecturers[0]?.status).toBe('will_create')
      expect(preview.detectedLecturers[0]?.role).toBe('senior_lecturer')
      // Company actor must receive empty preview (zero cross-tenant probing)
      expect(previewCourseImportResolution(w.company, items, w.db)).toEqual({
        detectedCompanies: [],
        detectedLecturers: [],
      })

      const res1 = await executeCourseImportWithProvisioning(
        w.admin,
        {
          globalTargetMode: 'assigned',
          autoCreateCompanies: true,
          autoCreateCompanyAccounts: true,
          autoCreateLecturers: true,
          continueOnError: true,
          initialParseErrors: [
            { sourceFile: 'bad.json', index: 0, title: 'Broken Row', message: 'Missing sessions' },
          ],
          items: [
            { ...items[0]!, selected: true },
            {
              clientKey: 'k2',
              sourceFile: 'fail.json',
              title: 'Assigned Without Lecturer',
              description: 'Triggers savepoint rollback',
              requiresExam: false,
              requiresCertification: false,
              accessType: 'company_credentials',
              credentialsProvided: false,
              companyPriceCents: 100000,
              lecturerPayoutMode: 'auto',
              internalNotes: '',
              companyCode: 'CBW',
              selected: true,
              overrideTargetMode: 'assigned',
              overrideLecturerId: null,
              sessions: [
                {
                  startDate: '2027-07-12',
                  endDate: '2027-07-13',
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

      expect(res1.report.entity).toBe('import_report')
      expect(res1.report.summary.imported).toBe(1)
      expect(res1.report.summary.failed).toBe(2) // 1 parse error + 1 savepoint error
      expect(res1.report.summary.createdCompanies).toBe(1)
      expect(res1.report.summary.createdCompanyAccounts).toBe(1)
      expect(res1.report.summary.createdLecturerAccounts).toBe(1)
      expect(
        res1.report.createdAccounts.some(
          (a) => a.role === 'senior_lecturer' && a.email === 'hanna@hoch.test',
        ),
      ).toBe(true)

      // Duplicate skip + ignoreFileLecturers
      const res2 = await executeCourseImportWithProvisioning(
        w.admin,
        {
          globalTargetMode: 'published',
          skipDuplicates: true,
          ignoreFileLecturers: true,
          continueOnError: true,
          items: [{ ...items[0]!, selected: true }],
        },
        w.db,
      )
      expect(res2.report.summary.imported).toBe(0)
      expect(res2.report.summary.skipped).toBe(1)
      expect(res2.report.items[0]?.reasonCode).toBe('DUPLICATE_COURSE')
    } finally {
      w.client.close()
    }
  })
})

describe('v2027.2.0 security isolation & executive finance analytics', () => {
  test('enforces notification hijack block, unaffiliated PII strip, split-payout finance isolation, archived 404, manager file block, and executive metrics', async () => {
    const w = await setupWorld()
    try {
      // Company cannot hijack contactEmail to a non-company user
      expectDaoCode(
        () => updateCompany(w.company, w.cbw.id, { contactEmail: w.admin.email }, w.db),
        409,
        'EMAIL_CONFLICT',
      )

      // Even if an email targets an admin/lecturer address directly, mirror skips non-company hijack
      w.db.transaction(
        (tx) => {
          enqueueEmailInTx(tx, {
            to: w.cbw.contactEmail,
            subject: '[Luminovia] Test Company Mail',
            text: 'Body',
          })
        },
        { behavior: 'immediate' },
      )
      expect(listNotifications(w.company, undefined, w.db).items.length).toBeGreaterThanOrEqual(1)
      expect(listNotifications(w.lecturer, undefined, w.db).items.length).toBe(0)

      // Unaffiliated lecturer sees stripped company contact PII
      const otherPublic = listCompanies(w.lecturer, w.db).find((c) => c.id === w.otherComp.id)!
      expect(otherPublic.contactEmail).toBe('')
      expect(otherPublic.contactPerson).toBe('')
      expect(otherPublic.courseCount).toBe(0)

      // Company cannot create assigned course or force-assign lecturer or export lecturers
      expectDaoCode(() => exportEntityData(w.company, 'lecturers', w.db), 403, 'FORBIDDEN')
      expectDaoCode(
        () =>
          createCourse(
            w.company,
            createCourseSchema.parse({
              companyId: w.cbw.id,
              title: 'Company Assigned Blocked',
              description: 'Must reject assigned status',
              status: 'assigned',
              lecturerId: w.lecturer.id,
              companyPriceCents: 300000,
              sessions: [{ startDate: '2027-08-02', endDate: '2027-08-03' }],
            }),
            w.db,
          ),
        403,
        'FORBIDDEN',
      )
      const compDraft = createCourse(
        w.company,
        createCourseSchema.parse({
          companyId: w.cbw.id,
          title: 'Company Draft Forced Lecturer',
          description: 'Should strip lecturerId',
          status: 'published',
          lecturerId: w.lecturer.id,
          companyPriceCents: 300000,
          sessions: [{ startDate: '2027-08-02', endDate: '2027-08-03' }],
        }),
        w.db,
      )
      expect(compDraft.lecturerId).toBeNull()
      expect(compDraft.status).toBe('published')

      // Manager cannot upload file with ownerUserId = admin
      expectDaoCode(
        () =>
          createFileRecord(
            w.manager,
            {
              ownerUserId: w.admin.id,
              category: 'material',
              label: 'Sneaky',
              originalName: 'test.pdf',
              storedName: 'test-stored.pdf',
              mimeType: 'application/pdf',
              sizeBytes: 100,
            },
            w.db,
          ),
        403,
        'FORBIDDEN',
      )

      // Archived course returns 404 to non-management & hidden from non-management list
      const archCourse = createCourse(
        w.admin,
        createCourseSchema.parse({
          companyId: w.cbw.id,
          title: 'Archived Secret Course',
          description: 'Hidden from non-management',
          status: 'assigned',
          lecturerId: w.lecturer.id,
          companyPriceCents: 200000,
          sessions: [{ startDate: '2027-08-10', endDate: '2027-08-11' }],
        }),
        w.db,
      )
      archiveCourse(w.admin, archCourse.id, { stornoMode: 'no_fee', archived: true }, w.db)
      expectDaoCode(() => getCourseById(w.company, archCourse.id, w.db), 404, 'COURSE_NOT_FOUND')
      expect(
        listCourses(w.company, { archivedOnly: true }, w.db).some((c) => c.id === archCourse.id),
      ).toBe(false)

      // Split-payout course + executive finance analytics across all 3 roles
      const splitCourse = createCourse(
        w.admin,
        createCourseSchema.parse({
          companyId: w.cbw.id,
          title: 'Split Q3 Course',
          description: '2-day split delivery',
          status: 'assigned',
          lecturerId: w.lecturer.id,
          companyPriceCents: 400000,
          lecturerPayoutMode: 'fixed',
          lecturerPayoutValue: 200000,
          sessions: [
            { startDate: '2027-09-01', endDate: '2027-09-01' },
            { startDate: '2027-09-02', endDate: '2027-09-02' },
          ],
        }),
        w.db,
      )
      const secondSessId = splitCourse.sessions[1]!.id!
      assignSessionSubstitute(
        w.admin,
        splitCourse.id,
        {
          sessionIds: [secondSessId],
          substituteLecturerId: w.senior.id,
          splits: [
            { lecturerId: w.lecturer.id, amountCents: 100000, days: 1, note: 'Day 1' },
            { lecturerId: w.senior.id, amountCents: 100000, days: 1, note: 'Day 2' },
          ],
        },
        w.db,
      )

      const invFile = createFileRecord(
        w.admin,
        {
          ownerUserId: w.senior.id,
          courseId: splitCourse.id,
          category: 'invoice',
          label: 'Senior split invoice',
          originalName: 'split.pdf',
          storedName: 'split-stored.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 256,
        },
        w.db,
      )
      const splitInv = createInvoice(
        w.senior,
        {
          invoiceNumber: 'RE-2027-SPLIT',
          amountCents: 100000,
          courseId: splitCourse.id,
          fileId: invFile.id,
          currency: 'EUR',
          notes: '',
        },
        undefined,
        w.db,
      )
      expect(splitInv.expectedAmountCents).toBe(100000)
      expect(splitInv.amountMismatch).toBe(false)

      const adminFin = getFinanceSummary(w.admin, 2027, w.db)
      if (adminFin.role !== 'admin') throw new Error('expected admin')
      expect(adminFin.marginRatePercent).toBeGreaterThan(0)
      expect(adminFin.quarterlySeries).toHaveLength(4)
      expect(adminFin.quarterlySeries[2]?.revenueCents).toBeGreaterThanOrEqual(400000)

      const senFin = getFinanceSummary(w.senior, 2027, w.db)
      if (senFin.role !== 'lecturer') throw new Error('expected lecturer')
      expect(senFin.totalEarnedCents).toBe(100000)
      expect(senFin.quarterlyEarnings).toHaveLength(4)
      expect(senFin.quarterlyEarnings[2]?.earningsCents).toBe(100000)

      const compFin = getFinanceSummary(w.company, 2027, w.db)
      if (compFin.role !== 'company') throw new Error('expected company')
      expect(compFin.avgCostPerCourseCents).toBeGreaterThan(0)
      expect(compFin.quarterlySpend).toHaveLength(4)
      expect('marginRatePercent' in compFin).toBe(false)
      expect('netCashPositionCents' in compFin).toBe(false)

      // Update course status guard for company
      expectDaoCode(() => updateCourse(w.company, compDraft.id, { status: 'completed' }, w.db), 409)
    } finally {
      w.client.close()
    }
  })
})

describe('Cascading delete completeness & SQLite index optimization', () => {
  test('deleteUserCascading strips payoutSplitsJson, applicantsJson, substitute sessions, and access reminders', async () => {
    const w = await setupWorld()
    try {
      const assigned = createCourse(
        w.admin,
        createCourseSchema.parse({
          companyId: w.cbw.id,
          title: 'Reopened On User Delete',
          description: 'Assigned course with access reminder',
          status: 'assigned',
          lecturerId: w.senior.id,
          companyPriceCents: 400000,
          sessions: [{ startDate: '2027-10-04', endDate: '2027-10-05' }],
        }),
        w.db,
      )
      const splitCourse = createCourse(
        w.admin,
        createCourseSchema.parse({
          companyId: w.cbw.id,
          title: 'Split Course With Senior',
          description: 'Day 2 taught by senior',
          status: 'assigned',
          lecturerId: w.lecturer.id,
          companyPriceCents: 400000,
          lecturerPayoutMode: 'fixed',
          lecturerPayoutValue: 200000,
          sessions: [
            { startDate: '2027-10-11', endDate: '2027-10-11' },
            { startDate: '2027-10-12', endDate: '2027-10-12' },
          ],
        }),
        w.db,
      )
      assignSessionSubstitute(
        w.admin,
        splitCourse.id,
        {
          sessionIds: [splitCourse.sessions[1]!.id!],
          substituteLecturerId: w.senior.id,
          splits: [
            { lecturerId: w.lecturer.id, amountCents: 100000, days: 1, note: 'D1' },
            { lecturerId: w.senior.id, amountCents: 100000, days: 1, note: 'D2' },
          ],
        },
        w.db,
      )
      const applyCourse = createCourse(
        w.admin,
        createCourseSchema.parse({
          companyId: w.cbw.id,
          title: 'Apply Course',
          description: 'Senior applies here',
          status: 'published',
          claimMode: 'apply',
          companyPriceCents: 300000,
          sessions: [{ startDate: '2027-10-18', endDate: '2027-10-19' }],
        }),
        w.db,
      )
      applyForCourse(w.senior, applyCourse.id, { note: 'I can teach' }, w.db)

      const reminders = readAccessRemindersMap(w.db)
      reminders.set(assigned.id, {
        courseId: assigned.id,
        firstStartDate: assigned.firstStartDate,
        accessType: 'company_credentials',
        sentAt: new Date().toISOString(),
      })
      writeAccessRemindersMap(w.db, reminders)

      deleteUserCascading(w.admin, w.senior.id, w.db)

      expect(getCourseById(w.admin, assigned.id, w.db).status).toBe('published')
      expect(getCourseById(w.admin, assigned.id, w.db).lecturerId).toBeNull()
      expect(readAccessRemindersMap(w.db).has(assigned.id)).toBe(false)

      const splitAfter = getCourseById(w.admin, splitCourse.id, w.db)
      expect(splitAfter.payoutSplits ?? []).toEqual([])
      expect(splitAfter.sessions[1]?.lecturerId).toBeNull()

      const applyAfter = getCourseById(w.admin, applyCourse.id, w.db)
      expect(applyAfter.applicants ?? []).toEqual([])
      expect(w.client.sqlite.query('PRAGMA foreign_key_check').all()).toEqual([])
    } finally {
      w.client.close()
    }
  })

  test('deleteCompanyCascading deletes template-attached files and promotes shared company labels while deleting unshared ones', async () => {
    const w = await setupWorld()
    try {
      const compLabel = createLabel(w.admin, { name: 'CBW-Shared-Tag', companyId: w.cbw.id }, w.db)
      const exclusiveLabel = createLabel(
        w.admin,
        { name: 'CBW-Exclusive-Tag', companyId: w.cbw.id },
        w.db,
      )
      const cbwTpl = createTemplate(
        w.admin,
        courseTemplateSchema.parse({
          companyId: w.cbw.id,
          title: 'CBW Template',
          description: 'Template with material',
          labels: [compLabel.name, exclusiveLabel.name],
          companyPriceCents: 200000,
          defaultSessions: [{ startDate: '2027-11-01', endDate: '2027-11-02' }],
        }),
        w.db,
      )
      // Simulate template file whose companyId was omitted/null
      const tplFile = createFileRecord(
        w.admin,
        {
          ownerUserId: w.admin.id,
          templateId: cbwTpl.id,
          companyId: null,
          category: 'material',
          label: 'Syllabus',
          originalName: 'syllabus.pdf',
          storedName: 'cbw-tpl-syllabus.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 512,
        },
        w.db,
      )
      // Force companyId null on the DB row in case createFileRecord resolved it from template
      w.client.sqlite.query('UPDATE files SET company_id = NULL WHERE id = ?').run(tplFile.id)

      const otherCourse = createCourse(
        w.admin,
        createCourseSchema.parse({
          companyId: w.otherComp.id,
          title: 'Other Course Using CBW Label',
          description: 'Should preserve promoted shared CBW label on CBW delete',
          labels: [compLabel.name, 'Shared-Tag'],
          companyPriceCents: 250000,
          sessions: [{ startDate: '2027-11-08', endDate: '2027-11-09' }],
        }),
        w.db,
      )
      const otherTpl = createTemplate(
        w.admin,
        courseTemplateSchema.parse({
          companyId: w.otherComp.id,
          title: 'Other Template',
          description: 'Should preserve promoted shared CBW label',
          labels: [compLabel.name, 'Shared-Tag'],
          companyPriceCents: 250000,
          defaultSessions: [{ startDate: '2027-11-10', endDate: '2027-11-11' }],
        }),
        w.db,
      )

      const delRes = deleteCompanyCascading(w.admin, w.cbw.id, w.db)
      expect(delRes.storedFileNames).toContain('cbw-tpl-syllabus.pdf')
      expect(delRes.deletedUserIds).toContain(w.company.id)
      expect(
        w.db
          .select()
          .from(filesTable)
          .all()
          .some((f) => f.id === tplFile.id),
      ).toBe(false)
      expect(
        w.client.sqlite
          .query('SELECT company_id FROM course_labels WHERE name = ?')
          .get('CBW-Exclusive-Tag'),
      ).toBeNull()
      expect(
        w.client.sqlite
          .query<{ company_id: string | null }, [string]>(
            'SELECT company_id FROM course_labels WHERE name = ?',
          )
          .get('CBW-Shared-Tag')?.company_id,
      ).toBeNull()
      expect(getCourseById(w.admin, otherCourse.id, w.db).labels).toEqual([
        'CBW-Shared-Tag',
        'Shared-Tag',
      ])
      expect(listTemplates(w.admin, w.db).find((t) => t.id === otherTpl.id)?.labels).toEqual([
        'CBW-Shared-Tag',
        'Shared-Tag',
      ])
      expect(w.client.sqlite.query('PRAGMA foreign_key_check').all()).toEqual([])
    } finally {
      w.client.close()
    }
  })

  test('deleteLabel cascades out of courses & templates, resetPlatformDataset clears invite tokens, and composite indexes sync idempotently', async () => {
    const w = await setupWorld()
    try {
      const label = createLabel(w.admin, { name: 'Temp-Tag' }, w.db)
      const course = createCourse(
        w.admin,
        createCourseSchema.parse({
          companyId: w.cbw.id,
          title: 'Tagged Course',
          description: 'Has temp tag',
          labels: ['Temp-Tag', 'Keep-Tag'],
          companyPriceCents: 150000,
          sessions: [{ startDate: '2027-12-01', endDate: '2027-12-02' }],
        }),
        w.db,
      )
      const tpl = createTemplate(
        w.admin,
        courseTemplateSchema.parse({
          companyId: w.cbw.id,
          title: 'Tagged Template',
          description: 'Has temp tag',
          labels: ['temp-tag', 'Keep-Tag'],
          companyPriceCents: 150000,
          defaultSessions: [{ startDate: '2027-12-05', endDate: '2027-12-06' }],
        }),
        w.db,
      )

      deleteLabel(w.admin, label.id, w.db)
      expect(getCourseById(w.admin, course.id, w.db).labels).toEqual(['Keep-Tag'])
      expect(listTemplates(w.admin, w.db).find((t) => t.id === tpl.id)?.labels).toEqual([
        'Keep-Tag',
      ])

      const idxRows = w.client.sqlite
        .query("SELECT name FROM sqlite_master WHERE type = 'index'")
        .all() as Array<{ name: string }>
      const idxNames = new Set(idxRows.map((r) => r.name))
      expect(idxNames.has('courses_archived_start_idx')).toBe(true)
      expect(idxNames.has('course_sessions_lecturer_start_idx')).toBe(true)
      expect(idxNames.has('files_course_cat_idx')).toBe(true)
      expect(idxNames.has('files_template_cat_idx')).toBe(true)
      expect(idxNames.has('invoices_course_lecturer_status_idx')).toBe(true)
      expect(idxNames.has('ratings_author_idx')).toBe(true)
      expect(idxNames.has('support_tickets_assignee_idx')).toBe(true)

      const secondSync = await syncDatabaseSchema(w.db)
      expect(secondSync.appliedStatements).toBe(0)

      const tok = issueInviteToken(w.lecturer.id, w.lecturer.email, w.lecturer.name)
      expect(peekInviteToken(tok.token)).not.toBeNull()
      resetPlatformDataset(
        w.admin,
        { confirmation: 'RESET LUMINOVIA', keepWiki: true, keepSettings: true },
        w.db,
      )
      expect(peekInviteToken(tok.token)).toBeNull()
    } finally {
      w.client.close()
    }
  })
})
