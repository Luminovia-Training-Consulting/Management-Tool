import { randomUUID } from 'node:crypto'
import { and, desc, eq, ne } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, courses, courseSessions, files, invoices, users } from '../db/schema'
import type { InvoiceRow } from '../db/schema'
import { computeInvoiceUrgency } from '../../shared/schemas/finance'
import type {
  CreateInvoiceInput,
  InvoiceStatus,
  InvoiceUrgency,
  UpdateInvoiceInput,
  UpdateInvoiceStatusInput,
} from '../../shared/schemas/finance'
import { isLecturerRole, isManagementRole } from '../../shared/schemas/common'
import type { ClientBillingStatus, CurrencyCode } from '../../shared/schemas/common'
import { formatBerlinDate, nowUtcIso } from '../../shared/utils/dates'
import { isCrossCurrencyAmountMismatch } from '../../shared/utils/money'
import { getCachedExchangeRates } from '../utils/fx-rates'
import {
  DaoError,
  enqueueEmailInTx,
  enqueueEmailsInTx,
  getActiveManagementEmailsInTx,
  insertAuditLogInTx,
  isLecturerUserSql,
  requireAdmin,
  requireManagement,
  safeJsonParse,
} from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'

export type { InvoiceUrgency }
export { computeInvoiceUrgency }
export type {
  AdminFinanceSummaryDto,
  CompanyFinanceSummaryDto,
  FinanceSummaryDto,
  LecturerFinanceSummaryDto,
  OperationalCourseItem,
  PipelineBucket,
} from './finance-analytics.dao'
import { getFinanceSummary, resolveExpectedAmount } from './finance-analytics.dao'
export { getFinanceSummary, resolveExpectedAmount }
export type { MonthlyAccountingExportResult } from './finance-export.dao'
export { exportMonthlyAccountingPackage } from './finance-export.dao'

export interface InvoiceDto {
  id: string
  invoiceNumber: string
  lecturerId: string
  lecturerName: string
  lecturerEmail: string
  lecturerAvatarFileId: string | null
  courseId: string | null
  courseCode: string | null
  courseTitle: string | null
  courseCurrency: CurrencyCode | null
  fileId: string | null
  fileName: string | null
  currency: CurrencyCode
  amountCents: number
  expectedAmountCents: number | null
  deltaCents: number | null
  amountMismatch: boolean
  status: InvoiceStatus
  notes: string
  dueDate: string | null
  urgency: InvoiceUrgency
  checkedAt: string | null
  checkedByUserId: string | null
  paidAt: string | null
  paidByUserId: string | null
  createdAt: string
  updatedAt: string
}

