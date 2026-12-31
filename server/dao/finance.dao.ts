import { randomUUID } from 'node:crypto'
import { and, desc, eq, inArray, like, ne } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, courses, files, invoices, ratings, users } from '../db/schema'
import type { InvoiceRow } from '../db/schema'
import type {
  CreateInvoiceInput,
  InvoiceStatus,
  UpdateInvoiceInput,
  UpdateInvoiceStatusInput,
} from '../../shared/schemas/finance'
import { isManagementRole } from '../../shared/schemas/common'
import type { LuminoviaTone } from '../../shared/schemas/common'
import {
  daysBetweenBerlinDates,
  formatBerlinDate,
  nowUtcIso,
  STANDARD_WORKING_DAYS_PER_YEAR,
} from '../../shared/utils/dates'
import { computeAvgRating } from '../../shared/utils/money'
import {
  DaoError,
  enqueueEmailInTx,
  enqueueEmailsInTx,
  getActiveManagementEmailsInTx,
  insertAuditLogInTx,
  isLecturerUserSql,
  requireAdmin,
  requireManagement,
} from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'

export type InvoiceUrgency =
  | 'paid'
  | 'rejected'
  | 'overdue'
  | 'immediate'
  | 'very_important'
  | 'due_soon'
  | 'important'
  | 'normal'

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
  fileId: string | null
  fileName: string | null
  amountCents: number
  status: InvoiceStatus
  notes: string
  dueDate: string | null
  urgency: InvoiceUrgency
  paidAt: string | null
  paidByUserId: string | null
  createdAt: string
  updatedAt: string
}

export interface AdminFinanceSummaryDto {
  role: 'admin'
  year: number | null
  totalRevenueCents: number
  totalLecturerFeesCents: number
  totalProfitCents: number
  totalCourses: number
  openInvoicesCount: number
  openInvoicesCents: number
  paidInvoicesCents: number
  avgRating: number | null
  perLecturer: Array<{
    lecturerId: string
    lecturerName: string
    lecturerEmail: string
    lecturerAvatarFileId: string | null
    coursesCount: number
    taughtDays: number
    totalFeeCents: number
    paidCents: number
    openInvoicesCents: number
    utilizationPercent: number
    avgRating: number | null
    ratingCount: number
  }>
  perCompany: Array<{
    companyId: string
    companyName: string
    companyCode: string
    logoFileId: string | null
    labelTone: LuminoviaTone
    coursesCount: number
    totalSpendCents: number
    totalProfitCents: number
  }>
  monthlySeries: Array<{
    month: string
    revenueCents: number
    feesCents: number
    profitCents: number
    coursesCount: number
  }>
}

export interface LecturerFinanceSummaryDto {
  role: 'lecturer'
  year: number | null
  totalEarnedCents: number
  paidCents: number
  openInvoicesCents: number
  openInvoicesCount: number
  totalCourses: number
  taughtDays: number
  utilizationPercent: number
  avgRating: number | null
  ratingCount: number
  coursesByStatus: Record<'draft' | 'published' | 'assigned' | 'completed' | 'cancelled', number>
  monthlyEarnings: Array<{
    month: string
    earnedCents: number
    coursesCount: number
  }>
}

export interface CompanyFinanceSummaryDto {
  role: 'company'
  year: number | null
  totalSpendCents: number
  totalCourses: number
  upcomingCourses: number
  avgRating: number | null
  perLecturer: Array<{
    lecturerId: string
    lecturerName: string
    lecturerAvatarFileId: string | null
    coursesCount: number
    taughtDays: number
    avgRating: number | null
    ratingCount: number
  }>
  monthlySpend: Array<{
    month: string
    spendCents: number
    coursesCount: number
  }>
}

export type FinanceSummaryDto =
  | AdminFinanceSummaryDto
  | LecturerFinanceSummaryDto
  | CompanyFinanceSummaryDto

export function computeInvoiceUrgency(
  status: InvoiceStatus,
  dueDate: string | null,
  todayBerlin: string = formatBerlinDate(),
): InvoiceUrgency {
  if (status === 'paid') return 'paid'
  if (status === 'rejected') return 'rejected'
  if (!dueDate) return 'normal'
  const days = daysBetweenBerlinDates(todayBerlin, dueDate)
  if (days < 0) return 'overdue'
  if (days <= 1) return 'immediate'
  if (days <= 3) return 'very_important'
  if (days <= 7) return 'due_soon'
  if (days <= 14) return 'important'
  return 'normal'
}

