import { readFileSync } from 'node:fs'
import { and, desc, gte, inArray, lte, or } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, courses, files, invoices, users } from '../db/schema'
import { nowUtcIso } from '../../shared/utils/dates'
import { isCrossCurrencyAmountMismatch } from '../../shared/utils/money'
import { createZipArchive } from '../../shared/utils/zip'
import { resolveFilesDir, resolveVerifiedExistingFilePath } from '../utils/file-storage'
import { getCachedExchangeRates } from '../utils/fx-rates'
import { insertAuditLogInTx, requireManagement } from './audit.dao'
import type { SessionActor } from './audit.dao'
import { resolveExpectedAmount } from './finance-analytics.dao'

const UTF8_BOM = '\uFEFF'

function csvEscape(val: unknown): string {
  const raw = String(val ?? '')
  const str =
    raw.length > 0 && /^(?:[\t\r\n]| *[=+\-@|])/.test(raw) && !/^-?\d+(?:\.\d+)?$/.test(raw)
      ? `'${raw}`
      : raw
  if (/[",\r\n;]/.test(str)) {
    return `"${str.replaceAll('"', '""')}"`
  }
  return str
}

function buildCsv(headers: readonly string[], rows: ReadonlyArray<ReadonlyArray<unknown>>): string {
  const lines = [headers.map(csvEscape).join(';')]
  for (const row of rows) {
    lines.push(row.map(csvEscape).join(';'))
  }
  return `${UTF8_BOM}${lines.join('\r\n')}\r\n`
}

function sanitizeZipFilename(name: string): string {
  return name.replaceAll(/[^a-zA-Z0-9._-]+/g, '_').replace(/^[._]+/, '') || 'invoice.pdf'
}

export interface MonthlyAccountingExportResult {
  filename: string
  data: Uint8Array
  invoiceCount: number
  courseCount: number
  attachedFilesCount: number
}

/**
 * Generates a 1-click bookkeeping ZIP bundle containing UTF-8 BOM CSV ledgers
 * (invoices.csv + course-margins.csv) plus physical invoice PDFs.
 * Physical disk reads strictly execute outside any SQLite transaction.
 */
export function exportMonthlyAccountingPackage(
  actor: SessionActor,
  month?: string,
  db: AppDatabase = getDb().db,
  filesDir: string = resolveFilesDir(),
): MonthlyAccountingExportResult {
  requireManagement(actor)

  const monthFilter = month && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(month) ? month : undefined
  const mStartDate = monthFilter ? `${monthFilter}-01` : ''
  const mEndDate = monthFilter ? `${monthFilter}-31` : ''
  const mStartTs = monthFilter ? `${monthFilter}-01T00:00:00.000Z` : ''
  const mEndTs = monthFilter ? `${monthFilter}-31T23:59:59.999Z` : ''
  const invWhere = monthFilter
    ? or(
        and(gte(invoices.createdAt, mStartTs), lte(invoices.createdAt, mEndTs)),
        and(gte(invoices.checkedAt, mStartTs), lte(invoices.checkedAt, mEndTs)),
        and(gte(invoices.paidAt, mStartTs), lte(invoices.paidAt, mEndTs)),
      )
    : undefined
  const courseWhere = monthFilter
    ? or(
        and(lte(courses.firstStartDate, mEndDate), gte(courses.lastEndDate, mStartDate)),
        and(gte(courses.clientInvoicedAt, mStartTs), lte(courses.clientInvoicedAt, mEndTs)),
        and(gte(courses.clientPaidAt, mStartTs), lte(courses.clientPaidAt, mEndTs)),
      )
    : undefined

  const invRows = db.select().from(invoices).where(invWhere).orderBy(desc(invoices.createdAt)).all()
  const courseRows = db
    .select()
    .from(courses)
    .where(courseWhere)
    .orderBy(desc(courses.firstStartDate))
    .all()

  const userIds = new Set<string>()
  const companyIds = new Set<string>()
  const fileIds = new Set<string>()
  for (const inv of invRows) {
    userIds.add(inv.lecturerId)
    if (inv.fileId) fileIds.add(inv.fileId)
  }
  for (const c of courseRows) {
    companyIds.add(c.companyId)
    if (c.lecturerId) userIds.add(c.lecturerId)
  }

  const userMap = new Map(
    userIds.size > 0
      ? db
          .select({ id: users.id, name: users.name, email: users.email })
          .from(users)
          .where(inArray(users.id, [...userIds]))
          .all()
          .map((u) => [u.id, u])
      : [],
  )
  const companyMap = new Map(
    companyIds.size > 0
      ? db
          .select({ id: companies.id, name: companies.name, code: companies.code })
          .from(companies)
          .where(inArray(companies.id, [...companyIds]))
          .all()
          .map((c) => [c.id, c])
      : [],
  )
  const fileMap = new Map(
    fileIds.size > 0
      ? db
          .select({
            id: files.id,
            storedName: files.storedName,
            originalName: files.originalName,
          })
          .from(files)
          .where(inArray(files.id, [...fileIds]))
          .all()
          .map((f) => [f.id, f])
      : [],
  )
  const courseById = new Map(courseRows.map((c) => [c.id, c]))
  // Fetch any courses referenced by invoices that started outside the selected month
  const missingCourseIds = [
    ...new Set(
      invRows
        .map((i) => i.courseId)
        .filter((id): id is string => Boolean(id) && !courseById.has(id!)),
    ),
  ]
  if (missingCourseIds.length > 0) {
    for (const c of db.select().from(courses).where(inArray(courses.id, missingCourseIds)).all()) {
      courseById.set(c.id, c)
    }
  }

  const rates = getCachedExchangeRates()
  const invoiceCsvRows = invRows.map((inv) => {
    const lec = userMap.get(inv.lecturerId)
    const course = inv.courseId ? courseById.get(inv.courseId) : undefined
    const expectedCents = course ? resolveExpectedAmount(course, inv.lecturerId) : null
    const mismatch =
      course && expectedCents !== null
        ? inv.currency === course.currency
          ? inv.amountCents !== expectedCents
          : isCrossCurrencyAmountMismatch(
              inv.amountCents,
              inv.currency,
              expectedCents,
              course.currency,
              rates,
            )
        : false
    return [
      inv.invoiceNumber,
      lec?.name ?? inv.lecturerId,
      lec?.email ?? '',
      course?.courseCode ?? '',
      course?.title ?? '',
      inv.currency,
      course?.currency ?? '',
      (inv.amountCents / 100).toFixed(2),
      expectedCents !== null ? (expectedCents / 100).toFixed(2) : '',
      mismatch ? 'YES' : 'NO',
      inv.status,
      inv.dueDate ?? '',
      inv.checkedAt ?? '',
      inv.paidAt ?? '',
      inv.createdAt,
      inv.notes,
    ]
  })

  const marginCsvRows = courseRows.map((c) => {
    const comp = companyMap.get(c.companyId)
    const lec = c.lecturerId ? userMap.get(c.lecturerId) : undefined
    const nonBillable =
      c.status === 'draft' ||
      c.status === 'published' ||
      (c.status === 'cancelled' && c.cancellationBilling !== 'billable')
    const priceCents = nonBillable ? 0 : c.companyPriceCents
    const feeCents = nonBillable ? 0 : c.lecturerFeeCents
    const marginCents = priceCents - feeCents
    return [
      c.courseCode,
      c.title,
      comp?.name ?? c.companyId,
      lec?.name ?? '',
      c.status,
      c.cancellationBilling,
      c.clientBillingStatus,
      c.firstStartDate,
      c.lastEndDate,
      c.totalDays,
      c.currency,
      (priceCents / 100).toFixed(2),
      (feeCents / 100).toFixed(2),
      (marginCents / 100).toFixed(2),
      c.clientInvoicedAt ?? '',
      c.clientPaidAt ?? '',
      c.completedAt ?? '',
      c.archivedAt ?? '',
    ]
  })

  const entries: Array<{ name: string; data: string | Uint8Array }> = [
    {
      name: 'invoices.csv',
      data: buildCsv(
        [
          'InvoiceNumber',
          'LecturerName',
          'LecturerEmail',
          'CourseCode',
          'CourseTitle',
          'Currency',
          'CourseCurrency',
          'Amount',
          'ExpectedAmount',
          'Mismatch',
          'Status',
          'DueDate',
          'CheckedAt',
          'PaidAt',
          'CreatedAt',
          'Notes',
        ],
        invoiceCsvRows,
      ),
    },
    {
      name: 'course-margins.csv',
      data: buildCsv(
        [
          'CourseCode',
          'CourseTitle',
          'CompanyName',
          'LecturerName',
          'Status',
          'CancellationBilling',
          'ClientBillingStatus',
          'FirstStartDate',
          'LastEndDate',
          'TotalDays',
          'Currency',
          'ClientPrice',
          'LecturerFee',
          'Margin',
          'ClientInvoicedAt',
          'ClientPaidAt',
          'CompletedAt',
          'ArchivedAt',
        ],
        marginCsvRows,
      ),
    },
  ]

  let attachedFilesCount = 0
  const usedNames = new Set<string>()
  for (const inv of invRows) {
    if (!inv.fileId) continue
    const fileMeta = fileMap.get(inv.fileId)
    if (!fileMeta) continue
    const verified = resolveVerifiedExistingFilePath(filesDir, fileMeta.storedName)
    if (!verified) continue
    try {
      const base = `invoices/${sanitizeZipFilename(inv.invoiceNumber)}_${sanitizeZipFilename(fileMeta.originalName)}`
      let targetName = base
      let counter = 2
      while (usedNames.has(targetName.toLowerCase())) {
        targetName = `invoices/${counter}_${sanitizeZipFilename(inv.invoiceNumber)}_${sanitizeZipFilename(fileMeta.originalName)}`
        counter += 1
      }
      usedNames.add(targetName.toLowerCase())
      entries.push({ name: targetName, data: new Uint8Array(readFileSync(verified.fullPath)) })
      attachedFilesCount += 1
    } catch {
      // Skip unreadable files gracefully in archive export
    }
  }

  const label = monthFilter ?? 'all'
  const nowIso = nowUtcIso()
  db.transaction(
    (tx) => {
      insertAuditLogInTx(tx, {
        actor,
        action: 'finance.accounting_exported',
        entityType: 'export',
        entityId: label,
        summary: `Exported monthly accounting ZIP (${label}: ${invRows.length} invoices, ${courseRows.length} courses, ${attachedFilesCount} files)`,
        details: {
          month: monthFilter ?? null,
          invoiceCount: invRows.length,
          courseCount: courseRows.length,
          attachedFilesCount,
        },
        nowIso,
      })
    },
    { behavior: 'immediate' },
  )

  return {
    filename: `luminovia-accounting-${label}.zip`,
    data: createZipArchive(entries),
    invoiceCount: invRows.length,
    courseCount: courseRows.length,
    attachedFilesCount,
  }
}
