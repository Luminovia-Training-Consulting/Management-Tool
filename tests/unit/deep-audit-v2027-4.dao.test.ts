import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { DaoError, insertAuditLogInTx } from '../../server/dao/audit.dao'
import type { SessionActor } from '../../server/dao/audit.dao'
import { createCompany, updateCompany } from '../../server/dao/companies.dao'
import { executeCourseImportWithProvisioning } from '../../server/dao/course-import.dao'
import { archiveCourse } from '../../server/dao/course-lifecycle.dao'
import {
  assignSessionSubstitute,
  cancelCourseByLecturer,
} from '../../server/dao/course-workflow.dao'
import { createCourse, getCourseById } from '../../server/dao/courses.dao'
import { createFileRecord, deleteFileRecord } from '../../server/dao/files.dao'
import { getFinanceSummary } from '../../server/dao/finance-analytics.dao'
import {
  createInvoice,
  updateInvoiceByAdmin,
  updateInvoiceStatus,
} from '../../server/dao/finance.dao'
import { syncDatabaseSchema } from '../../server/dao/schema-sync.dao'
import { getEffectiveSmtpConfig, updateSystemSettings } from '../../server/dao/settings.dao'
import { createTemplate, updateTemplate } from '../../server/dao/templates.dao'
import { createUser } from '../../server/dao/users.dao'
import { createDbClient } from '../../server/db/client'
import { files as filesTable, users as usersTable } from '../../server/db/schema'
import { getAuditStore } from '../../server/utils/audit-file'
import { createCompanySchema } from '../../shared/schemas/auth'
import { courseTemplateSchema, createCourseSchema } from '../../shared/schemas/courses'
import { addBerlinDays, formatBerlinDate, nowUtcIso } from '../../shared/utils/dates'
import { createZipArchive, extractJsonFilesFromZipWithErrors } from '../../shared/utils/zip'

const DUMMY_HASH = '$argon2id$v=19$m=65536,t=2,p=1$dummy$dummyhashvalue'

async function setupWorld(dbPath = ':memory:') {
  const client = createDbClient(dbPath)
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
    { email: 'admin@audit.test', name: 'Admin Audit', role: 'admin', isLecturer: true },
    DUMMY_HASH,
    client.db,
  )
  const admin: SessionActor = {
    id: adminRow.id,
    email: adminRow.email,
    name: adminRow.name,
    role: 'admin',
    companyId: null,
    isLecturer: true,
  }
  const mgrRow = createUser(
    admin,
    {
      email: 'dual-mgr@audit.test',
      name: 'Dual Manager',
      role: 'manager',
      isLecturer: true,
      canBookCourses: true,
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
    isLecturer: true,
    canBookCourses: true,
  }
  const lecRow = createUser(
    admin,
    {
      email: 'lec1@audit.test',
      name: 'Lecturer One',
      role: 'lecturer',
      canBookCourses: true,
    },
    DUMMY_HASH,
    client.db,
  )
  const lecturer: SessionActor = {
    id: lecRow.id,
    email: lecRow.email,
    name: lecRow.name,
    role: 'lecturer',
    companyId: null,
    canBookCourses: true,
  }
  const subRow = createUser(
    admin,
    {
      email: 'sub@audit.test',
      name: 'Substitute Two',
      role: 'lecturer',
      canBookCourses: true,
    },
    DUMMY_HASH,
    client.db,
  )
  const substitute: SessionActor = {
    id: subRow.id,
    email: subRow.email,
    name: subRow.name,
    role: 'lecturer',
    companyId: null,
    canBookCourses: true,
  }
  const compA = createCompany(
    admin,
    createCompanySchema.parse({
      code: 'CMPA',
      name: 'Company Alpha',
      contactPerson: 'Alice Alpha',
      contactEmail: 'alpha@company.test',
    }),
    client.db,
  )
  const compB = createCompany(
    admin,
    createCompanySchema.parse({
      code: 'CMPB',
      name: 'Company Beta',
      contactPerson: 'Bob Beta',
      contactEmail: 'beta@company.test',
    }),
    client.db,
  )
  return { client, db: client.db, admin, manager, lecturer, substitute, compA, compB }
}

