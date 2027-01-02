import { randomUUID } from 'node:crypto'
import { and, eq, ne } from 'drizzle-orm'
import { z } from 'zod'
import {
  companies,
  courses,
  files,
  invoices,
  ratings,
  supportMessages,
  supportTickets,
  users,
  wikiArticles,
} from '../db/schema'
import {
  formatZodIssue as sharedFormatZodIssue,
  isLecturerRole,
  isManagementRole,
} from '../../shared/schemas/common'
import {
  importInvoiceItemSchema,
  importLogItemSchema,
  importRatingItemSchema,
  importTicketItemSchema,
} from '../../shared/schemas/import-export'
import { DaoError, importAuditLogRecords, isLecturerUserSql } from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'
import { isLecturerAssignedOrSplitOnCourseInTx } from './finance.dao'
import { generateTicketCodeInTx } from './support.dao'

export function parseImportItem<T>(
  schema: z.ZodType<T>,
  raw: unknown,
  code: string,
  label: string,
): T {
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    throw new DaoError(
      400,
      code,
      `${label}: ${sharedFormatZodIssue(parsed.error, 'Invalid payload').message}`,
    )
  }
  return parsed.data
}

export function hasRecordId(
  tx: DbOrTx,
  table:
    | typeof wikiArticles
    | typeof companies
    | typeof users
    | typeof courses
    | typeof files
    | typeof invoices
    | typeof ratings
    | typeof supportTickets
    | typeof supportMessages,
  id: string,
): boolean {
  return Boolean(tx.select({ id: table.id }).from(table).where(eq(table.id, id)).get())
}

function existingIdOrNull(
  tx: DbOrTx,
  table: typeof companies | typeof courses | typeof files | typeof users,
  id: string | null | undefined,
): string | null {
  return id && hasRecordId(tx, table, id) ? id : null
}

function resolveCourseIdByIdOrCodeInTx(
  tx: DbOrTx,
  courseId?: string | null,
  courseCode?: string | null,
): string | null {
  const byId = existingIdOrNull(tx, courses, courseId)
  if (byId) return byId
  const code = courseCode?.trim()
  if (!code) return null
  return (
    tx.select({ id: courses.id }).from(courses).where(eq(courses.courseCode, code)).get()?.id ??
    null
  )
}

export function resolveLecturerIdInTx(
  tx: DbOrTx,
  lecturerId?: string | null,
  lecturerEmail?: string | null,
  activeOnly = false,
): string | null {
  const filter = isLecturerUserSql()
  if (lecturerId) {
    const found = tx
      .select({ id: users.id, isActive: users.isActive })
      .from(users)
      .where(and(eq(users.id, lecturerId), filter))
      .get()
    if (found && (!activeOnly || found.isActive)) return found.id
  }
  if (lecturerEmail?.trim()) {
    const byEmail = tx
      .select({ id: users.id, isActive: users.isActive })
      .from(users)
      .where(and(eq(users.email, lecturerEmail.trim().toLowerCase()), filter))
      .get()
    if (byEmail && (!activeOnly || byEmail.isActive)) return byEmail.id
  }
  return null
}

