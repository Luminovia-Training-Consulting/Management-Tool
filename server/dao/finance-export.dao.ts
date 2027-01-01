import { existsSync, readFileSync } from 'node:fs'
import { and, desc, gte, inArray, lte } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, courses, files, invoices, users } from '../db/schema'
import { createZipArchive } from '../../shared/utils/zip'
import { resolveFilesDir, resolveSafeStoredFilePath } from '../utils/file-storage'
import { requireManagement, safeJsonParse } from './audit.dao'
import type { SessionActor } from './audit.dao'

const UTF8_BOM = '\uFEFF'

function csvEscape(val: unknown): string {
  const str = String(val ?? '')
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
  return name.replaceAll(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+/, '') || 'invoice.pdf'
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

  const monthFilter = month && /^\d{4}-\d{2}$/.test(month) ? month : undefined
  const invWhere = monthFilter
    ? and(
        gte(invoices.createdAt, `${monthFilter}-01T00:00:00.000Z`),
        lte(invoices.createdAt, `${monthFilter}-31T23:59:59.999Z`),
      )
    : undefined
  const courseWhere = monthFilter
    ? and(
        gte(courses.firstStartDate, `${monthFilter}-01`),
        lte(courses.firstStartDate, `${monthFilter}-31`),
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

  const invoiceCsvRows = invRows.map((inv) => {
    const lec = userMap.get(inv.lecturerId)
    const course = inv.courseId ? courseById.get(inv.courseId) : undefined
    let expectedCents: number | null = null
    if (course) {
      const splits = safeJsonParse<Array<{ lecturerId?: string; amountCents?: number }>>(
        course.payoutSplitsJson,
        [],
      )
      const split = splits.find((s) => s.lecturerId === inv.lecturerId)
      expectedCents =
        typeof split?.amountCents === 'number' ? split.amountCents : course.lecturerFeeCents
    }
    const mismatch =
      course && expectedCents !== null && inv.currency === course.currency
        ? inv.amountCents !== expectedCents
        : false
    return [
      inv.invoiceNumber,
      lec?.name ?? inv.lecturerId,
      lec?.email ?? '',
      course?.courseCode ?? '',
      course?.title ?? '',
      inv.currency,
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
    const marginCents = c.companyPriceCents - c.lecturerFeeCents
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
      (c.companyPriceCents / 100).toFixed(2),
      (c.lecturerFeeCents / 100).toFixed(2),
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
    try {
      const absPath = resolveSafeStoredFilePath(filesDir, fileMeta.storedName)
      if (!existsSync(absPath)) continue
      const base = `invoices/${sanitizeZipFilename(inv.invoiceNumber)}_${sanitizeZipFilename(fileMeta.originalName)}`
      let targetName = base
      let counter = 2
      while (usedNames.has(targetName)) {
        targetName = `invoices/${counter}_${sanitizeZipFilename(inv.invoiceNumber)}_${sanitizeZipFilename(fileMeta.originalName)}`
        counter += 1
      }
      usedNames.add(targetName)
      entries.push({ name: targetName, data: new Uint8Array(readFileSync(absPath)) })
      attachedFilesCount += 1
    } catch {
      // Skip invalid/traversal paths silently in archive export
    }
  }

  const label = monthFilter ?? 'all'
  return {
    filename: `luminovia-accounting-${label}.zip`,
    data: createZipArchive(entries),
    invoiceCount: invRows.length,
    courseCount: courseRows.length,
    attachedFilesCount,
  }
}
