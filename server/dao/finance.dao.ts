import { randomUUID } from 'node:crypto'
import { and, desc, eq } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, courses, files, invoices, ratings, users } from '../db/schema'
import type { InvoiceRow, RatingRow } from '../db/schema'
import type {
  CreateInvoiceInput,
  CreateRatingInput,
  InvoiceStatus,
  UpdateInvoiceStatusInput,
} from '../../shared/schemas/finance'
import type { LuminoviaTone } from '../../shared/schemas/common'
import {
  formatBerlinDate,
  nowUtcIso,
  STANDARD_WORKING_DAYS_PER_YEAR,
} from '../../shared/utils/dates'
import {
  DaoError,
  enqueueEmailInTx,
  enqueueEmailsInTx,
  getActiveAdminEmailsInTx,
  insertAuditLogInTx,
  requireAdmin,
} from './audit.dao'
import type { SessionActor } from './audit.dao'

export interface InvoiceDto {
  id: string
  invoiceNumber: string
  lecturerId: string
  lecturerName: string
  lecturerEmail: string
  courseId: string | null
  courseCode: string | null
  courseTitle: string | null
  fileId: string | null
  fileName: string | null
  amountCents: number
  status: InvoiceStatus
  notes: string
  paidAt: string | null
  paidByUserId: string | null
  createdAt: string
  updatedAt: string
}