export function importInvoiceItemsInTx(
  tx: DbOrTx,
  actor: SessionActor,
  rawItems: unknown[],
  nowIso: string,
): number {
  const isMgmt = isManagementRole(actor.role)
  let count = 0
  for (let i = 0; i < rawItems.length; i += 1) {
    const item = parseImportItem(
      importInvoiceItemSchema,
      rawItems[i],
      'INVALID_INVOICE_ITEM',
      `Invoice item #${i + 1}`,
    )
    if (item.id && hasRecordId(tx, invoices, item.id)) continue

    const lecturerId = isLecturerRole(actor.role)
      ? actor.id
      : (resolveLecturerIdInTx(tx, item.lecturerId, item.lecturerEmail, false) ??
        (!item.lecturerId && !item.lecturerEmail?.trim() && actor.isLecturer ? actor.id : null))
    if (!lecturerId) {
      throw new DaoError(
        400,
        'LECTURER_NOT_FOUND',
        `Invoice item #${i + 1} (${item.invoiceNumber}): matching lecturer not found`,
      )
    }

    const lecRow = tx.select({ role: users.role }).from(users).where(eq(users.id, lecturerId)).get()
    if (
      actor.role === 'manager' &&
      lecturerId !== actor.id &&
      lecRow &&
      isManagementRole(lecRow.role)
    ) {
      throw new DaoError(
        403,
        'FORBIDDEN',
        `Invoice item #${i + 1}: managers cannot import invoices for admin or peer manager accounts`,
      )
    }

    const status = isMgmt ? item.status : 'open'
    if (
      actor.role !== 'admin' &&
      lecturerId === actor.id &&
      (status === 'checked' || status === 'paid')
    ) {
      throw new DaoError(
        403,
        'SELF_APPROVAL_FORBIDDEN',
        `Invoice item #${i + 1}: managers cannot self-approve own invoices as ${status}`,
      )
    }

    const resolvedCourseId = resolveCourseIdByIdOrCodeInTx(tx, item.courseId, item.courseCode)
    const resolvedFileId = existingIdOrNull(tx, files, item.fileId)
    if (resolvedFileId) {
      const fRow = tx
        .select({ ownerUserId: files.ownerUserId, category: files.category })
        .from(files)
        .where(eq(files.id, resolvedFileId))
        .get()
      if (fRow && fRow.category !== 'invoice') {
        throw new DaoError(
          400,
          'INVALID_FILE_CATEGORY',
          `Invoice item #${i + 1}: file must have category "invoice"`,
        )
      }
      if (fRow && fRow.ownerUserId !== lecturerId) {
        throw new DaoError(
          403,
          'FORBIDDEN',
          `Invoice item #${i + 1}: attached invoice file does not belong to the specified lecturer`,
        )
      }
    }
    if (resolvedCourseId) {
      const cRow = tx
        .select({
          id: courses.id,
          status: courses.status,
          lecturerId: courses.lecturerId,
          payoutSplitsJson: courses.payoutSplitsJson,
        })
        .from(courses)
        .where(eq(courses.id, resolvedCourseId))
        .get()
      if (cRow) {
        if (cRow.status !== 'assigned' && cRow.status !== 'completed') {
          throw new DaoError(
            409,
            'INVALID_COURSE_STATUS',
            `Invoice item #${i + 1}: invoices can only link to assigned or completed courses`,
          )
        }
        if (!isMgmt && !isLecturerAssignedOrSplitOnCourseInTx(tx, cRow, actor.id)) {
          throw new DaoError(
            403,
            'FORBIDDEN',
            `Invoice item #${i + 1}: cannot attach invoice to another lecturer's course`,
          )
        }
        if (isMgmt && !isLecturerAssignedOrSplitOnCourseInTx(tx, cRow, lecturerId)) {
          throw new DaoError(
            409,
            'LECTURER_COURSE_MISMATCH',
            `Invoice item #${i + 1}: specified lecturer is not assigned or split on this course`,
          )
        }
      }
      const dupInv = tx
        .select({ id: invoices.id })
        .from(invoices)
        .where(
          and(
            eq(invoices.courseId, resolvedCourseId),
            eq(invoices.lecturerId, lecturerId),
            ne(invoices.status, 'rejected'),
          ),
        )
        .get()
      if (dupInv) continue
    }
    if (status !== 'rejected') {
      const normalizedNumber = item.invoiceNumber.trim().toLowerCase()
      const dupNumber = tx
        .select({ id: invoices.id, invoiceNumber: invoices.invoiceNumber })
        .from(invoices)
        .where(and(eq(invoices.lecturerId, lecturerId), ne(invoices.status, 'rejected')))
        .all()
        .some((r) => r.invoiceNumber.trim().toLowerCase() === normalizedNumber)
      if (dupNumber) continue
    }

    const isCheckedOrPaid = isMgmt && (status === 'checked' || status === 'paid')
    const isPaid = isMgmt && status === 'paid'
    const resolveAuditActorId = (candidate?: string | null): string | null =>
      actor.role === 'admin'
        ? existingIdOrNull(tx, users, candidate)
        : candidate === actor.id
          ? actor.id
          : null
    tx.insert(invoices)
      .values({
        id: item.id ?? randomUUID(),
        invoiceNumber: item.invoiceNumber.trim(),
        lecturerId,
        courseId: resolvedCourseId,
        fileId: resolvedFileId,
        currency: item.currency ?? 'EUR',
        amountCents: item.amountCents,
        status,
        dueDate: item.dueDate ?? null,
        notes: item.notes.trim(),
        checkedAt: isCheckedOrPaid ? (item.checkedAt ?? nowIso) : null,
        checkedByUserId: isCheckedOrPaid ? resolveAuditActorId(item.checkedByUserId) : null,
        paidAt: isPaid ? (item.paidAt ?? nowIso) : null,
        paidByUserId: isPaid ? resolveAuditActorId(item.paidByUserId) : null,
        createdAt: item.createdAt ?? nowIso,
        updatedAt: item.updatedAt ?? nowIso,
      })
      .run()
    count += 1
  }
  return count
}

