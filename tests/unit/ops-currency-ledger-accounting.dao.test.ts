import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { DaoError } from '../../server/dao/audit.dao'
import type { SessionActor } from '../../server/dao/audit.dao'
import { createCompany } from '../../server/dao/companies.dao'
import { archiveCourse, completeCourse } from '../../server/dao/course-lifecycle.dao'
import { assignSessionSubstitute } from '../../server/dao/course-workflow.dao'
import { createCourse, getCourseById } from '../../server/dao/courses.dao'
import { createFileRecord } from '../../server/dao/files.dao'
import {
  createInvoice,
  exportMonthlyAccountingPackage,
  getFinanceSummary,
  updateCourseBillingStatus,
  updateInvoiceStatus,
} from '../../server/dao/finance.dao'
import { executeCourseImport, exportCoursesAsZip } from '../../server/dao/import-export.dao'
import { syncDatabaseSchema } from '../../server/dao/schema-sync.dao'
import { createUser } from '../../server/dao/users.dao'
import { createDbClient } from '../../server/db/client'
import { createCourseSchema } from '../../shared/schemas/courses'
import { DEFAULT_EUR_RATES, convertMoneyCents, formatMoneyCents } from '../../shared/utils/money'

const DUMMY_HASH = '$argon2id$v=19$m=65536,t=2,p=1$dummy$dummyhashvalue'

function mkCourse(
  actor: SessionActor,
  input: Record<string, unknown>,
  db: Parameters<typeof createCourse>[2],
) {
  return createCourse(
    actor,
    createCourseSchema.parse({ description: 'Test course description', ...input }),
    db,
  )
}

function unzipEntries(bytes: Uint8Array): Record<string, string> {
  const buf = Buffer.from(bytes)
  const out: Record<string, string> = {}
  let offset = 0
  while (offset + 30 <= buf.length && buf.readUInt32LE(offset) === 0x04034b50) {
    const method = buf.readUInt16LE(offset + 8)
    const compSize = buf.readUInt32LE(offset + 18)
    const nameLen = buf.readUInt16LE(offset + 26)
    const extraLen = buf.readUInt16LE(offset + 28)
    const name = buf.toString('utf8', offset + 30, offset + 30 + nameLen)
    const dataStart = offset + 30 + nameLen + extraLen
    const raw = buf.subarray(dataStart, dataStart + compSize)
    const content = method === 8 ? inflateRawSync(raw) : raw
    out[name] = content.toString('utf8')
    offset = dataStart + compSize
  }
  return out
}

async function setupWorld() {
  const client = createDbClient(':memory:')
  await syncDatabaseSchema(client.db)

  const bootstrapAdmin: SessionActor = {
    id: 'bootstrap-admin',
    email: 'bootstrap@luminovia.test',
    name: 'Bootstrap Admin',
    role: 'admin',
    companyId: null,
  }
  const adminUser = createUser(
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
    id: adminUser.id,
    email: adminUser.email,
    name: adminUser.name,
    role: 'admin',
    companyId: null,
  }
  const company = createCompany(
    admin,
    {
      code: 'GLOBAL',
      name: 'Global Muster Corp',
      labelTone: 'blue',
      contactPerson: 'Grace Global',
      contactEmail: 'grace@global.test',
      phone: '+49 40 9999',
      defaultHasCredentials: true,
    },
    client.db,
  )
  const compUser = createUser(
    admin,
    {
      email: 'grace@global.test',
      name: 'Grace Global',
      role: 'company',
      companyId: company.id,
      password: 'Password123!',
    },
    DUMMY_HASH,
    client.db,
  )
  const lecAUser = createUser(
    admin,
    {
      email: 'leca@luminovia.test',
      name: 'Hannah Trainer',
      role: 'lecturer',
      password: 'Password123!',
      canBookCourses: true,
    },
    DUMMY_HASH,
    client.db,
  )
  const lecBUser = createUser(
    admin,
    {
      email: 'lecb@luminovia.test',
      name: 'Jonas Sub',
      role: 'lecturer',
      password: 'Password123!',
      canBookCourses: true,
    },
    DUMMY_HASH,
    client.db,
  )
  const compActor: SessionActor = {
    id: compUser.id,
    email: compUser.email,
    name: compUser.name,
    role: 'company',
    companyId: company.id,
  }
  const lecA: SessionActor = {
    id: lecAUser.id,
    email: lecAUser.email,
    name: lecAUser.name,
    role: 'lecturer',
    companyId: null,
    canBookCourses: true,
  }
  const lecB: SessionActor = {
    id: lecBUser.id,
    email: lecBUser.email,
    name: lecBUser.name,
    role: 'lecturer',
    companyId: null,
    canBookCourses: true,
  }

  return { db: client.db, admin, company, compActor, lecA, lecB }
}