export interface RatingDto {
  id: string
  lecturerId: string
  lecturerName: string
  companyId: string | null
  companyName: string | null
  courseId: string | null
  courseCode: string | null
  authorUserId: string | null
  authorName: string
  stars: number
  comment: string
  createdAt: string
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

function avgStars(list: number[]): number | null {
  if (list.length === 0) return null
  return Math.round((list.reduce((a, b) => a + b, 0) / list.length) * 10) / 10
}

function utilizationPct(taughtDays: number, yearSpan = 1): number {
  const denom = STANDARD_WORKING_DAYS_PER_YEAR * Math.max(1, yearSpan)
  return Math.min(100, Math.round((taughtDays / denom) * 1000) / 10)
}

function buildInvoiceDto(
  row: InvoiceRow,
  userMap: Map<string, { name: string; email: string }>,
  courseMap: Map<string, { courseCode: string; title: string }>,
  fileMap: Map<string, string>,
): InvoiceDto {
  const lec = userMap.get(row.lecturerId)
  const course = row.courseId ? courseMap.get(row.courseId) : undefined
  return {
    id: row.id,
    invoiceNumber: row.invoiceNumber,
    lecturerId: row.lecturerId,
    lecturerName: lec?.name ?? 'Unknown',
    lecturerEmail: lec?.email ?? '',
    courseId: row.courseId,
    courseCode: course?.courseCode ?? null,
    courseTitle: course?.title ?? null,
    fileId: row.fileId,
    fileName: row.fileId ? (fileMap.get(row.fileId) ?? null) : null,
    amountCents: row.amountCents,
    status: row.status,
    notes: row.notes,
    paidAt: row.paidAt,
    paidByUserId: row.paidByUserId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

export function listInvoices(actor: SessionActor, db: AppDatabase = getDb().db): InvoiceDto[] {
  if (actor.role === 'company') {
    throw new DaoError(403, 'FORBIDDEN', 'Companies cannot access lecturer payout invoices')
  }

  const rows =
    actor.role === 'admin'
      ? db.select().from(invoices).orderBy(desc(invoices.createdAt)).all()
      : db
          .select()
          .from(invoices)
          .where(eq(invoices.lecturerId, actor.id))
          .orderBy(desc(invoices.createdAt))
          .all()

  const userMap = new Map(
    db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .all()
      .map((u) => [u.id, { name: u.name, email: u.email }]),
  )
  const courseMap = new Map(
    db
      .select({ id: courses.id, courseCode: courses.courseCode, title: courses.title })
      .from(courses)
      .all()
      .map((c) => [c.id, { courseCode: c.courseCode, title: c.title }]),
  )
  const fileMap = new Map(
    db
      .select({ id: files.id, originalName: files.originalName })
      .from(files)
      .all()
      .map((f) => [f.id, f.originalName]),
  )

  return rows.map((row) => buildInvoiceDto(row, userMap, courseMap, fileMap))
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
  const lecturerId = actor.role === 'admin' && lecturerIdOverride ? lecturerIdOverride : actor.id

  return db.transaction(
    (tx) => {
      const lecturer = tx
        .select({ id: users.id, name: users.name, email: users.email, role: users.role })
        .from(users)
        .where(and(eq(users.id, lecturerId), eq(users.role, 'lecturer')))
        .get()
      if (!lecturer) {
        throw new DaoError(404, 'LECTURER_NOT_FOUND', 'Lecturer not found')
      }

      let courseInfo: { courseCode: string; title: string } | null = null
      if (input.courseId) {
        const course = tx.select().from(courses).where(eq(courses.id, input.courseId)).get()
        if (!course) {
          throw new DaoError(404, 'COURSE_NOT_FOUND', 'Linked course not found')
        }
        if (actor.role === 'lecturer' && course.lecturerId !== actor.id) {
          throw new DaoError(403, 'FORBIDDEN', 'You can only invoice courses assigned to you')
        }
        courseInfo = { courseCode: course.courseCode, title: course.title }
      }

      let fileName: string | null = null
      if (input.fileId) {
        const file = tx.select().from(files).where(eq(files.id, input.fileId)).get()
        if (!file) {
          throw new DaoError(404, 'FILE_NOT_FOUND', 'Attached invoice file not found')
        }
        if (actor.role === 'lecturer' && file.ownerUserId !== actor.id) {
          throw new DaoError(403, 'FORBIDDEN', 'You can only attach your own invoice file')
        }
        fileName = file.originalName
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
        details: { lecturerId, courseId: row.courseId, amountCents: row.amountCents },
        nowIso,
      })

      const adminEmails = getActiveAdminEmailsInTx(tx)
      enqueueEmailsInTx(
        tx,
        adminEmails,
        `[Luminovia] Neue Rechnung eingereicht: ${row.invoiceNumber}`,
        `Dozent: ${lecturer.name} (${lecturer.email})\nRechnungsnummer: ${row.invoiceNumber}\nBetrag: ${(row.amountCents / 100).toFixed(2)} EUR${courseInfo ? `\nKurs: ${courseInfo.title} (${courseInfo.courseCode})` : ''}`,
        undefined,
        nowIso,
      )

      return {
        id: row.id,
        invoiceNumber: row.invoiceNumber,
        lecturerId: row.lecturerId,
        lecturerName: lecturer.name,
        lecturerEmail: lecturer.email,
        courseId: row.courseId,
        courseCode: courseInfo?.courseCode ?? null,
        courseTitle: courseInfo?.title ?? null,
        fileId: row.fileId,
        fileName,
        amountCents: row.amountCents,
        status: row.status,
        notes: row.notes,
        paidAt: row.paidAt,
        paidByUserId: row.paidByUserId,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      }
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
  requireAdmin(actor)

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

      const lecturer = tx
        .select({ name: users.name, email: users.email })
        .from(users)
        .where(eq(users.id, updated.lecturerId))
        .get()
      const course = updated.courseId
        ? tx
            .select({ courseCode: courses.courseCode, title: courses.title })
            .from(courses)
            .where(eq(courses.id, updated.courseId))
            .get()
        : undefined
      const file = updated.fileId
        ? tx
            .select({ originalName: files.originalName })
            .from(files)
            .where(eq(files.id, updated.fileId))
            .get()
        : undefined

      if (lecturer) {
        enqueueEmailInTx(tx, {
          to: lecturer.email,
          subject: `[Luminovia] Rechnungsstatus aktualisiert: ${updated.invoiceNumber} (${updated.status})`,
          text: `Hallo ${lecturer.name},\n\nder Status Ihrer Rechnung ${updated.invoiceNumber} wurde auf "${updated.status}" gesetzt.${updated.notes ? `\nHinweis: ${updated.notes}` : ''}`,
          nowIso,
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

      return {
        id: updated.id,
        invoiceNumber: updated.invoiceNumber,
        lecturerId: updated.lecturerId,
        lecturerName: lecturer?.name ?? 'Unknown',
        lecturerEmail: lecturer?.email ?? '',
        courseId: updated.courseId,
        courseCode: course?.courseCode ?? null,
        courseTitle: course?.title ?? null,
        fileId: updated.fileId,
        fileName: file?.originalName ?? null,
        amountCents: updated.amountCents,
        status: updated.status,
        notes: updated.notes,
        paidAt: updated.paidAt,
        paidByUserId: updated.paidByUserId,
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
      }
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
        nowIso: nowUtcIso(),
      })

      return { deleted: true as const, id: invoiceId, storedFileName }
    },
    { behavior: 'immediate' },
  )
}

export function listRatings(
  actor: SessionActor,
  lecturerId?: string,
  db: AppDatabase = getDb().db,
): RatingDto[] {
  let rows: RatingRow[] = db.select().from(ratings).orderBy(desc(ratings.createdAt)).all()

  if (actor.role === 'lecturer') {
    rows = rows.filter((r) => r.lecturerId === actor.id)
  } else if (actor.role === 'company' && !lecturerId) {
    rows = rows.filter((r) => actor.companyId && r.companyId === actor.companyId)
  }

  if (lecturerId) {
    rows = rows.filter((r) => r.lecturerId === lecturerId)
  }

  const userMap = new Map(
    db
      .select({ id: users.id, name: users.name })
      .from(users)
      .all()
      .map((u) => [u.id, u.name]),
  )
  const companyMap = new Map(
    db
      .select({ id: companies.id, name: companies.name })
      .from(companies)
      .all()
      .map((c) => [c.id, c.name]),
  )
  const courseMap = new Map(
    db
      .select({ id: courses.id, courseCode: courses.courseCode })
      .from(courses)
      .all()
      .map((c) => [c.id, c.courseCode]),
  )

  return rows.map((r) => {
    const isRedacted =
      actor.role === 'company' &&
      Boolean(lecturerId) &&
      !(actor.companyId && r.companyId === actor.companyId)

    return {
      id: r.id,
      lecturerId: r.lecturerId,
      lecturerName: userMap.get(r.lecturerId) ?? 'Unknown',
      companyId: isRedacted ? null : r.companyId,
      companyName: isRedacted
        ? 'Verifiziertes Unternehmen'
        : r.companyId
          ? (companyMap.get(r.companyId) ?? null)
          : null,
      courseId: isRedacted ? null : r.courseId,
      courseCode: isRedacted ? null : r.courseId ? (courseMap.get(r.courseId) ?? null) : null,
      authorUserId: isRedacted ? null : r.authorUserId,
      authorName: isRedacted ? 'Verifiziertes Unternehmen' : r.authorName,
      stars: r.stars,
      comment: r.comment,
      createdAt: r.createdAt,
    }
  })
}

export function createRating(
  actor: SessionActor,
  input: CreateRatingInput,
  db: AppDatabase = getDb().db,
): RatingDto {
  if (actor.role === 'lecturer') {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot submit ratings')
  }

  return db.transaction(
    (tx) => {
      const lecturer = tx
        .select({ id: users.id, name: users.name, email: users.email })
        .from(users)
        .where(and(eq(users.id, input.lecturerId), eq(users.role, 'lecturer')))
        .get()
      if (!lecturer) {
        throw new DaoError(404, 'LECTURER_NOT_FOUND', 'Lecturer not found')
      }

      let resolvedCompanyId: string | null = actor.role === 'company' ? actor.companyId : null
      let courseCode: string | null = null
      if (input.courseId) {
        const course = tx.select().from(courses).where(eq(courses.id, input.courseId)).get()
        if (!course) {
          throw new DaoError(404, 'COURSE_NOT_FOUND', 'Course not found')
        }
        if (actor.role === 'company' && course.companyId !== actor.companyId) {
          throw new DaoError(403, 'FORBIDDEN', 'You can only rate courses for your own company')
        }
        resolvedCompanyId = resolvedCompanyId ?? course.companyId
        courseCode = course.courseCode
      }

      const company = resolvedCompanyId
        ? tx.select().from(companies).where(eq(companies.id, resolvedCompanyId)).get()
        : undefined

      const id = randomUUID()
      const nowIso = nowUtcIso()
      const created = tx
        .insert(ratings)
        .values({
          id,
          lecturerId: input.lecturerId,
          companyId: resolvedCompanyId,
          courseId: input.courseId ?? null,
          authorUserId: actor.id,
          authorName: actor.name,
          stars: input.stars,
          comment: input.comment.trim(),
          createdAt: nowIso,
        })
        .returning()
        .get()

      if (!created) {
        throw new DaoError(500, 'RATING_CREATE_FAILED', 'Failed to create rating')
      }

      enqueueEmailInTx(tx, {
        to: lecturer.email,
        subject: `[Luminovia] Neue Bewertung erhalten (${input.stars}/5 Sterne)`,
        text: `Hallo ${lecturer.name},\n\nSie haben eine neue Bewertung von ${actor.name}${company ? ` (${company.name})` : ''} erhalten:\nSterne: ${input.stars}/5\nKommentar: ${created.comment}`,
        nowIso,
      })

      insertAuditLogInTx(tx, {
        actor,
        action: 'rating.created',
        entityType: 'rating',
        entityId: id,
        summary: `Rated ${lecturer.name} ${input.stars}/5 stars`,
        details: { lecturerId: input.lecturerId, stars: input.stars, companyId: resolvedCompanyId },
        nowIso,
      })

      return {
        id: created.id,
        lecturerId: created.lecturerId,
        lecturerName: lecturer.name,
        companyId: created.companyId,
        companyName: company?.name ?? null,
        courseId: created.courseId,
        courseCode,
        authorUserId: created.authorUserId,
        authorName: created.authorName,
        stars: created.stars,
        comment: created.comment,
        createdAt: created.createdAt,
      }
    },
    { behavior: 'immediate' },
  )
}

export function deleteRating(
  actor: SessionActor,
  ratingId: string,
  db: AppDatabase = getDb().db,
): { deleted: true; id: string } {
  if (actor.role === 'lecturer') {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot delete ratings')
  }

  return db.transaction(
    (tx) => {
      const existing = tx.select().from(ratings).where(eq(ratings.id, ratingId)).get()
      if (!existing) {
        throw new DaoError(404, 'RATING_NOT_FOUND', 'Rating not found')
      }
      if (actor.role === 'company' && existing.companyId !== actor.companyId) {
        throw new DaoError(403, 'FORBIDDEN', 'You can only delete your own company ratings')
      }

      tx.delete(ratings).where(eq(ratings.id, ratingId)).run()
      insertAuditLogInTx(tx, {
        actor,
        action: 'rating.deleted',
        entityType: 'rating',
        entityId: ratingId,
        summary: `Deleted rating ${ratingId}`,
        details: { lecturerId: existing.lecturerId },
      })

      return { deleted: true as const, id: ratingId }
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
): FinanceSummaryDto {
  const yearPrefix = year ? `${year}-` : null
  const allCourses = db
    .select()
    .from(courses)
    .all()
    .filter((c) => !yearPrefix || c.firstStartDate.startsWith(yearPrefix))
  const allInvoices = db
    .select()
    .from(invoices)
    .all()
    .filter((inv) => !yearPrefix || inv.createdAt.startsWith(yearPrefix))
  const allRatings = db.select().from(ratings).all()

  if (actor.role === 'admin') {
    const billable = allCourses.filter((c) => c.status === 'assigned' || c.status === 'completed')
    const nonCancelled = allCourses.filter((c) => c.status !== 'cancelled')
    const totalRevenueCents = billable.reduce((s, c) => s + c.companyPriceCents, 0)
    const totalLecturerFeesCents = billable.reduce((s, c) => s + c.lecturerFeeCents, 0)
    const openInvs = allInvoices.filter((i) => i.status === 'open')
    const paidInvs = allInvoices.filter((i) => i.status === 'paid')

    const lecturers = db.select().from(users).where(eq(users.role, 'lecturer')).all()
    const perLecturer = lecturers.map((lec) => {
      const lecCourses = billable.filter((c) => c.lecturerId === lec.id)
      const taughtDays = lecCourses.reduce((s, c) => s + c.totalDays, 0)
      const totalFeeCents = lecCourses.reduce((s, c) => s + c.lecturerFeeCents, 0)
      const lecInvs = allInvoices.filter((i) => i.lecturerId === lec.id)
      const paidCents = lecInvs
        .filter((i) => i.status === 'paid')
        .reduce((s, i) => s + i.amountCents, 0)
      const openInvoicesCents = lecInvs
        .filter((i) => i.status === 'open')
        .reduce((s, i) => s + i.amountCents, 0)
      const stars = allRatings.filter((r) => r.lecturerId === lec.id).map((r) => r.stars)

      return {
        lecturerId: lec.id,
        lecturerName: lec.name,
        lecturerEmail: lec.email,
        coursesCount: lecCourses.length,
        taughtDays,
        totalFeeCents,
        paidCents,
        openInvoicesCents,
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

    const allCompanies = db.select().from(companies).all()
    const perCompany = allCompanies.map((comp) => {
      const compCourses = billable.filter((c) => c.companyId === comp.id)
      const totalSpendCents = compCourses.reduce((s, c) => s + c.companyPriceCents, 0)
      const totalFees = compCourses.reduce((s, c) => s + c.lecturerFeeCents, 0)
      return {
        companyId: comp.id,
        companyName: comp.name,
        companyCode: comp.code,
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

  if (actor.role === 'lecturer') {
    const ownCourses = allCourses.filter((c) => c.lecturerId === actor.id)
    const billable = ownCourses.filter((c) => c.status === 'assigned' || c.status === 'completed')
    const ownInvs = allInvoices.filter((i) => i.lecturerId === actor.id)
    const openInvs = ownInvs.filter((i) => i.status === 'open')
    const paidInvs = ownInvs.filter((i) => i.status === 'paid')
    const taughtDays = billable.reduce((s, c) => s + c.totalDays, 0)
    const ownStars = allRatings.filter((r) => r.lecturerId === actor.id).map((r) => r.stars)

    const coursesByStatus = {
      draft: 0,
      published: 0,
      assigned: 0,
      completed: 0,
      cancelled: 0,
    }
    for (const c of ownCourses) {
      coursesByStatus[c.status] += 1
    }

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

  // Company role: NEVER return lecturer fees or profit margins!
  const todayBerlin = formatBerlinDate()
  const compCourses = allCourses.filter((c) => actor.companyId && c.companyId === actor.companyId)
  const nonCancelled = compCourses.filter((c) => c.status !== 'cancelled')
  const billable = compCourses.filter((c) => c.status === 'assigned' || c.status === 'completed')
  const upcomingCourses = nonCancelled.filter((c) => c.firstStartDate > todayBerlin).length
  const compRatings = allRatings.filter((r) => actor.companyId && r.companyId === actor.companyId)

  const lecturerNames = new Map(
    db
      .select({ id: users.id, name: users.name })
      .from(users)
      .all()
      .map((u) => [u.id, u.name]),
  )

  const perLecturerMap = new Map<
    string,
    { lecturerId: string; lecturerName: string; coursesCount: number; taughtDays: number }
  >()
  for (const c of billable) {
    if (!c.lecturerId) continue
    const existing = perLecturerMap.get(c.lecturerId) ?? {
      lecturerId: c.lecturerId,
      lecturerName: lecturerNames.get(c.lecturerId) ?? 'Unknown',
      coursesCount: 0,
      taughtDays: 0,
    }
    existing.coursesCount += 1
    existing.taughtDays += c.totalDays
    perLecturerMap.set(c.lecturerId, existing)
  }

  const perLecturer = Array.from(perLecturerMap.values()).map((item) => {
    const stars = compRatings.filter((r) => r.lecturerId === item.lecturerId).map((r) => r.stars)
    return {
      ...item,
      avgRating: avgStars(stars),
      ratingCount: stars.length,
    }
  })

  const monthlySpend = emptyMonths().map((month) => {
    const mCourses = billable.filter((c) => c.firstStartDate.slice(5, 7) === month)
    return {
      month,
      spendCents: mCourses.reduce((s, c) => s + c.companyPriceCents, 0),
      coursesCount: mCourses.length,
    }
  })

  return {
    role: 'company',
    year: year ?? null,
    totalSpendCents: billable.reduce((s, c) => s + c.companyPriceCents, 0),
    totalCourses: nonCancelled.length,
    upcomingCourses,
    avgRating: avgStars(compRatings.map((r) => r.stars)),
    perLecturer,
    monthlySpend,
  }
}