const avgStars = computeAvgRating

function utilizationPct(taughtDays: number, yearSpan = 1): number {
  const denom = STANDARD_WORKING_DAYS_PER_YEAR * Math.max(1, yearSpan)
  return Math.min(100, Math.round((taughtDays / denom) * 1000) / 10)
}

function buildInvoiceDto(
  row: InvoiceRow,
  lecturer: { name: string; email: string; avatarFileId: string | null } | undefined,
  course: { courseCode: string; title: string } | undefined,
  fileName: string | null,
  todayBerlin: string,
): InvoiceDto {
  const dueDate = row.dueDate ?? null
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
    fileId: row.fileId,
    fileName,
    amountCents: row.amountCents,
    status: row.status,
    notes: row.notes,
    dueDate,
    urgency: computeInvoiceUrgency(row.status, dueDate, todayBerlin),
    paidAt: row.paidAt,
    paidByUserId: row.paidByUserId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function loadInvoiceDtoInTx(tx: DbOrTx, row: InvoiceRow): InvoiceDto {
  const lecturer = tx
    .select({ name: users.name, email: users.email, avatarFileId: users.avatarFileId })
    .from(users)
    .where(eq(users.id, row.lecturerId))
    .get()
  const course = row.courseId
    ? tx
        .select({ courseCode: courses.courseCode, title: courses.title })
        .from(courses)
        .where(eq(courses.id, row.courseId))
        .get()
    : undefined
  const file = row.fileId
    ? tx
        .select({ originalName: files.originalName })
        .from(files)
        .where(eq(files.id, row.fileId))
        .get()
    : undefined
  return buildInvoiceDto(
    row,
    lecturer ? { ...lecturer, avatarFileId: lecturer.avatarFileId ?? null } : undefined,
    course,
    file?.originalName ?? null,
    formatBerlinDate(),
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

  const rows =
    isManagementRole(actor.role) && scope !== 'personal'
      ? db.select().from(invoices).orderBy(desc(invoices.createdAt)).all()
      : db
          .select()
          .from(invoices)
          .where(eq(invoices.lecturerId, actor.id))
          .orderBy(desc(invoices.createdAt))
          .all()

  if (rows.length === 0) return []
  const lecturerIds = [...new Set(rows.map((r) => r.lecturerId))]
  const courseIds = [
    ...new Set(rows.map((r) => r.courseId).filter((id): id is string => Boolean(id))),
  ]
  const fileIds = [...new Set(rows.map((r) => r.fileId).filter((id): id is string => Boolean(id)))]

  const userMap = new Map(
    db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        avatarFileId: users.avatarFileId,
      })
      .from(users)
      .where(inArray(users.id, lecturerIds))
      .all()
      .map((u) => [u.id, { name: u.name, email: u.email, avatarFileId: u.avatarFileId ?? null }]),
  )
  const courseMap =
    courseIds.length > 0
      ? new Map(
          db
            .select({ id: courses.id, courseCode: courses.courseCode, title: courses.title })
            .from(courses)
            .where(inArray(courses.id, courseIds))
            .all()
            .map((c) => [c.id, { courseCode: c.courseCode, title: c.title }]),
        )
      : new Map<string, { courseCode: string; title: string }>()
  const fileMap =
    fileIds.length > 0
      ? new Map(
          db
            .select({ id: files.id, originalName: files.originalName })
            .from(files)
            .where(inArray(files.id, fileIds))
            .all()
            .map((f) => [f.id, f.originalName]),
        )
      : new Map<string, string>()

  const todayBerlin = formatBerlinDate()
  return rows.map((row) =>
    buildInvoiceDto(
      row,
      userMap.get(row.lecturerId),
      row.courseId ? courseMap.get(row.courseId) : undefined,
      row.fileId ? (fileMap.get(row.fileId) ?? null) : null,
      todayBerlin,
    ),
  )
}