describe('v2027.4 deep audit backend regressions', () => {
  test('nested savepoint rollback discards inner audit entry while keeping outer entry', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lum-sp-audit-'))
    const dbPath = join(dir, 'test.db')
    const w = await setupWorld(dbPath)
    try {
      w.db.transaction(
        (tx) => {
          insertAuditLogInTx(tx, {
            actor: w.admin,
            action: 'test.outer',
            entityType: 'system',
            entityId: 'outer-1',
            summary: 'Outer committed',
            nowIso: nowUtcIso(),
          })
          try {
            tx.transaction((innerTx) => {
              insertAuditLogInTx(innerTx, {
                actor: w.admin,
                action: 'test.inner',
                entityType: 'system',
                entityId: 'inner-1',
                summary: 'Inner rolled back',
                nowIso: nowUtcIso(),
              })
              throw new Error('rollback inner savepoint')
            })
          } catch {
            // expected
          }
        },
        { behavior: 'immediate' },
      )
      const entries = getAuditStore(w.db).readEntries(50)
      expect(entries.some((e) => e.action === 'test.outer')).toBe(true)
      expect(entries.some((e) => e.action === 'test.inner')).toBe(false)
    } finally {
      w.client.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('templates.dao rejects changing companyId when courses reference template', async () => {
    const w = await setupWorld()
    try {
      const tpl = createTemplate(
        w.admin,
        courseTemplateSchema.parse({
          companyId: w.compA.id,
          title: 'In-Use Template',
          description: 'Used by a course',
        }),
        w.db,
      )
      createCourse(
        w.admin,
        createCourseSchema.parse({
          companyId: w.compA.id,
          templateId: tpl.id,
          title: 'Derived Course',
          description: 'Derived from template',
          status: 'draft',
          sessions: [
            {
              startDate: addBerlinDays(formatBerlinDate(), 30),
              endDate: addBerlinDays(formatBerlinDate(), 30),
              startTime: '09:00',
              endTime: '17:00',
            },
          ],
        }),
        w.db,
      )
      let thrown: unknown = null
      try {
        updateTemplate(w.admin, tpl.id, { companyId: w.compB.id }, w.db)
      } catch (err) {
        thrown = err
      }
      expect(thrown).toBeInstanceOf(DaoError)
      expect((thrown as DaoError).code).toBe('TEMPLATE_IN_USE')
      expect((thrown as DaoError).statusCode).toBe(409)
    } finally {
      w.client.close()
    }
  })

  test('finance.dao blocks dual-role manager self-approval/edit, protects invoice PDFs, enforces unlinked invoiceNumber uniqueness & syncs file courseId', async () => {
    const w = await setupWorld()
    try {
      const start = addBerlinDays(formatBerlinDate(), 30)
      const course = createCourse(
        w.admin,
        createCourseSchema.parse({
          companyId: w.compA.id,
          title: 'Manager Taught Course',
          description: 'Dual-role course',
          status: 'assigned',
          lecturerId: w.manager.id,
          companyPriceCents: 200000,
          sessions: [{ startDate: start, endDate: start, startTime: '09:00', endTime: '17:00' }],
        }),
        w.db,
      )
      const invFile = createFileRecord(
        w.manager,
        {
          ownerUserId: w.manager.id,
          category: 'invoice',
          label: 'RE-SELF-1',
          originalName: 're-self.pdf',
          storedName: 'lecturers/mgr/invoice/re-self.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 1234,
        },
        w.db,
      )
      const inv = createInvoice(
        w.manager,
        {
          invoiceNumber: 'RE-SELF-1',
          courseId: course.id,
          fileId: invFile.id,
          currency: 'EUR',
          amountCents: 100000,
          notes: '',
        },
        undefined,
        w.db,
      )

      // File courseId & companyId synced on invoice creation
      const syncedFile = w.db.select().from(filesTable).where(eq(filesTable.id, invFile.id)).get()
      expect(syncedFile?.courseId).toBe(course.id)
      expect(syncedFile?.companyId).toBe(w.compA.id)

      // Dual-role manager cannot approve, pay, or edit own invoice
      expect(() =>
        updateInvoiceStatus(w.manager, inv.id, { status: 'checked', notes: '' }, w.db),
      ).toThrow(DaoError)
      expect(() => updateInvoiceByAdmin(w.manager, inv.id, { amountCents: 50000 }, w.db)).toThrow(
        DaoError,
      )

      // Non-admin cannot delete invoice-attached PDF
      let delErr: unknown = null
      try {
        deleteFileRecord(w.manager, invFile.id, w.db)
      } catch (err) {
        delErr = err
      }
      expect(delErr).toBeInstanceOf(DaoError)
      expect((delErr as DaoError).code).toBe('FILE_ATTACHED_TO_INVOICE')

      // Unlinked invoiceNumber uniqueness per lecturer
      createInvoice(
        w.lecturer,
        {
          invoiceNumber: 'RE-UNLINKED-1',
          courseId: null,
          fileId: null,
          currency: 'EUR',
          amountCents: 50000,
          notes: '',
        },
        undefined,
        w.db,
      )
      expect(() =>
        createInvoice(
          w.lecturer,
          {
            invoiceNumber: 're-unlinked-1',
            courseId: null,
            fileId: null,
            currency: 'EUR',
            amountCents: 60000,
            notes: '',
          },
          undefined,
          w.db,
        ),
      ).toThrow(DaoError)
    } finally {
      w.client.close()
    }
  })

  test('finance-analytics.dao normalizes foreign currencies to EUR and detects cross-year invoice mismatch', async () => {
    const w = await setupWorld()
    try {
      const start2026 = '2026-12-10'
      const courseUsd = createCourse(
        w.admin,
        createCourseSchema.parse({
          companyId: w.compA.id,
          title: 'USD Course',
          description: 'Multi-currency test',
          status: 'assigned',
          lecturerId: w.lecturer.id,
          companyPriceCents: 100000,
          lecturerPayoutMode: 'fixed',
          lecturerPayoutValue: 50000,
          currency: 'USD',
          sessions: [
            { startDate: start2026, endDate: start2026, startTime: '09:00', endTime: '17:00' },
          ],
        }),
        w.db,
      )
      // Create mismatching invoice in 2027 linked to 2026 course
      createInvoice(
        w.admin,
        {
          invoiceNumber: 'RE-USD-MISMATCH',
          courseId: courseUsd.id,
          fileId: null,
          currency: 'USD',
          amountCents: 75000,
          notes: '',
        },
        w.lecturer.id,
        w.db,
      )
      const summary2026 = getFinanceSummary(w.admin, 2026, w.db)
      const summary2027 = getFinanceSummary(w.admin, 2027, w.db)
      expect(summary2026.role).toBe('admin')
      if (summary2026.role === 'admin') {
        // USD 1000.00 converted to EUR must be less than 100000 cents (default rate ~1.08 USD/EUR)
        expect(summary2026.totalRevenueCents).toBeGreaterThan(0)
        expect(summary2026.totalRevenueCents).toBeLessThan(100000)
      }
      if (summary2027.role === 'admin') {
        expect(summary2027.mismatchInvoicesCount).toBe(1)
      }
    } finally {
      w.client.close()
    }
  })

  test('zip.ts rejects CRC-32 mismatch and encrypted entries', () => {
    const valid = createZipArchive([{ name: 'course.json', data: '{"title":"OK"}' }])
    const findCd = (buf: Uint8Array): number => {
      for (let i = 0; i <= buf.length - 4; i++) {
        if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x01 && buf[i + 3] === 0x02) {
          return i
        }
      }
      throw new Error('Central directory header not found')
    }
    const corrupted = new Uint8Array(valid)
    const cdOffset = findCd(corrupted)
    corrupted[cdOffset + 16] = corrupted[cdOffset + 16]! ^ 0xff
    const crcRes = extractJsonFilesFromZipWithErrors(corrupted)
    expect(crcRes.entries.length).toBe(0)
    expect(crcRes.errors.length).toBeGreaterThan(0)

    const encrypted = new Uint8Array(valid)
    const encCdOffset = findCd(encrypted)
    encrypted[encCdOffset + 8] = encrypted[encCdOffset + 8]! | 0x01
    const encRes = extractJsonFilesFromZipWithErrors(encrypted)
    expect(encRes.entries.length).toBe(0)
    expect(encRes.errors.some((e) => /encrypt|verschlüssel/i.test(e.message))).toBe(true)
  })

  test('course-import.dao enforces 404 on unknown explicitCompanyId, explicit null lecturer override, tenant-scoped skipDuplicates, and suppresses .example login accounts', async () => {
    const w = await setupWorld()
    try {
      const start = addBerlinDays(formatBerlinDate(), 40)
      const baseItem = {
        clientKey: 'imp-1',
        title: 'Imported Course Alpha',
        description: 'Desc',
        sessions: [{ startDate: start, endDate: start, startTime: '09:00', endTime: '17:00' }],
        companyCode: 'IMPEX',
        companyName: 'Import Example Corp',
        companyContactEmail: 'owner@import.example',
        lecturerEmail: 'trainer@import.example',
        lecturerName: 'Example Trainer',
      }

      // Unknown explicitCompanyId throws 404
      let notFoundErr: unknown = null
      try {
        await executeCourseImportWithProvisioning(
          w.admin,
          {
            globalCompanyId: 'does-not-exist',
            globalTargetMode: 'draft',
            continueOnError: false,
            items: [baseItem],
          },
          w.db,
        )
      } catch (err) {
        notFoundErr = err
      }
      expect(notFoundErr).toBeInstanceOf(DaoError)
      expect((notFoundErr as DaoError).statusCode).toBe(404)

      // Explicit null lecturer override clears lecturer; .example login accounts suppressed
      const res1 = await executeCourseImportWithProvisioning(
        w.admin,
        {
          globalTargetMode: 'published',
          autoCreateCompanies: true,
          autoCreateCompanyAccounts: true,
          autoCreateLecturers: true,
          items: [{ ...baseItem, overrideLecturerId: null }],
        },
        w.db,
      )
      expect(res1.courses.length).toBe(1)
      expect(res1.courses[0]!.lecturerId).toBeNull()
      const exUser = w.db
        .select()
        .from(usersTable)
        .where(eq(usersTable.email, 'owner@import.example'))
        .get()
      expect(exUser).toBeUndefined()

      // Tenant-scoped skipDuplicates: same title/startDate in DIFFERENT company is NOT skipped
      const res2 = await executeCourseImportWithProvisioning(
        w.admin,
        {
          globalCompanyId: w.compB.id,
          globalTargetMode: 'draft',
          skipDuplicates: true,
          items: [{ ...baseItem, clientKey: 'imp-2', overrideLecturerId: null }],
        },
        w.db,
      )
      expect(res2.courses.length).toBe(1)

      // Same title/startDate in SAME company IS skipped
      const res3 = await executeCourseImportWithProvisioning(
        w.admin,
        {
          globalCompanyId: w.compB.id,
          globalTargetMode: 'draft',
          skipDuplicates: true,
          items: [{ ...baseItem, clientKey: 'imp-3', overrideLecturerId: null }],
        },
        w.db,
      )
      expect(res3.courses.length).toBe(0)
      expect(res3.report.summary.skipped).toBe(1)
    } finally {
      w.client.close()
    }
  })

  test('course-workflow.dao computes 100% substitute split, honors freeCancellationUntil, and guards archived courses', async () => {
    const w = await setupWorld()
    try {
      const start = addBerlinDays(formatBerlinDate(), 10)
      const freeCancelUntil = addBerlinDays(formatBerlinDate(), 2)
      const course = createCourse(
        w.admin,
        createCourseSchema.parse({
          companyId: w.compA.id,
          title: 'Sub Split Course',
          description: 'Single session reassigned to substitute',
          status: 'assigned',
          lecturerId: w.lecturer.id,
          companyPriceCents: 300000,
          lecturerPayoutMode: 'fixed',
          lecturerPayoutValue: 150000,
          freeCancellationUntil: freeCancelUntil,
          sessions: [{ startDate: start, endDate: start, startTime: '09:00', endTime: '17:00' }],
        }),
        w.db,
      )

      const updated = assignSessionSubstitute(
        w.admin,
        course.id,
        {
          sessionIds: [course.sessions[0]!.id],
          substituteLecturerId: w.substitute.id,
        },
        w.db,
      )
      expect(updated.payoutSplits).toHaveLength(1)
      expect(updated.payoutSplits![0]!.lecturerId).toBe(w.substitute.id)
      expect(updated.payoutSplits![0]!.amountCents).toBe(150000)

      // Within freeCancellationUntil window (even though < 14 days to start!), lecturer can cancel
      const cancelled = cancelCourseByLecturer(w.lecturer, course.id, 'Within free window', w.db)
      expect(cancelled.status).toBe('published')
      expect(cancelled.lecturerId).toBeNull()

      // Archived course guards reject substitute assignment
      const archCourse = createCourse(
        w.admin,
        createCourseSchema.parse({
          companyId: w.compA.id,
          title: 'Archived Course',
          description: 'Archived test',
          status: 'assigned',
          lecturerId: w.lecturer.id,
          sessions: [{ startDate: start, endDate: start, startTime: '09:00', endTime: '17:00' }],
        }),
        w.db,
      )
      archiveCourse(w.admin, archCourse.id, { archived: true }, w.db)
      expect(getCourseById(w.admin, archCourse.id, w.db).archivedAt).toBeTruthy()
      expect(() =>
        assignSessionSubstitute(
          w.admin,
          archCourse.id,
          { sessionIds: [archCourse.sessions[0]!.id], substituteLecturerId: w.substitute.id },
          w.db,
        ),
      ).toThrow(DaoError)
    } finally {
      w.client.close()
    }
  })

  test('companies.dao prevents cross-tenant contactEmail hijacking and settings.dao isolates custom SMTP host from env credentials', async () => {
    const w = await setupWorld()
    const prevEnvHost = process.env.SMTP_HOST
    const prevEnvUser = process.env.SMTP_USER
    const prevEnvPass = process.env.SMTP_PASS
    try {
      const compAUserRow = createUser(
        w.admin,
        { email: 'owner@alpha.test', name: 'Alpha Owner', role: 'company', companyId: w.compA.id },
        DUMMY_HASH,
        w.db,
      )
      const compAActor: SessionActor = {
        id: compAUserRow.id,
        email: compAUserRow.email,
        name: compAUserRow.name,
        role: 'company',
        companyId: w.compA.id,
      }
      const compBUser = createUser(
        w.admin,
        { email: 'owner@beta.test', name: 'Beta Owner', role: 'company', companyId: w.compB.id },
        DUMMY_HASH,
        w.db,
      )
      expect(compBUser.companyId).toBe(w.compB.id)
      let hijackedErr: unknown = null
      try {
        updateCompany(compAActor, w.compA.id, { contactEmail: 'owner@beta.test' }, w.db)
      } catch (err) {
        hijackedErr = err
      }
      expect(hijackedErr).toBeInstanceOf(DaoError)
      expect((hijackedErr as DaoError).code).toBe('EMAIL_CONFLICT')

      process.env.SMTP_HOST = 'env.smtp.test'
      process.env.SMTP_USER = 'env-secret-user'
      process.env.SMTP_PASS = 'env-secret-pass'
      updateSystemSettings(
        w.admin,
        { smtpHost: 'custom.smtp.test', smtpPort: 587, smtpSecure: false, smtpUser: '' },
        w.db,
      )
      const cfg = getEffectiveSmtpConfig(w.db)
      expect(cfg?.host).toBe('custom.smtp.test')
      expect(cfg?.user).toBe('')
      expect(cfg?.pass).toBe('')
    } finally {
      if (prevEnvHost === undefined) delete process.env.SMTP_HOST
      else process.env.SMTP_HOST = prevEnvHost
      if (prevEnvUser === undefined) delete process.env.SMTP_USER
      else process.env.SMTP_USER = prevEnvUser
      if (prevEnvPass === undefined) delete process.env.SMTP_PASS
      else process.env.SMTP_PASS = prevEnvPass
      w.client.close()
    }
  })
})