function buildInvoiceDto(
  row: InvoiceRow,
  lecturer: { name: string; email: string; avatarFileId: string | null } | null | undefined,
  course:
    | {
        lecturerId: string | null
        courseCode: string
        title: string
        currency: CurrencyCode
        lecturerFeeCents: number
        payoutSplitsJson: string
      }
    | null
    | undefined,
  fileName: string | null,
  todayBerlin: string,
  includeAuditActors = false,
): InvoiceDto {
  const dueDate = row.dueDate ?? null
  const expectedAmountCents = resolveExpectedAmount(course, row.lecturerId)
  const sameCurrency = !course || course.currency === row.currency
  let deltaCents: number | null = null
  let amountMismatch = false
  if (expectedAmountCents !== null) {
    if (sameCurrency) {
      deltaCents = row.amountCents - expectedAmountCents
      amountMismatch = deltaCents !== 0
    } else if (course) {
      amountMismatch = isCrossCurrencyAmountMismatch(
        row.amountCents,
        row.currency,
        expectedAmountCents,
        course.currency,
        getCachedExchangeRates(),
      )
    }
  }
  return {
    id: row.id,
    invoiceNumber: row.invoiceNumber,
    lecturerId: row.lecturerId,
    lecturerName: lecturer?.name ?? 'Unknown',
    lecturerEmail: lecturer?.email ?? '',
    lecturerAvatarFileId: lecturer?.avatarFileId ?? null,
    courseId: row.courseId,
    courseCode: course?.courseCode ?? null,
    courseTitle: course?.title ?? null,
    courseCurrency: course?.currency ?? null,
    fileId: row.fileId,
    fileName,
    currency: row.currency,
    amountCents: row.amountCents,
    expectedAmountCents,
    deltaCents,
    amountMismatch,
    status: row.status,
    notes: row.notes,
    dueDate,
    urgency: computeInvoiceUrgency(row.status, dueDate, todayBerlin),
    checkedAt: row.checkedAt ?? null,
    checkedByUserId: includeAuditActors ? (row.checkedByUserId ?? null) : null,
    paidAt: row.paidAt,
    paidByUserId: includeAuditActors ? row.paidByUserId : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

const INVOICE_WITH = {
  lecturer: { columns: { name: true, email: true, avatarFileId: true } },
  course: {
    columns: {
      lecturerId: true,
      courseCode: true,
      title: true,
      currency: true,
      lecturerFeeCents: true,
      payoutSplitsJson: true,
    },
  },
  file: { columns: { originalName: true } },
} as const

function loadInvoiceDtoInTx(tx: DbOrTx, row: InvoiceRow, includeAuditActors = true): InvoiceDto {
  const full = tx.query.invoices
    .findFirst({ where: eq(invoices.id, row.id), with: INVOICE_WITH })
    .sync()
  return buildInvoiceDto(
    full ?? row,
    full?.lecturer,
    full?.course,
    full?.file?.originalName ?? null,
    formatBerlinDate(),
    includeAuditActors,
  )
}

export function listInvoices(
  actor: SessionActor,
  db: AppDatabase = getDb().db,
  scope?: 'platform' | 'personal',
): InvoiceDto[] {
  if (actor.role === 'company') {
    throw new DaoError(403, 'FORBIDDEN', 'Companies cannot access lecturer payout invoices')
  }
  const isMgmt = isManagementRole(actor.role) && scope !== 'personal'
  const rows = db.query.invoices
    .findMany({
      where: isMgmt ? undefined : eq(invoices.lecturerId, actor.id),
      orderBy: [desc(invoices.createdAt)],
      with: INVOICE_WITH,
    })
    .sync()

  const todayBerlin = formatBerlinDate()
  return rows.map((row) =>
    buildInvoiceDto(
      row,
      row.lecturer,
      row.course,
      row.file?.originalName ?? null,
      todayBerlin,
      isMgmt,
    ),
  )
}

const ALREADY_INVOICED_MSG =
  'Für diesen Kurs existiert bereits eine aktive Rechnung dieses Dozenten. Abgelehnte Rechnungen blockieren keinen neuen Upload; offene Rechnungen können vom Admin gelöscht werden.'

function isLecturerOnCourseInTx(
  tx: DbOrTx,
  courseId: string,
  courseLecturerId: string | null,
  lecturerId: string,
): boolean {
  if (courseLecturerId === lecturerId) return true
  const sub = tx
    .select({ id: courseSessions.id })
    .from(courseSessions)
    .where(and(eq(courseSessions.courseId, courseId), eq(courseSessions.lecturerId, lecturerId)))
    .get()
  return Boolean(sub)
}

function nextInvoiceAuditTimestamps(
  existing: InvoiceRow,
  nextStatus: InvoiceStatus,
  actorId: string,
  nowIso: string,
) {
  const checkedAt =
    nextStatus === 'checked' || nextStatus === 'paid' ? (existing.checkedAt ?? nowIso) : null
  const checkedByUserId =
    nextStatus === 'checked' || nextStatus === 'paid' ? (existing.checkedByUserId ?? actorId) : null
  const paidAt =
    nextStatus === 'paid'
      ? existing.status === 'paid' && existing.paidAt
        ? existing.paidAt
        : nowIso
      : null
  const paidByUserId =
    nextStatus === 'paid'
      ? existing.status === 'paid' && existing.paidByUserId
        ? existing.paidByUserId
        : actorId
      : null
  return { checkedAt, checkedByUserId, paidAt, paidByUserId }
}

export function createInvoice(
  actor: SessionActor,
  input: CreateInvoiceInput,
  lecturerIdOverride?: string,
  db: AppDatabase = getDb().db,
): InvoiceDto {
  if (actor.role === 'company') {
    throw new DaoError(403, 'FORBIDDEN', 'Companies cannot submit lecturer invoices')
  }
  const isMgmt = isManagementRole(actor.role)
  if (!isMgmt && !isLecturerRole(actor.role) && !actor.isLecturer) {
    throw new DaoError(403, 'FORBIDDEN', 'Only lecturers can submit payout invoices')
  }
  const lecturerId = isMgmt && lecturerIdOverride ? lecturerIdOverride : actor.id

  return db.transaction(
    (tx) => {
      const lecturer = tx
        .select({ id: users.id, role: users.role })
        .from(users)
        .where(and(eq(users.id, lecturerId), isLecturerUserSql()))
        .get()
      if (!lecturer) {
        throw new DaoError(404, 'LECTURER_NOT_FOUND', 'Lecturer not found')
      }
      if (actor.role === 'manager' && lecturer.id !== actor.id && isManagementRole(lecturer.role)) {
        throw new DaoError(
          403,
          'FORBIDDEN',
          'Managers cannot create invoices on behalf of other management accounts',
        )
      }

      let resolvedCurrency: CurrencyCode = input.currency ?? 'EUR'
      let resolvedCourseCompanyId: string | null = null
      if (input.courseId) {
        const course = tx
          .select({
            id: courses.id,
            companyId: courses.companyId,
            lecturerId: courses.lecturerId,
            currency: courses.currency,
            status: courses.status,
            payoutSplitsJson: courses.payoutSplitsJson,
          })
          .from(courses)
          .where(eq(courses.id, input.courseId))
          .get()
        if (!course) {
          throw new DaoError(404, 'COURSE_NOT_FOUND', 'Linked course not found')
        }
        resolvedCourseCompanyId = course.companyId
        if (course.status !== 'assigned' && course.status !== 'completed') {
          throw new DaoError(
            409,
            'INVALID_COURSE_STATUS',
            'Invoices can only be linked to assigned or completed courses',
          )
        }
        const splits = safeJsonParse<Array<{ lecturerId?: string }>>(course.payoutSplitsJson, [])
        const inSplit = splits.some((s) => s.lecturerId === lecturerId)
        const onCourse = isLecturerOnCourseInTx(tx, course.id, course.lecturerId, lecturerId)
        if ((!isMgmt || lecturerId === actor.id) && !inSplit && !onCourse) {
          throw new DaoError(403, 'FORBIDDEN', 'You can only invoice courses assigned to you')
        }
        if (isMgmt && !inSplit && !onCourse) {
          throw new DaoError(
            400,
            'LECTURER_COURSE_MISMATCH',
            'Der angegebene Dozent ist diesem Kurs weder als Hauptdozent, Session-Dozent noch als Split-Empfänger zugewiesen',
          )
        }
        if (!input.currency) resolvedCurrency = course.currency
        // Duplicate check scoped per (courseId, lecturerId) so split-payout co-lecturers can each invoice.
        const existingForPair = tx
          .select({ id: invoices.id })
          .from(invoices)
          .where(
            and(
              eq(invoices.courseId, input.courseId),
              eq(invoices.lecturerId, lecturerId),
              ne(invoices.status, 'rejected'),
            ),
          )
          .get()
        if (existingForPair) {
          throw new DaoError(409, 'COURSE_ALREADY_INVOICED', ALREADY_INVOICED_MSG)
        }
      } else {
        const normalizedNumber = input.invoiceNumber.trim().toLowerCase()
        const dupNumber = tx
          .select({ id: invoices.id, invoiceNumber: invoices.invoiceNumber })
          .from(invoices)
          .where(and(eq(invoices.lecturerId, lecturerId), ne(invoices.status, 'rejected')))
          .all()
          .some((row) => row.invoiceNumber.trim().toLowerCase() === normalizedNumber)
        if (dupNumber) {
          throw new DaoError(
            409,
            'DUPLICATE_INVOICE_NUMBER',
            'An active invoice with this invoice number already exists for this lecturer',
          )
        }
      }

      if (input.fileId) {
        const file = tx
          .select({
            id: files.id,
            ownerUserId: files.ownerUserId,
            category: files.category,
          })
          .from(files)
          .where(eq(files.id, input.fileId))
          .get()
        if (!file) throw new DaoError(404, 'FILE_NOT_FOUND', 'Attached invoice file not found')
        if (file.category !== 'invoice') {
          throw new DaoError(
            400,
            'INVALID_FILE_CATEGORY',
            'Attached file must have category "invoice"',
          )
        }
        if (file.ownerUserId !== lecturerId && !isMgmt) {
          throw new DaoError(403, 'FORBIDDEN', 'You can only attach your own invoice file')
        }
        if (isMgmt && file.ownerUserId !== lecturerId) {
          throw new DaoError(
            403,
            'FORBIDDEN',
            'Attached invoice file does not belong to the specified lecturer',
          )
        }
        if (input.courseId && resolvedCourseCompanyId) {
          tx.update(files)
            .set({ courseId: input.courseId, companyId: resolvedCourseCompanyId })
            .where(eq(files.id, input.fileId))
            .run()
        }
      }

      const id = randomUUID()
      const nowIso = nowUtcIso()
      const row = tx
        .insert(invoices)
        .values({
          id,
          invoiceNumber: input.invoiceNumber.trim(),
          lecturerId,
          courseId: input.courseId ?? null,
          fileId: input.fileId ?? null,
          currency: resolvedCurrency,
          amountCents: input.amountCents,
          status: 'open',
          notes: (input.notes ?? '').trim(),
          dueDate: input.dueDate ?? null,
          checkedAt: null,
          checkedByUserId: null,
          paidAt: null,
          paidByUserId: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .returning()
        .get()
      if (!row) throw new DaoError(500, 'INVOICE_CREATE_FAILED', 'Failed to create invoice')

      insertAuditLogInTx(tx, {
        actor,
        action: 'invoice.created',
        entityType: 'invoice',
        entityId: id,
        summary: `Submitted invoice ${row.invoiceNumber} (${row.amountCents} ${row.currency} cents)`,
        details: {
          lecturerId,
          courseId: row.courseId,
          currency: row.currency,
          amountCents: row.amountCents,
          dueDate: row.dueDate,
        },
        nowIso,
      })

      const dto = loadInvoiceDtoInTx(tx, row, isMgmt)
      const mismatchNote = dto.amountMismatch
        ? `\n⚠️ Betragsabweichung erkannt: erwartet ${((dto.expectedAmountCents ?? 0) / 100).toFixed(2)} ${dto.currency}`
        : ''
      enqueueEmailsInTx(
        tx,
        getActiveManagementEmailsInTx(tx),
        `[Luminovia] Neue Rechnung eingereicht: ${row.invoiceNumber}`,
        `Dozent: ${dto.lecturerName} (${dto.lecturerEmail})\nRechnungsnummer: ${row.invoiceNumber}\nBetrag: ${(row.amountCents / 100).toFixed(2)} ${row.currency}${mismatchNote}${dto.dueDate ? `\nFällig bis: ${dto.dueDate}` : ''}${dto.courseTitle ? `\nKurs: ${dto.courseTitle} (${dto.courseCode})` : ''}`,
        undefined,
        nowIso,
        { category: 'finance', link: '/finance' },
      )

      return dto
    },
    { behavior: 'immediate' },
  )
}

export function updateInvoiceStatus(
  actor: SessionActor,
  invoiceId: string,
  input: UpdateInvoiceStatusInput,
  db: AppDatabase = getDb().db,
): InvoiceDto {
  requireManagement(actor)

  return db.transaction(
    (tx) => {
      const existing = tx.select().from(invoices).where(eq(invoices.id, invoiceId)).get()
      if (!existing) throw new DaoError(404, 'INVOICE_NOT_FOUND', 'Invoice not found')
      if (
        actor.role !== 'admin' &&
        existing.lecturerId === actor.id &&
        (input.status === 'checked' || input.status === 'paid')
      ) {
        throw new DaoError(
          403,
          'SELF_APPROVAL_FORBIDDEN',
          'Managers cannot approve or mark their own invoices as paid',
        )
      }

      if (existing.courseId && input.status !== 'rejected') {
        const duplicate = tx
          .select({ id: invoices.id })
          .from(invoices)
          .where(
            and(
              eq(invoices.courseId, existing.courseId),
              eq(invoices.lecturerId, existing.lecturerId),
              ne(invoices.id, invoiceId),
              ne(invoices.status, 'rejected'),
            ),
          )
          .get()
        if (duplicate) throw new DaoError(409, 'COURSE_ALREADY_INVOICED', ALREADY_INVOICED_MSG)
      } else if (
        !existing.courseId &&
        existing.status === 'rejected' &&
        input.status !== 'rejected'
      ) {
        const normalizedNumber = existing.invoiceNumber.trim().toLowerCase()
        const dupNumber = tx
          .select({ id: invoices.id, invoiceNumber: invoices.invoiceNumber })
          .from(invoices)
          .where(
            and(
              eq(invoices.lecturerId, existing.lecturerId),
              ne(invoices.id, invoiceId),
              ne(invoices.status, 'rejected'),
            ),
          )
          .all()
          .some((row) => row.invoiceNumber.trim().toLowerCase() === normalizedNumber)
        if (dupNumber) {
          throw new DaoError(
            409,
            'DUPLICATE_INVOICE_NUMBER',
            'An active invoice with this invoice number already exists for this lecturer',
          )
        }
      }

      const nowIso = nowUtcIso()
      const ts = nextInvoiceAuditTimestamps(existing, input.status, actor.id, nowIso)
      const updated = tx
        .update(invoices)
        .set({
          status: input.status,
          notes: input.notes !== undefined ? input.notes.trim() : existing.notes,
          ...ts,
          updatedAt: nowIso,
        })
        .where(eq(invoices.id, invoiceId))
        .returning()
        .get()
      if (!updated) throw new DaoError(500, 'INVOICE_UPDATE_FAILED', 'Failed to update invoice')

      const dto = loadInvoiceDtoInTx(tx, updated)
      if (dto.lecturerEmail) {
        enqueueEmailInTx(tx, {
          to: dto.lecturerEmail,
          subject: `[Luminovia] Rechnungsstatus aktualisiert: ${updated.invoiceNumber} (${updated.status})`,
          text: `Hallo ${dto.lecturerName},\n\nder Status Ihrer Rechnung ${updated.invoiceNumber} wurde auf "${updated.status}" gesetzt.${updated.notes ? `\nHinweis: ${updated.notes}` : ''}`,
          nowIso,
          category: 'finance',
          link: '/finance',
        })
      }
      insertAuditLogInTx(tx, {
        actor,
        action: 'invoice.status_updated',
        entityType: 'invoice',
        entityId: invoiceId,
        summary: `Updated invoice ${updated.invoiceNumber} to ${updated.status}`,
        details: { status: updated.status, checkedAt: ts.checkedAt, paidAt: ts.paidAt },
        nowIso,
      })
      return dto
    },
    { behavior: 'immediate' },
  )
}

export function updateInvoiceByAdmin(
  actor: SessionActor,
  invoiceId: string,
  input: UpdateInvoiceInput,
  db: AppDatabase = getDb().db,
): InvoiceDto {
  requireManagement(actor)

  return db.transaction(
    (tx) => {
      const existing = tx.select().from(invoices).where(eq(invoices.id, invoiceId)).get()
      if (!existing) throw new DaoError(404, 'INVOICE_NOT_FOUND', 'Invoice not found')

      const nextStatus: InvoiceStatus = input.status ?? existing.status
      const nextCourseId = input.courseId !== undefined ? input.courseId : existing.courseId
      const courseChanged = input.courseId !== undefined && input.courseId !== existing.courseId
      if (actor.role !== 'admin' && existing.lecturerId === actor.id) {
        if (
          (input.status === 'checked' || input.status === 'paid') &&
          input.status !== existing.status
        ) {
          throw new DaoError(
            403,
            'SELF_APPROVAL_FORBIDDEN',
            'Managers cannot approve or mark their own invoices as paid',
          )
        }
        if (
          (input.amountCents !== undefined && input.amountCents !== existing.amountCents) ||
          (input.currency !== undefined && input.currency !== existing.currency) ||
          courseChanged
        ) {
          throw new DaoError(
            403,
            'SELF_EDIT_FORBIDDEN',
            'Managers cannot modify the amount, currency, or linked course of their own invoice',
          )
        }
      }

      if (nextCourseId) {
        const course = tx
          .select({
            id: courses.id,
            companyId: courses.companyId,
            status: courses.status,
            lecturerId: courses.lecturerId,
            payoutSplitsJson: courses.payoutSplitsJson,
          })
          .from(courses)
          .where(eq(courses.id, nextCourseId))
          .get()
        if (!course) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Linked course not found')
        if (courseChanged && course.status !== 'assigned' && course.status !== 'completed') {
          throw new DaoError(
            409,
            'INVALID_COURSE_STATUS',
            'Invoices can only be linked to assigned or completed courses',
          )
        }
        const splits = safeJsonParse<Array<{ lecturerId?: string }>>(course.payoutSplitsJson, [])
        const inSplit = splits.some((s) => s.lecturerId === existing.lecturerId)
        const onCourse = isLecturerOnCourseInTx(
          tx,
          course.id,
          course.lecturerId,
          existing.lecturerId,
        )
        if (!inSplit && !onCourse) {
          throw new DaoError(
            400,
            'LECTURER_COURSE_MISMATCH',
            'Der Dozent dieser Rechnung ist dem ausgewählten Kurs weder als Hauptdozent, Session-Dozent noch als Split-Empfänger zugewiesen',
          )
        }
        if (nextStatus !== 'rejected') {
          const duplicate = tx
            .select({ id: invoices.id })
            .from(invoices)
            .where(
              and(
                eq(invoices.courseId, nextCourseId),
                eq(invoices.lecturerId, existing.lecturerId),
                ne(invoices.id, invoiceId),
                ne(invoices.status, 'rejected'),
              ),
            )
            .get()
          if (duplicate) throw new DaoError(409, 'COURSE_ALREADY_INVOICED', ALREADY_INVOICED_MSG)
        }
        if (courseChanged && existing.fileId) {
          tx.update(files)
            .set({ courseId: nextCourseId, companyId: course.companyId })
            .where(eq(files.id, existing.fileId))
            .run()
        }
      } else if (courseChanged && existing.fileId) {
        tx.update(files)
          .set({ courseId: null, companyId: null })
          .where(eq(files.id, existing.fileId))
          .run()
      }

      const nextNumber =
        input.invoiceNumber !== undefined ? input.invoiceNumber.trim() : existing.invoiceNumber
      const reopeningFromRejected = existing.status === 'rejected' && nextStatus !== 'rejected'
      if (
        !nextCourseId &&
        nextStatus !== 'rejected' &&
        (reopeningFromRejected ||
          courseChanged ||
          nextNumber.toLowerCase() !== existing.invoiceNumber.trim().toLowerCase())
      ) {
        const normalizedNext = nextNumber.toLowerCase()
        const dupNumber = tx
          .select({ id: invoices.id, invoiceNumber: invoices.invoiceNumber })
          .from(invoices)
          .where(
            and(
              eq(invoices.lecturerId, existing.lecturerId),
              ne(invoices.id, invoiceId),
              ne(invoices.status, 'rejected'),
            ),
          )
          .all()
          .some((row) => row.invoiceNumber.trim().toLowerCase() === normalizedNext)
        if (dupNumber) {
          throw new DaoError(
            409,
            'DUPLICATE_INVOICE_NUMBER',
            'An active invoice with this invoice number already exists for this lecturer',
          )
        }
      }

      const nowIso = nowUtcIso()
      const ts =
        input.status !== undefined
          ? nextInvoiceAuditTimestamps(existing, nextStatus, actor.id, nowIso)
          : {
              checkedAt: existing.checkedAt,
              checkedByUserId: existing.checkedByUserId,
              paidAt: existing.paidAt,
              paidByUserId: existing.paidByUserId,
            }

      const updated = tx
        .update(invoices)
        .set({
          invoiceNumber:
            input.invoiceNumber !== undefined ? input.invoiceNumber.trim() : existing.invoiceNumber,
          currency: input.currency ?? existing.currency,
          amountCents: input.amountCents !== undefined ? input.amountCents : existing.amountCents,
          courseId: nextCourseId,
          dueDate: input.dueDate !== undefined ? input.dueDate : existing.dueDate,
          status: nextStatus,
          notes: input.notes !== undefined ? input.notes.trim() : existing.notes,
          ...ts,
          updatedAt: nowIso,
        })
        .where(eq(invoices.id, invoiceId))
        .returning()
        .get()
      if (!updated) throw new DaoError(500, 'INVOICE_UPDATE_FAILED', 'Failed to update invoice')

      insertAuditLogInTx(tx, {
        actor,
        action: 'invoice.updated',
        entityType: 'invoice',
        entityId: invoiceId,
        summary: `Updated invoice ${updated.invoiceNumber}`,
        details: {
          invoiceNumber: updated.invoiceNumber,
          currency: updated.currency,
          amountCents: updated.amountCents,
          courseId: updated.courseId,
          dueDate: updated.dueDate,
          status: updated.status,
          fields: Object.keys(input),
        },
        nowIso,
      })
      const lec = tx
        .select({ email: users.email, name: users.name })
        .from(users)
        .where(eq(users.id, updated.lecturerId))
        .get()
      if (lec) {
        enqueueEmailInTx(tx, {
          to: lec.email,
          subject: `[Luminovia] Rechnung aktualisiert: ${updated.invoiceNumber}`,
          text: `Ihre Rechnung ${updated.invoiceNumber} wurde aktualisiert (Status: ${updated.status}${updated.dueDate ? `, Fällig: ${updated.dueDate}` : ''}).`,
          nowIso,
          category: 'finance',
          link: '/finance',
        })
      }

      return loadInvoiceDtoInTx(tx, updated)
    },
    { behavior: 'immediate' },
  )
}

export function deleteInvoice(
  actor: SessionActor,
  invoiceId: string,
  db: AppDatabase = getDb().db,
): { deleted: true; id: string; storedFileName: string | null } {
  requireAdmin(actor)

  return db.transaction(
    (tx) => {
      const existing = tx.select().from(invoices).where(eq(invoices.id, invoiceId)).get()
      if (!existing) throw new DaoError(404, 'INVOICE_NOT_FOUND', 'Invoice not found')

      tx.delete(invoices).where(eq(invoices.id, invoiceId)).run()

      let storedFileName: string | null = null
      if (existing.fileId) {
        const stillReferenced = tx
          .select({ id: invoices.id })
          .from(invoices)
          .where(eq(invoices.fileId, existing.fileId))
          .get()
        if (!stillReferenced) {
          const invFile = tx
            .select({ id: files.id, storedName: files.storedName })
            .from(files)
            .where(and(eq(files.id, existing.fileId), eq(files.category, 'invoice')))
            .get()
          if (invFile) {
            tx.delete(files).where(eq(files.id, invFile.id)).run()
            storedFileName = invFile.storedName
          }
        }
      }

      const nowIso = nowUtcIso()
      insertAuditLogInTx(tx, {
        actor,
        action: 'invoice.deleted',
        entityType: 'invoice',
        entityId: invoiceId,
        summary: `Deleted invoice ${existing.invoiceNumber}`,
        details: {
          invoiceNumber: existing.invoiceNumber,
          lecturerId: existing.lecturerId,
          amountCents: existing.amountCents,
          deletedFile: storedFileName !== null,
        },
        nowIso,
      })
      const lec = tx
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, existing.lecturerId))
        .get()
      if (lec) {
        enqueueEmailInTx(tx, {
          to: lec.email,
          subject: `[Luminovia] Rechnung gelöscht: ${existing.invoiceNumber}`,
          text: `Ihre Rechnung ${existing.invoiceNumber} wurde entfernt. Sie können bei Bedarf eine neue Rechnung für den Kurs einreichen.`,
          nowIso,
          category: 'finance',
          link: '/finance',
        })
      }
      return { deleted: true as const, id: invoiceId, storedFileName }
    },
    { behavior: 'immediate' },
  )
}

/** 1-click Client AR Billing toggle (unbilled -> invoiced -> paid). Strictly management-only. */
export function updateCourseBillingStatus(
  actor: SessionActor,
  courseId: string,
  status: ClientBillingStatus,
  db: AppDatabase = getDb().db,
): {
  id: string
  courseCode: string
  clientBillingStatus: ClientBillingStatus
  clientInvoicedAt: string | null
  clientPaidAt: string | null
} {
  requireManagement(actor)

  return db.transaction(
    (tx) => {
      const existing = tx.select().from(courses).where(eq(courses.id, courseId)).get()
      if (!existing) throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
      if (
        existing.status === 'cancelled' &&
        existing.cancellationBilling !== 'billable' &&
        status !== 'unbilled'
      ) {
        throw new DaoError(
          409,
          'NON_BILLABLE_COURSE',
          'Nicht abrechenbare stornierte Kurse können nicht als in Rechnung gestellt oder bezahlt markiert werden',
        )
      }
      const nowIso = nowUtcIso()
      const clientInvoicedAt = status === 'unbilled' ? null : (existing.clientInvoicedAt ?? nowIso)
      const clientPaidAt = status === 'paid' ? (existing.clientPaidAt ?? nowIso) : null

      const updated = tx
        .update(courses)
        .set({
          clientBillingStatus: status,
          clientInvoicedAt,
          clientPaidAt,
          updatedAt: nowIso,
        })
        .where(eq(courses.id, courseId))
        .returning()
        .get()
      if (!updated)
        throw new DaoError(500, 'COURSE_UPDATE_FAILED', 'Failed to update billing status')

      insertAuditLogInTx(tx, {
        actor,
        action: 'course.updated',
        entityType: 'course',
        entityId: courseId,
        summary: `Set client billing status of ${existing.courseCode} to ${status}`,
        details: {
          before: existing.clientBillingStatus,
          after: status,
          clientInvoicedAt,
          clientPaidAt,
        },
        nowIso,
      })

      if (status !== existing.clientBillingStatus) {
        const company = tx
          .select({ name: companies.name, contactEmail: companies.contactEmail })
          .from(companies)
          .where(eq(companies.id, existing.companyId))
          .get()
        if (company) {
          enqueueEmailInTx(tx, {
            to: company.contactEmail,
            subject: `[Luminovia] Abrechnungsstatus: ${existing.courseCode} (${status})`,
            text: `Hallo ${company.name},\n\nder Abrechnungsstatus für den Kurs "${existing.title}" (${existing.courseCode}) wurde auf "${status}" gesetzt.`,
            nowIso,
            category: 'finance',
            link: '/finance',
          })
        }
      }

      return {
        id: updated.id,
        courseCode: updated.courseCode,
        clientBillingStatus: updated.clientBillingStatus,
        clientInvoicedAt: updated.clientInvoicedAt,
        clientPaidAt: updated.clientPaidAt,
      }
    },
    { behavior: 'immediate' },
  )
}