export function importRatingItemsInTx(
  tx: DbOrTx,
  actor: SessionActor,
  rawItems: unknown[],
  nowIso: string,
): number {
  let count = 0
  for (let i = 0; i < rawItems.length; i += 1) {
    const item = parseImportItem(
      importRatingItemSchema,
      rawItems[i],
      'INVALID_RATING_ITEM',
      `Rating item #${i + 1}`,
    )
    if (item.id && hasRecordId(tx, ratings, item.id)) continue

    const lecturerId = resolveLecturerIdInTx(tx, item.lecturerId, item.lecturerEmail, false)
    if (!lecturerId) {
      throw new DaoError(
        400,
        'LECTURER_NOT_FOUND',
        `Rating item #${i + 1}: matching lecturer not found`,
      )
    }
    const effectiveAuthorId =
      actor.role === 'company'
        ? actor.id
        : (existingIdOrNull(tx, users, item.authorUserId) ?? actor.id)
    if (lecturerId === effectiveAuthorId || (actor.role !== 'admin' && lecturerId === actor.id)) {
      throw new DaoError(403, 'FORBIDDEN', `Rating item #${i + 1}: self-rating is not allowed`)
    }
    const resolvedCourseId = resolveCourseIdByIdOrCodeInTx(tx, item.courseId, item.courseCode)
    let resolvedCompanyId =
      actor.role === 'company' ? actor.companyId : existingIdOrNull(tx, companies, item.companyId)
    if (resolvedCourseId) {
      const cRow = tx
        .select({
          id: courses.id,
          companyId: courses.companyId,
          status: courses.status,
          archivedAt: courses.archivedAt,
          lecturerId: courses.lecturerId,
          payoutSplitsJson: courses.payoutSplitsJson,
        })
        .from(courses)
        .where(eq(courses.id, resolvedCourseId))
        .get()
      if (cRow) {
        if (actor.role === 'company' && cRow.companyId !== actor.companyId) {
          throw new DaoError(
            403,
            'FORBIDDEN',
            `Rating item #${i + 1}: cannot rate another company's course`,
          )
        }
        if (actor.role === 'company' && cRow.archivedAt) {
          throw new DaoError(
            409,
            'COURSE_ARCHIVED',
            `Rating item #${i + 1}: cannot rate an archived course`,
          )
        }
        if (cRow.status !== 'assigned' && cRow.status !== 'completed') {
          throw new DaoError(
            409,
            'INVALID_COURSE_STATUS',
            `Rating item #${i + 1}: course must be assigned or completed`,
          )
        }
        if (!isLecturerAssignedOrSplitOnCourseInTx(tx, cRow, lecturerId)) {
          throw new DaoError(
            409,
            'LECTURER_COURSE_MISMATCH',
            `Rating item #${i + 1}: specified lecturer is not assigned or split on this course`,
          )
        }
        resolvedCompanyId = cRow.companyId
      }
      const duplicate = tx
        .select({ id: ratings.id })
        .from(ratings)
        .where(
          and(
            eq(ratings.courseId, resolvedCourseId),
            eq(ratings.lecturerId, lecturerId),
            resolvedCompanyId
              ? eq(ratings.companyId, resolvedCompanyId)
              : eq(ratings.authorUserId, effectiveAuthorId),
          ),
        )
        .get()
      if (duplicate) continue
    }
    tx.insert(ratings)
      .values({
        id: item.id ?? randomUUID(),
        lecturerId,
        companyId: resolvedCompanyId,
        courseId: resolvedCourseId,
        authorUserId: effectiveAuthorId,
        authorName: actor.role === 'company' ? actor.name : item.authorName?.trim() || actor.name,
        stars: item.stars,
        comment: item.comment.trim(),
        createdAt: item.createdAt ?? nowIso,
      })
      .run()
    count += 1
  }
  return count
}

