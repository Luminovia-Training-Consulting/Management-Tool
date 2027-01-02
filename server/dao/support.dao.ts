import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, inArray, like } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { supportMessages, supportTickets, users } from '../db/schema'
import type { SupportMessageRow, SupportTicketRow } from '../db/schema'
import type {
  CreateTicketInput,
  ReplyTicketInput,
  TicketCategory,
  TicketPriority,
  TicketStatus,
  UpdateTicketStatusInput,
} from '../../shared/schemas/support'
import { isManagementRole } from '../../shared/schemas/common'
import { formatBerlinDate, nowUtcIso } from '../../shared/utils/dates'
import {
  DaoError,
  enqueueEmailInTx,
  enqueueEmailsInTx,
  getActiveManagementEmailsInTx,
  getUserAvatarMap,
  insertAuditLogInTx,
  nextSequentialCode,
  requireAdmin,
} from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'

export type { WikiArticleDto } from './wiki.dao'
export {
  deleteWikiArticle,
  getWikiArticleBySlug,
  listWikiArticles,
  upsertWikiArticle,
} from './wiki.dao'

export interface SupportMessageDto {
  id: string
  ticketId: string
  authorUserId: string | null
  authorName: string
  authorRole: string
  authorAvatarFileId: string | null
  body: string
  createdAt: string
}

export interface SupportTicketDto {
  id: string
  ticketCode: string
  authorUserId: string
  authorName: string
  authorEmail: string
  authorRole: string
  authorAvatarFileId: string | null
  assignedToUserId: string | null
  assignedToName: string | null
  assignedToAvatarFileId: string | null
  subject: string
  category: TicketCategory
  priority: TicketPriority
  status: TicketStatus
  messageCount: number
  createdAt: string
  updatedAt: string
  messages?: SupportMessageDto[]
}

export function generateTicketCodeInTx(
  tx: DbOrTx,
  year = Number(formatBerlinDate().slice(0, 4)),
): string {
  const prefix = `SUP-${year}-`
  const codes = tx
    .select({ ticketCode: supportTickets.ticketCode })
    .from(supportTickets)
    .where(like(supportTickets.ticketCode, `${prefix}%`))
    .all()
    .map((r) => r.ticketCode)
  return nextSequentialCode(codes, prefix)
}

function mapMessageDto(
  row: SupportMessageRow,
  avatarMap?: Map<string, string | null>,
): SupportMessageDto {
  return {
    id: row.id,
    ticketId: row.ticketId,
    authorUserId: row.authorUserId,
    authorName: row.authorName,
    authorRole: row.authorRole,
    authorAvatarFileId: row.authorUserId ? (avatarMap?.get(row.authorUserId) ?? null) : null,
    body: row.body,
    createdAt: row.createdAt,
  }
}