const ALREADY_INVOICED_MSG =
  'Für diesen Kurs existiert bereits eine aktive Rechnung. Abgelehnte Rechnungen blockieren keinen neuen Upload; offene Rechnungen können vom Admin gelöscht werden.'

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
  if (!isMgmt && actor.role !== 'lecturer' && !actor.isLecturer) {
    throw new DaoError(403, 'FORBIDDEN', 'Only lecturers can submit payout invoices')
  }
  const lecturerId = isMgmt && lecturerIdOverride ? lecturerIdOverride : actor.id

  return db.transaction(
    (tx) => {
      const lecturer = tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, lecturerId), isLecturerUserSql()))
        .get()
      if (!lecturer) {
        throw new DaoError(404, 'LECTURER_NOT_FOUND', 'Lecturer not found')
      }

      if (input.courseId) {
        const course = tx
          .select({ id: courses.id, lecturerId: courses.lecturerId })
          .from(courses)
          .where(eq(courses.id, input.courseId))
          .get()
        if (!course) {
          throw new DaoError(404, 'COURSE_NOT_FOUND', 'Linked course not found')
        }
        if (!isMgmt && course.lecturerId !== actor.id) {
          throw new DaoError(403, 'FORBIDDEN', 'You can only invoice courses assigned to you')
        }
        const existingForCourse = tx
          .select({ id: invoices.id })
          .from(invoices)
          .where(and(eq(invoices.courseId, input.courseId), ne(invoices.status, 'rejected')))
          .get()
        if (existingForCourse) {
          throw new DaoError(409, 'COURSE_ALREADY_INVOICED', ALREADY_INVOICED_MSG)
        }
      }

      if (input.fileId) {
        const file = tx
          .select({ id: files.id, ownerUserId: files.ownerUserId })
          .from(files)
          .where(eq(files.id, input.fileId))
          .get()
        if (!file) {
          throw new DaoError(404, 'FILE_NOT_FOUND', 'Attached invoice file not found')
        }
        if (!isMgmt && file.ownerUserId !== actor.id) {
          throw new DaoError(403, 'FORBIDDEN', 'You can only attach your own invoice file')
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
          amountCents: input.amountCents,
          status: 'open',
          notes: input.notes.trim(),
          dueDate: input.dueDate ?? null,
          paidAt: null,
          paidByUserId: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .returning()
        .get()

      if (!row) {
        throw new DaoError(500, 'INVOICE_CREATE_FAILED', 'Failed to create invoice')
      }

      insertAuditLogInTx(tx, {
        actor,
        action: 'invoice.created',
        entityType: 'invoice',
        entityId: id,
        summary: `Submitted invoice ${row.invoiceNumber} (${row.amountCents} cents)`,
        details: {
          lecturerId,
          courseId: row.courseId,
          amountCents: row.amountCents,
          dueDate: row.dueDate,
        },
        nowIso,
      })

      const dto = loadInvoiceDtoInTx(tx, row)
      const managementEmails = getActiveManagementEmailsInTx(tx)
      enqueueEmailsInTx(
        tx,
        managementEmails,
        `[Luminovia] Neue Rechnung eingereicht: ${row.invoiceNumber}`,
        `Dozent: ${dto.lecturerName} (${dto.lecturerEmail})\nRechnungsnummer: ${row.invoiceNumber}\nBetrag: ${(row.amountCents / 100).toFixed(2)} EUR${dto.dueDate ? `\nFällig bis: ${dto.dueDate}` : ''}${dto.courseTitle ? `\nKurs: ${dto.courseTitle} (${dto.courseCode})` : ''}`,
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
      if (!existing) {
        throw new DaoError(404, 'INVOICE_NOT_FOUND', 'Invoice not found')
      }

      const nowIso = nowUtcIso()
      const paidAt = input.status === 'paid' ? nowIso : null
      const paidByUserId = input.status === 'paid' ? actor.id : null

      const updated = tx
        .update(invoices)
        .set({
          status: input.status,
          notes: input.notes !== undefined ? input.notes.trim() : existing.notes,
          paidAt,
          paidByUserId,
          updatedAt: nowIso,
        })
        .where(eq(invoices.id, invoiceId))
        .returning()
        .get()

      if (!updated) {
        throw new DaoError(500, 'INVOICE_UPDATE_FAILED', 'Failed to update invoice')
      }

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
        details: { status: updated.status, paidAt },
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
      if (!existing) {
        throw new DaoError(404, 'INVOICE_NOT_FOUND', 'Invoice not found')
      }

      const nextCourseId = input.courseId !== undefined ? input.courseId : existing.courseId
      if (nextCourseId) {
        const course = tx
          .select({ id: courses.id })
          .from(courses)
          .where(eq(courses.id, nextCourseId))
          .get()
        if (!course) {
          throw new DaoError(404, 'COURSE_NOT_FOUND', 'Linked course not found')
        }
        const duplicateForCourse = tx
          .select({ id: invoices.id })
          .from(invoices)
          .where(
            and(
              eq(invoices.courseId, nextCourseId),
              ne(invoices.id, invoiceId),
              ne(invoices.status, 'rejected'),
            ),
          )
          .get()
        if (duplicateForCourse) {
          throw new DaoError(409, 'COURSE_ALREADY_INVOICED', ALREADY_INVOICED_MSG)
        }
      }

      const nowIso = nowUtcIso()
      const nextStatus: InvoiceStatus = input.status ?? existing.status
      let paidAt = existing.paidAt
      let paidByUserId = existing.paidByUserId
      if (input.status !== undefined) {
        if (nextStatus === 'paid') {
          paidAt = existing.status === 'paid' && existing.paidAt ? existing.paidAt : nowIso
          paidByUserId =
            existing.status === 'paid' && existing.paidByUserId ? existing.paidByUserId : actor.id
        } else {
          paidAt = null
          paidByUserId = null
        }
      }

      const updated = tx
        .update(invoices)
        .set({
          invoiceNumber:
            input.invoiceNumber !== undefined ? input.invoiceNumber.trim() : existing.invoiceNumber,
          amountCents: input.amountCents !== undefined ? input.amountCents : existing.amountCents,
          courseId: nextCourseId,
          dueDate: input.dueDate !== undefined ? input.dueDate : existing.dueDate,
          status: nextStatus,
          notes: input.notes !== undefined ? input.notes.trim() : existing.notes,
          paidAt,
          paidByUserId,
          updatedAt: nowIso,
        })
        .where(eq(invoices.id, invoiceId))
        .returning()
        .get()

      if (!updated) {
        throw new DaoError(500, 'INVOICE_UPDATE_FAILED', 'Failed to update invoice')
      }

      insertAuditLogInTx(tx, {
        actor,
        action: 'invoice.updated',
        entityType: 'invoice',
        entityId: invoiceId,
        summary: `Updated invoice ${updated.invoiceNumber}`,
        details: {
          invoiceNumber: updated.invoiceNumber,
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
      if (!existing) {
        throw new DaoError(404, 'INVOICE_NOT_FOUND', 'Invoice not found')
      }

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

function emptyMonths(): string[] {
  return ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12']
}

export function getFinanceSummary(
  actor: SessionActor,
  year?: number,
  db: AppDatabase = getDb().db,
  scope?: 'platform' | 'personal',
): FinanceSummaryDto {
  const yearPattern = year ? `${year}-%` : null
  const whereAll = (
    ...conds: Array<ReturnType<typeof eq> | ReturnType<typeof like> | undefined>
  ) => {
    const active = conds.filter((c): c is NonNullable<typeof c> => Boolean(c))
    return active.length > 0 ? and(...active) : undefined
  }
  const courseYear = yearPattern ? like(courses.firstStartDate, yearPattern) : undefined
  const invYear = yearPattern ? like(invoices.createdAt, yearPattern) : undefined
  const ratingYear = yearPattern ? like(ratings.createdAt, yearPattern) : undefined

  if (isManagementRole(actor.role) && scope !== 'personal') {
    const allCourses = db.select().from(courses).where(courseYear).all()
    const allInvoices = db.select().from(invoices).where(invYear).all()
    const allRatings = db.select().from(ratings).where(ratingYear).all()
    const billable = allCourses.filter((c) => c.status === 'assigned' || c.status === 'completed')
    const nonCancelled = allCourses.filter((c) => c.status !== 'cancelled')
    const totalRevenueCents = billable.reduce((s, c) => s + c.companyPriceCents, 0)
    const totalLecturerFeesCents = billable.reduce((s, c) => s + c.lecturerFeeCents, 0)
    const openInvs = allInvoices.filter((i) => i.status === 'open')
    const paidInvs = allInvoices.filter((i) => i.status === 'paid')

    const lecturers = db.select().from(users).where(isLecturerUserSql()).all()
    const perLecturer = lecturers.map((lec) => {
      const lecCourses = billable.filter((c) => c.lecturerId === lec.id)
      const taughtDays = lecCourses.reduce((s, c) => s + c.totalDays, 0)
      const lecInvs = allInvoices.filter((i) => i.lecturerId === lec.id)
      const stars = allRatings.filter((r) => r.lecturerId === lec.id).map((r) => r.stars)
      return {
        lecturerId: lec.id,
        lecturerName: lec.name,
        lecturerEmail: lec.email,
        lecturerAvatarFileId: lec.avatarFileId ?? null,
        coursesCount: lecCourses.length,
        taughtDays,
        totalFeeCents: lecCourses.reduce((s, c) => s + c.lecturerFeeCents, 0),
        paidCents: lecInvs
          .filter((i) => i.status === 'paid')
          .reduce((s, i) => s + i.amountCents, 0),
        openInvoicesCents: lecInvs
          .filter((i) => i.status === 'open')
          .reduce((s, i) => s + i.amountCents, 0),
        utilizationPercent: utilizationPct(
          taughtDays,
          year === undefined
            ? Math.max(1, new Set(lecCourses.map((c) => c.firstStartDate.slice(0, 4))).size)
            : 1,
        ),
        avgRating: avgStars(stars),
        ratingCount: stars.length,
      }
    })

    const perCompany = db
      .select()
      .from(companies)
      .all()
      .map((comp) => {
        const compCourses = billable.filter((c) => c.companyId === comp.id)
        const totalSpendCents = compCourses.reduce((s, c) => s + c.companyPriceCents, 0)
        const totalFees = compCourses.reduce((s, c) => s + c.lecturerFeeCents, 0)
        return {
          companyId: comp.id,
          companyName: comp.name,
          companyCode: comp.code,
          logoFileId: comp.logoFileId ?? null,
          labelTone: comp.labelTone,
          coursesCount: compCourses.length,
          totalSpendCents,
          totalProfitCents: totalSpendCents - totalFees,
        }
      })

    const monthlySeries = emptyMonths().map((month) => {
      const mCourses = billable.filter((c) => c.firstStartDate.slice(5, 7) === month)
      const revenueCents = mCourses.reduce((s, c) => s + c.companyPriceCents, 0)
      const feesCents = mCourses.reduce((s, c) => s + c.lecturerFeeCents, 0)
      return {
        month,
        revenueCents,
        feesCents,
        profitCents: revenueCents - feesCents,
        coursesCount: mCourses.length,
      }
    })

    return {
      role: 'admin',
      year: year ?? null,
      totalRevenueCents,
      totalLecturerFeesCents,
      totalProfitCents: totalRevenueCents - totalLecturerFeesCents,
      totalCourses: nonCancelled.length,
      openInvoicesCount: openInvs.length,
      openInvoicesCents: openInvs.reduce((s, i) => s + i.amountCents, 0),
      paidInvoicesCents: paidInvs.reduce((s, i) => s + i.amountCents, 0),
      avgRating: avgStars(allRatings.map((r) => r.stars)),
      perLecturer,
      perCompany,
      monthlySeries,
    }
  }

  if (actor.role === 'lecturer' || (isManagementRole(actor.role) && scope === 'personal')) {
    const ownCourses = db
      .select()
      .from(courses)
      .where(whereAll(eq(courses.lecturerId, actor.id), courseYear))
      .all()
    const ownInvs = db
      .select()
      .from(invoices)
      .where(whereAll(eq(invoices.lecturerId, actor.id), invYear))
      .all()
    const ownStars = db
      .select({ stars: ratings.stars })
      .from(ratings)
      .where(whereAll(eq(ratings.lecturerId, actor.id), ratingYear))
      .all()
      .map((r) => r.stars)
    const billable = ownCourses.filter((c) => c.status === 'assigned' || c.status === 'completed')
    const openInvs = ownInvs.filter((i) => i.status === 'open')
    const paidInvs = ownInvs.filter((i) => i.status === 'paid')
    const taughtDays = billable.reduce((s, c) => s + c.totalDays, 0)

    const coursesByStatus = { draft: 0, published: 0, assigned: 0, completed: 0, cancelled: 0 }
    for (const c of ownCourses) coursesByStatus[c.status] += 1

    const monthlyEarnings = emptyMonths().map((month) => {
      const mCourses = billable.filter((c) => c.firstStartDate.slice(5, 7) === month)
      return {
        month,
        earnedCents: mCourses.reduce((s, c) => s + c.lecturerFeeCents, 0),
        coursesCount: mCourses.length,
      }
    })

    return {
      role: 'lecturer',
      year: year ?? null,
      totalEarnedCents: billable.reduce((s, c) => s + c.lecturerFeeCents, 0),
      paidCents: paidInvs.reduce((s, i) => s + i.amountCents, 0),
      openInvoicesCents: openInvs.reduce((s, i) => s + i.amountCents, 0),
      openInvoicesCount: openInvs.length,
      totalCourses: billable.length,
      taughtDays,
      utilizationPercent: utilizationPct(
        taughtDays,
        year === undefined
          ? Math.max(1, new Set(billable.map((c) => c.firstStartDate.slice(0, 4))).size)
          : 1,
      ),
      avgRating: avgStars(ownStars),
      ratingCount: ownStars.length,
      coursesByStatus,
      monthlyEarnings,
    }
  }

  // Company role: NEVER return lecturer fees, invoices, or profit margins!
  if (!actor.companyId) {
    return {
      role: 'company',
      year: year ?? null,
      totalSpendCents: 0,
      totalCourses: 0,
      upcomingCourses: 0,
      avgRating: null,
      perLecturer: [],
      monthlySpend: emptyMonths().map((month) => ({ month, spendCents: 0, coursesCount: 0 })),
    }
  }
  const todayBerlin = formatBerlinDate()
  const compCourses = db
    .select()
    .from(courses)
    .where(whereAll(eq(courses.companyId, actor.companyId), courseYear))
    .all()
  const compRatings = db
    .select({ lecturerId: ratings.lecturerId, stars: ratings.stars })
    .from(ratings)
    .where(whereAll(eq(ratings.companyId, actor.companyId), ratingYear))
    .all()
  const nonCancelled = compCourses.filter((c) => c.status !== 'cancelled')
  const billable = compCourses.filter((c) => c.status === 'assigned' || c.status === 'completed')
  const upcomingCourses = nonCancelled.filter((c) => c.firstStartDate > todayBerlin).length
  const assignedIds = [
    ...new Set(billable.map((c) => c.lecturerId).filter((id): id is string => Boolean(id))),
  ]
  const lecturerUsers = new Map(
    assignedIds.length > 0
      ? db
          .select({ id: users.id, name: users.name, avatarFileId: users.avatarFileId })
          .from(users)
          .where(inArray(users.id, assignedIds))
          .all()
          .map((u) => [u.id, { name: u.name, avatarFileId: u.avatarFileId ?? null }])
      : [],
  )

  const perLecturerMap = new Map<
    string,
    {
      lecturerId: string
      lecturerName: string
      lecturerAvatarFileId: string | null
      coursesCount: number
      taughtDays: number
    }
  >()
  for (const c of billable) {
    if (!c.lecturerId) continue
    const lec = lecturerUsers.get(c.lecturerId)
    const existing = perLecturerMap.get(c.lecturerId) ?? {
      lecturerId: c.lecturerId,
      lecturerName: lec?.name ?? 'Unknown',
      lecturerAvatarFileId: lec?.avatarFileId ?? null,
      coursesCount: 0,
      taughtDays: 0,
    }
    existing.coursesCount += 1
    existing.taughtDays += c.totalDays
    perLecturerMap.set(c.lecturerId, existing)
  }

  return {
    role: 'company',
    year: year ?? null,
    totalSpendCents: billable.reduce((s, c) => s + c.companyPriceCents, 0),
    totalCourses: nonCancelled.length,
    upcomingCourses,
    avgRating: avgStars(compRatings.map((r) => r.stars)),
    perLecturer: Array.from(perLecturerMap.values()).map((item) => {
      const stars = compRatings.filter((r) => r.lecturerId === item.lecturerId).map((r) => r.stars)
      return { ...item, avgRating: avgStars(stars), ratingCount: stars.length }
    }),
    monthlySpend: emptyMonths().map((month) => {
      const mCourses = billable.filter((c) => c.firstStartDate.slice(5, 7) === month)
      return {
        month,
        spendCents: mCourses.reduce((s, c) => s + c.companyPriceCents, 0),
        coursesCount: mCourses.length,
      }
    }),
  }
}