export function importTicketItemsInTx(
  tx: DbOrTx,
  actor: SessionActor,
  rawItems: unknown[],
  nowIso: string,
): number {
  const isMgmt = isManagementRole(actor.role)
  let count = 0
  for (let i = 0; i < rawItems.length; i += 1) {
    const item = parseImportItem(
      importTicketItemSchema,
      rawItems[i],
      'INVALID_TICKET_ITEM',
      `Ticket item #${i + 1}`,
    )
    if (item.id && hasRecordId(tx, supportTickets, item.id)) continue

    const rawCode = item.ticketCode?.trim()
    const codeExists = rawCode
      ? Boolean(
          tx
            .select({ id: supportTickets.id })
            .from(supportTickets)
            .where(eq(supportTickets.ticketCode, rawCode))
            .get(),
        )
      : false
    const ticketId = item.id ?? randomUUID()
    let assignedToUserId: string | null = null
    if (isMgmt && typeof item.assignedToUserId === 'string') {
      const assignee = tx
        .select({ id: users.id, role: users.role, isActive: users.isActive })
        .from(users)
        .where(eq(users.id, item.assignedToUserId))
        .get()
      if (assignee && assignee.isActive && isManagementRole(assignee.role)) {
        assignedToUserId = assignee.id
      }
    }
    tx.insert(supportTickets)
      .values({
        id: ticketId,
        ticketCode: rawCode && !codeExists ? rawCode : generateTicketCodeInTx(tx),
        authorUserId: isMgmt
          ? (existingIdOrNull(tx, users, item.authorUserId) ?? actor.id)
          : actor.id,
        assignedToUserId,
        subject: item.subject.trim(),
        category: item.category,
        priority: item.priority,
        status: isMgmt
          ? item.status
          : item.status === 'resolved' || item.status === 'closed'
            ? item.status
            : 'open',
        createdAt: item.createdAt ?? nowIso,
        updatedAt: item.updatedAt ?? nowIso,
      })
      .run()

    for (const msg of item.messages ?? []) {
      if (msg.id && hasRecordId(tx, supportMessages, msg.id)) continue
      tx.insert(supportMessages)
        .values({
          id: msg.id ?? randomUUID(),
          ticketId,
          authorUserId: isMgmt ? existingIdOrNull(tx, users, msg.authorUserId) : actor.id,
          authorName: isMgmt ? msg.authorName?.trim() || actor.name : actor.name,
          authorRole: isMgmt ? msg.authorRole?.trim() || actor.role : actor.role,
          body: msg.body.trim(),
          createdAt: msg.createdAt ?? nowIso,
        })
        .run()
    }
    count += 1
  }
  return count
}

export function importLogItemsInTx(tx: DbOrTx, rawItems: unknown[], nowIso: string): number {
  const records = rawItems.map((raw, i) => {
    const item = parseImportItem(importLogItemSchema, raw, 'INVALID_LOG_ITEM', `Log item #${i + 1}`)
    return {
      id: item.id ?? randomUUID(),
      actorUserId: item.actorUserId ?? null,
      actorEmail: item.actorEmail,
      actorRole: item.actorRole,
      action: item.action,
      entityType: item.entityType,
      entityId: item.entityId,
      summary: item.summary,
      detailsJson:
        typeof item.detailsJson === 'string'
          ? item.detailsJson
          : JSON.stringify(item.details ?? {}),
      createdAt: item.createdAt ?? nowIso,
    }
  })
  return importAuditLogRecords(records, tx)
}