function mapTicketDto(
  row: SupportTicketRow,
  author: { name: string; email: string; role: string; avatarFileId?: string | null } | undefined,
  messageCount: number,
  messages?: SupportMessageRow[],
  avatarMap?: Map<string, string | null>,
  assignedTo?: { name: string; avatarFileId?: string | null } | null,
): SupportTicketDto {
  const assignedToUserId = row.assignedToUserId ?? null
  const dto: SupportTicketDto = {
    id: row.id,
    ticketCode: row.ticketCode,
    authorUserId: row.authorUserId,
    authorName: author?.name ?? 'Unknown',
    authorEmail: author?.email ?? '',
    authorRole: author?.role ?? 'unknown',
    authorAvatarFileId: author?.avatarFileId ?? avatarMap?.get(row.authorUserId) ?? null,
    assignedToUserId,
    assignedToName: assignedTo?.name ?? null,
    assignedToAvatarFileId:
      assignedTo?.avatarFileId ??
      (assignedToUserId ? (avatarMap?.get(assignedToUserId) ?? null) : null),
    subject: row.subject,
    category: row.category,
    priority: row.priority,
    status: row.status,
    messageCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
  if (messages) dto.messages = messages.map((m) => mapMessageDto(m, avatarMap))
  return dto
}

function loadTicketDtoInTx(
  tx: DbOrTx,
  ticketId: string,
  fallback?: SupportTicketRow,
): SupportTicketDto {
  const row = tx.query.supportTickets
    .findFirst({
      where: eq(supportTickets.id, ticketId),
      with: {
        author: { columns: { name: true, email: true, role: true, avatarFileId: true } },
        assignedTo: { columns: { name: true, avatarFileId: true } },
        messages: { orderBy: [asc(supportMessages.createdAt)] },
      },
    })
    .sync()
  if (!row && !fallback) throw new DaoError(404, 'TICKET_NOT_FOUND', 'Support ticket not found')
  const base = row ?? fallback!
  const msgs = row?.messages ?? []
  return mapTicketDto(
    base,
    row?.author ?? undefined,
    msgs.length,
    msgs,
    getUserAvatarMap(tx, [base.authorUserId, ...msgs.map((m) => m.authorUserId)]),
    row?.assignedTo ?? null,
  )
}

export function listTickets(
  actor: SessionActor,
  db: AppDatabase = getDb().db,
  includeMessages = false,
): SupportTicketDto[] {
  const rows = db.query.supportTickets
    .findMany({
      where: isManagementRole(actor.role) ? undefined : eq(supportTickets.authorUserId, actor.id),
      orderBy: [desc(supportTickets.updatedAt)],
      with: {
        author: { columns: { name: true, email: true, role: true, avatarFileId: true } },
        assignedTo: { columns: { name: true, avatarFileId: true } },
        messages: includeMessages
          ? { orderBy: [asc(supportMessages.createdAt)] }
          : { columns: { id: true } },
      },
    })
    .sync()

  const avatarMap = includeMessages
    ? getUserAvatarMap(
        db,
        rows.flatMap((r) => [
          r.authorUserId,
          r.assignedToUserId,
          ...(r.messages as SupportMessageRow[]).map((m) => m.authorUserId),
        ]),
      )
    : undefined

  return rows.map((row) =>
    mapTicketDto(
      row,
      row.author ?? undefined,
      row.messages.length,
      includeMessages ? (row.messages as SupportMessageRow[]) : undefined,
      avatarMap,
      row.assignedTo ?? null,
    ),
  )
}

export function getTicketById(
  actor: SessionActor,
  ticketId: string,
  db: AppDatabase = getDb().db,
): SupportTicketDto {
  const dto = loadTicketDtoInTx(db, ticketId)
  if (!isManagementRole(actor.role) && dto.authorUserId !== actor.id) {
    throw new DaoError(403, 'FORBIDDEN', 'You can only view your own support tickets')
  }
  return dto
}

export function createTicket(
  actor: SessionActor,
  input: CreateTicketInput,
  db: AppDatabase = getDb().db,
): SupportTicketDto {
  return db.transaction(
    (tx) => {
      const id = randomUUID()
      const ticketCode = generateTicketCodeInTx(tx)
      const nowIso = nowUtcIso()

      const created = tx
        .insert(supportTickets)
        .values({
          id,
          ticketCode,
          authorUserId: actor.id,
          assignedToUserId: null,
          subject: input.subject.trim(),
          category: input.category,
          priority: input.priority,
          status: 'open',
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .returning()
        .get()
      if (!created)
        throw new DaoError(500, 'TICKET_CREATE_FAILED', 'Failed to create support ticket')

      tx.insert(supportMessages)
        .values({
          id: randomUUID(),
          ticketId: id,
          authorUserId: actor.id,
          authorName: actor.name,
          authorRole: actor.role,
          body: input.body.trim(),
          createdAt: nowIso,
        })
        .run()

      enqueueEmailsInTx(
        tx,
        getActiveManagementEmailsInTx(tx),
        `[Luminovia Support] Neues Ticket ${ticketCode}: ${created.subject}`,
        `Von: ${actor.name} (${actor.email}, ${actor.role})\nKategorie: ${created.category}\nPriorität: ${created.priority}\n\n${input.body.trim()}`,
        undefined,
        nowIso,
        { category: 'support', link: '/support?tab=tickets' },
      )

      insertAuditLogInTx(tx, {
        actor,
        action: 'ticket.created',
        entityType: 'support_ticket',
        entityId: id,
        summary: `Created support ticket ${ticketCode}: ${created.subject}`,
        details: { category: created.category, priority: created.priority },
        nowIso,
      })

      return loadTicketDtoInTx(tx, id, created)
    },
    { behavior: 'immediate' },
  )
}

export function replyToTicket(
  actor: SessionActor,
  ticketId: string,
  input: ReplyTicketInput,
  db: AppDatabase = getDb().db,
): SupportTicketDto {
  return db.transaction(
    (tx) => {
      const ticket = tx.select().from(supportTickets).where(eq(supportTickets.id, ticketId)).get()
      if (!ticket) throw new DaoError(404, 'TICKET_NOT_FOUND', 'Support ticket not found')
      const isMgmt = isManagementRole(actor.role)
      if (!isMgmt && ticket.authorUserId !== actor.id) {
        throw new DaoError(403, 'FORBIDDEN', 'You can only reply to your own support tickets')
      }

      const nowIso = nowUtcIso()
      tx.insert(supportMessages)
        .values({
          id: randomUUID(),
          ticketId,
          authorUserId: actor.id,
          authorName: actor.name,
          authorRole: actor.role,
          body: input.body.trim(),
          createdAt: nowIso,
        })
        .run()

      const nextStatus: TicketStatus =
        isMgmt && ticket.status === 'open' ? 'in_progress' : ticket.status
      const updated = tx
        .update(supportTickets)
        .set({ status: nextStatus, updatedAt: nowIso })
        .where(eq(supportTickets.id, ticketId))
        .returning()
        .get()

      const author = tx
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, ticket.authorUserId))
        .get()
      if (isMgmt && author) {
        enqueueEmailInTx(tx, {
          to: author.email,
          subject: `[Luminovia Support] Antwort auf Ticket ${ticket.ticketCode}: ${ticket.subject}`,
          text: `Neue Antwort von ${actor.name}:\n\n${input.body.trim()}`,
          nowIso,
          category: 'support',
          link: '/support?tab=tickets',
        })
      } else {
        enqueueEmailsInTx(
          tx,
          getActiveManagementEmailsInTx(tx),
          `[Luminovia Support] Rückmeldung zu Ticket ${ticket.ticketCode}: ${ticket.subject}`,
          `Von: ${actor.name} (${actor.email})\n\n${input.body.trim()}`,
          undefined,
          nowIso,
          { category: 'support', link: '/support?tab=tickets' },
        )
      }

      insertAuditLogInTx(tx, {
        actor,
        action: 'ticket.replied',
        entityType: 'support_ticket',
        entityId: ticketId,
        summary: `Replied to support ticket ${ticket.ticketCode}`,
        details: { nextStatus },
        nowIso,
      })

      return loadTicketDtoInTx(tx, ticketId, updated ?? ticket)
    },
    { behavior: 'immediate' },
  )
}

export function updateTicketStatus(
  actor: SessionActor,
  ticketId: string,
  input: UpdateTicketStatusInput,
  db: AppDatabase = getDb().db,
): SupportTicketDto {
  return db.transaction(
    (tx) => {
      const ticket = tx.select().from(supportTickets).where(eq(supportTickets.id, ticketId)).get()
      if (!ticket) throw new DaoError(404, 'TICKET_NOT_FOUND', 'Support ticket not found')
      const isMgmt = isManagementRole(actor.role)
      const isMetadataEdit =
        input.subject !== undefined ||
        input.category !== undefined ||
        input.priority !== undefined ||
        input.assignedToUserId !== undefined

      if (!isMgmt) {
        if (ticket.authorUserId !== actor.id) {
          throw new DaoError(403, 'FORBIDDEN', 'You can only update your own support tickets')
        }
        if (isMetadataEdit) {
          throw new DaoError(403, 'FORBIDDEN', 'Only management can edit ticket metadata')
        }
        if (input.status !== 'resolved' && input.status !== 'closed') {
          throw new DaoError(403, 'FORBIDDEN', 'Users may only resolve or close their own tickets')
        }
      }

      let nextAssignedToUserId: string | null = ticket.assignedToUserId
      let assigneeUser: { id: string; name: string; email: string } | undefined
      if (input.assignedToUserId !== undefined) {
        if (input.assignedToUserId === null) {
          nextAssignedToUserId = null
        } else {
          assigneeUser = tx
            .select({ id: users.id, name: users.name, email: users.email })
            .from(users)
            .where(
              and(
                eq(users.id, input.assignedToUserId),
                inArray(users.role, ['admin', 'manager']),
                eq(users.isActive, true),
              ),
            )
            .get()
          if (!assigneeUser) {
            throw new DaoError(
              400,
              'INVALID_ASSIGNEE',
              'Tickets können nur aktiven Administratoren oder Managern zugewiesen werden.',
            )
          }
          nextAssignedToUserId = assigneeUser.id
        }
      }

      const nextStatus: TicketStatus = input.status ?? ticket.status
      const nextSubject = input.subject !== undefined ? input.subject.trim() : ticket.subject
      const nextCategory: TicketCategory = input.category ?? ticket.category
      const nextPriority: TicketPriority = input.priority ?? ticket.priority
      const nowIso = nowUtcIso()

      const updated = tx
        .update(supportTickets)
        .set({
          status: nextStatus,
          subject: nextSubject,
          category: nextCategory,
          priority: nextPriority,
          assignedToUserId: nextAssignedToUserId,
          updatedAt: nowIso,
        })
        .where(eq(supportTickets.id, ticketId))
        .returning()
        .get()

      if (input.status !== undefined && nextStatus !== ticket.status) {
        const author = tx
          .select({ email: users.email })
          .from(users)
          .where(eq(users.id, ticket.authorUserId))
          .get()
        if (isMgmt && author) {
          if (author.email.trim().toLowerCase() !== actor.email.trim().toLowerCase()) {
            enqueueEmailInTx(tx, {
              to: author.email,
              subject: `[Luminovia Support] Ticket ${ticket.ticketCode} Status: ${nextStatus}`,
              text: `Der Status Ihres Tickets "${nextSubject}" (${ticket.ticketCode}) wurde auf "${nextStatus}" geändert.`,
              nowIso,
              category: 'support',
              link: '/support?tab=tickets',
            })
          }
        } else {
          enqueueEmailsInTx(
            tx,
            getActiveManagementEmailsInTx(tx).filter(
              (e) => e.trim().toLowerCase() !== actor.email.trim().toLowerCase(),
            ),
            `[Luminovia Support] Ticket ${ticket.ticketCode} Status: ${nextStatus}`,
            `${actor.name} hat den Status von Ticket ${ticket.ticketCode} auf "${nextStatus}" geändert.`,
            undefined,
            nowIso,
            { category: 'support', link: '/support?tab=tickets' },
          )
        }
      }

      const assignmentChanged =
        input.assignedToUserId !== undefined && nextAssignedToUserId !== ticket.assignedToUserId
      if (assignmentChanged && assigneeUser) {
        enqueueEmailInTx(tx, {
          to: assigneeUser.email,
          subject: `[Luminovia Support] Ticket zugewiesen ${ticket.ticketCode}: ${nextSubject}`,
          text: `Hallo ${assigneeUser.name},\n\ndas Support-Ticket ${ticket.ticketCode} ("${nextSubject}") wurde Ihnen von ${actor.name} zugewiesen.\nPriorität: ${nextPriority}\nStatus: ${nextStatus}`,
          nowIso,
          category: 'support',
          link: '/support?tab=tickets',
        })
      }

      insertAuditLogInTx(tx, {
        actor,
        action:
          assignmentChanged && input.status === undefined
            ? 'ticket.assigned'
            : isMetadataEdit && input.status === undefined
              ? 'ticket.updated'
              : 'ticket.status_updated',
        entityType: 'support_ticket',
        entityId: ticketId,
        summary: assignmentChanged
          ? nextAssignedToUserId
            ? `Assigned ticket ${ticket.ticketCode} to ${assigneeUser?.name ?? nextAssignedToUserId}`
            : `Unassigned ticket ${ticket.ticketCode}`
          : isMetadataEdit && input.status === undefined
            ? `Updated ticket ${ticket.ticketCode}`
            : `Updated ticket ${ticket.ticketCode} status to ${nextStatus}`,
        details: {
          previousStatus: ticket.status,
          nextStatus,
          ...(input.subject !== undefined ? { subject: nextSubject } : {}),
          ...(input.category !== undefined ? { category: nextCategory } : {}),
          ...(input.priority !== undefined ? { priority: nextPriority } : {}),
          ...(input.assignedToUserId !== undefined
            ? {
                previousAssignedToUserId: ticket.assignedToUserId,
                assignedToUserId: nextAssignedToUserId,
              }
            : {}),
        },
        nowIso,
      })

      return loadTicketDtoInTx(tx, ticketId, updated ?? ticket)
    },
    { behavior: 'immediate' },
  )
}

export function deleteTicketMessage(
  actor: SessionActor,
  ticketId: string,
  messageId: string,
  db: AppDatabase = getDb().db,
): SupportTicketDto {
  requireAdmin(actor)

  return db.transaction(
    (tx) => {
      const ticket = tx.select().from(supportTickets).where(eq(supportTickets.id, ticketId)).get()
      if (!ticket) throw new DaoError(404, 'TICKET_NOT_FOUND', 'Support ticket not found')

      const deleted = tx
        .delete(supportMessages)
        .where(and(eq(supportMessages.id, messageId), eq(supportMessages.ticketId, ticketId)))
        .returning()
        .get()
      if (!deleted) throw new DaoError(404, 'MESSAGE_NOT_FOUND', 'Support ticket message not found')

      const nowIso = nowUtcIso()
      const updated = tx
        .update(supportTickets)
        .set({ updatedAt: nowIso })
        .where(eq(supportTickets.id, ticketId))
        .returning()
        .get()

      insertAuditLogInTx(tx, {
        actor,
        action: 'ticket.message_deleted',
        entityType: 'support_ticket',
        entityId: ticketId,
        summary: `Deleted message from support ticket ${ticket.ticketCode}`,
        details: { ticketCode: ticket.ticketCode, messageId },
        nowIso,
      })

      return loadTicketDtoInTx(tx, ticketId, updated ?? ticket)
    },
    { behavior: 'immediate' },
  )
}

export function deleteTicket(
  actor: SessionActor,
  ticketId: string,
  db: AppDatabase = getDb().db,
): { deleted: true; id: string } {
  requireAdmin(actor)

  return db.transaction(
    (tx) => {
      const existing = tx.select().from(supportTickets).where(eq(supportTickets.id, ticketId)).get()
      if (!existing) throw new DaoError(404, 'TICKET_NOT_FOUND', 'Support ticket not found')

      const deletedMessages = tx
        .delete(supportMessages)
        .where(eq(supportMessages.ticketId, ticketId))
        .returning({ id: supportMessages.id })
        .all()
      tx.delete(supportTickets).where(eq(supportTickets.id, ticketId)).run()

      const nowIso = nowUtcIso()
      insertAuditLogInTx(tx, {
        actor,
        action: 'ticket.deleted',
        entityType: 'support_ticket',
        entityId: ticketId,
        summary: `Deleted support ticket ${existing.ticketCode}: ${existing.subject}`,
        details: { ticketCode: existing.ticketCode, deletedMessages: deletedMessages.length },
        nowIso,
      })
      const author = tx
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, existing.authorUserId))
        .get()
      if (author) {
        enqueueEmailInTx(tx, {
          to: author.email,
          subject: `[Luminovia] Support-Ticket gelöscht: ${existing.ticketCode}`,
          text: `Ihr Support-Ticket "${existing.subject}" (${existing.ticketCode}) wurde durch das Management geschlossen und entfernt.`,
          nowIso,
          category: 'support',
          link: '/support?tab=tickets',
        })
      }

      return { deleted: true as const, id: ticketId }
    },
    { behavior: 'immediate' },
  )
}