describe('Ops: multi-currency, two-sided ledger, mismatch flags, analytics & accounting ZIP', () => {
  test('converts and formats EUR/USD/AUD/CHF safely including non-finite guards', () => {
    expect(convertMoneyCents(10000, 'EUR', 'EUR', DEFAULT_EUR_RATES)).toBe(10000)
    const usd = convertMoneyCents(10000, 'EUR', 'USD', { ...DEFAULT_EUR_RATES, USD: 1.1 })
    expect(usd).toBe(11000)
    expect(convertMoneyCents(11000, 'USD', 'EUR', { ...DEFAULT_EUR_RATES, USD: 1.1 })).toBe(10000)
    expect(convertMoneyCents(10000, 'EUR', 'AUD', { ...DEFAULT_EUR_RATES, AUD: Number.NaN })).toBe(
      Math.round(10000 * DEFAULT_EUR_RATES.AUD),
    )
    expect(convertMoneyCents(10000, 'EUR', 'CHF', { ...DEFAULT_EUR_RATES, CHF: 0 })).toBe(
      Math.round(10000 * DEFAULT_EUR_RATES.CHF),
    )

    expect(formatMoneyCents(150000, 'USD', 'en')).toContain('$')
    expect(formatMoneyCents(150000, 'CHF', 'de')).toMatch(/CHF/)
    expect(formatMoneyCents(150000, 'AUD', 'en')).toMatch(/A\$|AUD/)
  })

  test('persists native currency and roundtrips archived courses via ZIP export/import', async () => {
    const { db, admin, company } = await setupWorld()
    const usdCourse = mkCourse(
      admin,
      {
        title: 'US Enterprise Workshop',
        companyId: company.id,
        companyPriceCents: 500000,
        currency: 'USD',
        status: 'published',
        sessions: [
          {
            label: 'Day 1',
            startDate: '2028-05-10',
            endDate: '2028-05-10',
            startTime: '09:00',
            endTime: '16:00',
          },
        ],
      },
      db,
    )
    archiveCourse(admin, usdCourse.id, { archived: true, stornoMode: 'billable' }, db)

    const zipBytes = exportCoursesAsZip(admin, db)
    const freshClient = createDbClient(':memory:')
    await syncDatabaseSchema(freshClient.db)
    const freshAdmin: SessionActor = {
      id: 'fresh-admin',
      email: 'fresh@luminovia.test',
      name: 'Fresh Admin',
      role: 'admin',
      companyId: null,
    }
    createUser(
      freshAdmin,
      {
        email: freshAdmin.email,
        name: freshAdmin.name,
        role: 'admin',
        password: 'Password123!',
      },
      DUMMY_HASH,
      freshClient.db,
    )
    const entries = unzipEntries(zipBytes)
    expect(entries['manifest.json']).toBeDefined()
    const exportedJson = Object.entries(entries).find(
      ([name]) => name.startsWith('courses/') && name.endsWith('.json'),
    )
    expect(exportedJson).toBeDefined()
    const parsedCourse = JSON.parse(exportedJson![1]) as Record<string, unknown>
    const imported = executeCourseImport(
      freshAdmin,
      {
        globalTargetMode: 'published',
        globalCompanyId: createCompany(
          freshAdmin,
          {
            code: 'GLOBAL2',
            name: 'Global Muster Corp',
            labelTone: 'blue',
            contactPerson: 'Grace',
            contactEmail: 'grace2@global.test',
            phone: '+49 40 9999',
            defaultHasCredentials: true,
          },
          freshClient.db,
        ).id,
        items: [
          {
            ...(parsedCourse as never),
            selected: true,
            title: String(parsedCourse.title ?? 'US Enterprise Workshop'),
            description: String(parsedCourse.description ?? 'Test course description'),
            currency: (parsedCourse.currency as 'USD' | 'EUR' | 'AUD' | 'CHF') ?? 'USD',
            companyPriceCents: Number(parsedCourse.companyPriceCents ?? 500000),
            requiresExam: Boolean(parsedCourse.requiresExam),
            requiresCertification: Boolean(parsedCourse.requiresCertification),
            targetMode: 'published' as const,
            sessions: Array.isArray(parsedCourse.sessions) ? parsedCourse.sessions : [],
          },
        ],
      },
      freshClient.db,
    )
    expect(imported.importedCount).toBe(1)
    const recreated = getCourseById(freshAdmin, imported.courses[0]!.id, freshClient.db)
    expect(recreated.currency).toBe('USD')
    expect(recreated.companyPriceCents).toBe(500000)
  })

  test('two-sided AR/AP ledger supports unbilled->invoiced->paid, open->checked->paid, and payout mismatch flags', async () => {
    const { db, admin, company, compActor, lecA, lecB } = await setupWorld()
    const course = mkCourse(
      admin,
      {
        title: 'Two-Sided Finance Course',
        companyId: company.id,
        companyPriceCents: 600000,
        currency: 'EUR',
        status: 'assigned',
        lecturerId: lecA.id,
        lecturerFeeCents: 300000,
        sessions: [
          {
            label: 'Day 1',
            startDate: '2028-05-15',
            endDate: '2028-05-15',
            startTime: '09:00',
            endTime: '16:00',
          },
          {
            label: 'Day 2',
            startDate: '2028-05-16',
            endDate: '2028-05-16',
            startTime: '09:00',
            endTime: '16:00',
          },
        ],
      },
      db,
    )

    // Non-management cannot toggle AR billing status
    try {
      updateCourseBillingStatus(compActor, course.id, 'invoiced', db)
      expect.unreachable('Expected 403')
    } catch (err) {
      expect(err).toBeInstanceOf(DaoError)
      expect((err as DaoError).statusCode).toBe(403)
    }

    const billed = updateCourseBillingStatus(admin, course.id, 'invoiced', db)
    expect(billed.clientBillingStatus).toBe('invoiced')
    expect(billed.clientInvoicedAt).toBeTruthy()
    expect(billed.clientPaidAt).toBeNull()

    const paid = updateCourseBillingStatus(admin, course.id, 'paid', db)
    expect(paid.clientBillingStatus).toBe('paid')
    expect(paid.clientPaidAt).toBeTruthy()

    // Single-lecturer mismatch detection (billed 3500 vs agreed 3000)
    const inv = createInvoice(
      lecA,
      {
        courseId: course.id,
        invoiceNumber: 'RE-MISMATCH-1',
        amountCents: 350000,
        currency: 'EUR',
        notes: '',
      },
      undefined,
      db,
    )
    expect(inv.amountMismatch).toBe(true)
    expect(inv.expectedAmountCents).toBe(300000)

    const checked = updateInvoiceStatus(admin, inv.id, { status: 'checked', notes: 'Reviewed' }, db)
    expect(checked.status).toBe('checked')
    const invPaid = updateInvoiceStatus(admin, inv.id, { status: 'paid', notes: 'Wire sent' }, db)
    expect(invPaid.status).toBe('paid')

    // Split mismatch detection
    const splitCourse = mkCourse(
      admin,
      {
        title: 'Split Mismatch Course',
        companyId: company.id,
        companyPriceCents: 400000,
        currency: 'EUR',
        status: 'assigned',
        lecturerId: lecA.id,
        lecturerFeeCents: 200000,
        sessions: [
          {
            label: 'Day 1',
            startDate: '2028-05-22',
            endDate: '2028-05-22',
            startTime: '09:00',
            endTime: '16:00',
          },
          {
            label: 'Day 2',
            startDate: '2028-05-23',
            endDate: '2028-05-23',
            startTime: '09:00',
            endTime: '16:00',
          },
        ],
      },
      db,
    )
    assignSessionSubstitute(
      admin,
      splitCourse.id,
      {
        sessionIds: [splitCourse.sessions[1]!.id],
        substituteLecturerId: lecB.id,
        splits: [
          { lecturerId: lecA.id, amountCents: 120000, days: 1, note: 'Day 1' },
          { lecturerId: lecB.id, amountCents: 80000, days: 1, note: 'Day 2' },
        ],
      },
      db,
    )
    const splitInv = createInvoice(
      lecB,
      {
        courseId: splitCourse.id,
        invoiceNumber: 'RE-SPLIT-MM',
        amountCents: 95000,
        currency: 'EUR',
        notes: '',
      },
      undefined,
      db,
    )
    expect(splitInv.amountMismatch).toBe(true)
    expect(splitInv.expectedAmountCents).toBe(80000)

    // Role-isolated finance analytics (flat top-level DTOs)
    const adminFin = getFinanceSummary(admin, undefined, db)
    const compFin = getFinanceSummary(compActor, undefined, db)
    const lecFin = getFinanceSummary(lecA, undefined, db)
    expect(adminFin.role).toBe('admin')
    if (adminFin.role === 'admin') {
      expect(adminFin.totalProfitCents).toBeDefined()
      expect(adminFin.mismatchInvoicesCount).toBeGreaterThanOrEqual(2)
      expect(adminFin.arSummary.paid.count).toBeGreaterThanOrEqual(1)
      expect(adminFin.apSummary.paid.count).toBeGreaterThanOrEqual(1)
    }
    expect(compFin.role).toBe('company')
    if (compFin.role === 'company') {
      expect(compFin.totalSpendCents).toBeDefined()
      expect('totalProfitCents' in compFin).toBe(false)
      expect('totalLecturerFeesCents' in compFin).toBe(false)
    }
    expect(lecFin.role).toBe('lecturer')
    if (lecFin.role === 'lecturer') {
      expect(lecFin.totalEarnedCents).toBeDefined()
      expect('totalRevenueCents' in lecFin).toBe(false)
      expect('totalProfitCents' in lecFin).toBe(false)
    }
  })

  test('exportMonthlyAccountingPackage builds ZIP with UTF-8 BOM CSVs & invoice PDFs', async () => {
    const tmpFiles = mkdtempSync(join(tmpdir(), 'lum-acct-'))
    try {
      const { db, admin, company, compActor, lecA } = await setupWorld()

      try {
        exportMonthlyAccountingPackage(compActor, '2028-05', db, tmpFiles)
        expect.unreachable('Expected 403 for company')
      } catch (err) {
        expect(err).toBeInstanceOf(DaoError)
        expect((err as DaoError).statusCode).toBe(403)
      }

      const course = mkCourse(
        admin,
        {
          title: 'Accounting Export Course',
          companyId: company.id,
          companyPriceCents: 450000,
          currency: 'EUR',
          status: 'assigned',
          lecturerId: lecA.id,
          lecturerFeeCents: 225000,
          sessions: [
            {
              label: 'Day 1',
              startDate: '2028-05-18',
              endDate: '2028-05-18',
              startTime: '09:00',
              endTime: '16:00',
            },
          ],
        },
        db,
      )
      completeCourse(lecA, course.id, { deliveryNote: 'Completed smoothly' }, db)

      const storedName = `lecturers/${lecA.id}/invoice/re-2028-05.pdf`
      const absPath = join(tmpFiles, storedName)
      mkdirSync(join(tmpFiles, `lecturers/${lecA.id}/invoice`), { recursive: true })
      writeFileSync(absPath, '%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF')

      const fileRec = createFileRecord(
        lecA,
        {
          courseId: course.id,
          category: 'invoice',
          originalName: 're-2028-05.pdf',
          storedName,
          mimeType: 'application/pdf',
          sizeBytes: 31,
          label: 'Invoice PDF',
        },
        db,
      )
      createInvoice(
        lecA,
        {
          courseId: course.id,
          invoiceNumber: 'RE-2028-05',
          amountCents: 225000,
          currency: 'EUR',
          fileId: fileRec.id,
          notes: '',
        },
        undefined,
        db,
      )

      const pkg = exportMonthlyAccountingPackage(admin, undefined, db, tmpFiles)
      expect(pkg.filename).toMatch(/\.zip$/)
      expect(pkg.invoiceCount).toBe(1)
      expect(pkg.courseCount).toBe(1)
      expect(pkg.attachedFilesCount).toBe(1)
      const entries = unzipEntries(pkg.data)
      expect(entries['invoices.csv']).toBeDefined()
      expect(entries['course-margins.csv']).toBeDefined()
      expect(entries['invoices.csv']!.startsWith('\uFEFF')).toBe(true)
      expect(entries['course-margins.csv']!.startsWith('\uFEFF')).toBe(true)
      expect(entries['invoices.csv']!).toContain('RE-2028-05')
      expect(entries['course-margins.csv']!).toContain('Accounting Export Course')
      expect(
        Object.keys(entries).some((k) => k.startsWith('invoices/') && k.endsWith('.pdf')),
      ).toBe(true)
    } finally {
      rmSync(tmpFiles, { recursive: true, force: true })
    }
  })
})
