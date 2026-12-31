import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, inArray, like, ne } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { supportMessages, supportTickets, users, wikiArticles } from '../db/schema'
import type { SupportMessageRow, SupportTicketRow, WikiArticleRow } from '../db/schema'
import type {
  CreateTicketInput,
  ReplyTicketInput,
  TicketCategory,
  TicketPriority,
  TicketStatus,
  UpdateTicketStatusInput,
  WikiArticleInput,
  WikiCategory,
} from '../../shared/schemas/support'
import { isManagementRole } from '../../shared/schemas/common'
import type { LuminoviaTone } from '../../shared/schemas/common'
import { formatBerlinDate, nowUtcIso } from '../../shared/utils/dates'
import {
  DaoError,
  enqueueEmailInTx,
  enqueueEmailsInTx,
  getActiveManagementEmailsInTx,
  insertAuditLogInTx,
  requireAdmin,
  requireManagement,
} from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'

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

export interface WikiArticleDto {
  id: string
  slug: string
  category: WikiCategory
  tone: LuminoviaTone
  titleDe: string
  titleEn: string
  summaryDe: string
  summaryEn: string
  bodyDe: string
  bodyEn: string
  sortOrder: number
  updatedAt: string
}

function generateTicketCodeInTx(tx: DbOrTx, year = Number(formatBerlinDate().slice(0, 4))): string {
  const prefix = `SUP-${year}-`
  const codes = tx
    .select({ ticketCode: supportTickets.ticketCode })
    .from(supportTickets)
    .where(like(supportTickets.ticketCode, `${prefix}%`))
    .all()
    .map((r) => r.ticketCode)

  let maxNum = 0
  const taken = new Set(codes)
  for (const code of codes) {
    const n = Number.parseInt(code.slice(prefix.length), 10)
    if (Number.isFinite(n) && n > maxNum) maxNum = n
  }
  let next = maxNum + 1
  let candidate = `${prefix}${String(next).padStart(4, '0')}`
  while (taken.has(candidate)) {
    next += 1
    candidate = `${prefix}${String(next).padStart(4, '0')}`
  }
  return candidate
}

function getAvatarMap(db: DbOrTx): Map<string, string | null> {
  return new Map(
    db
      .select({ id: users.id, avatarFileId: users.avatarFileId })
      .from(users)
      .all()
      .map((u) => [u.id, u.avatarFileId ?? null]),
  )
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
  if (messages) {
    dto.messages = messages.map((m) => mapMessageDto(m, avatarMap))
  }
  return dto
}

function loadAssigneeInTx(
  tx: DbOrTx,
  assignedToUserId: string | null | undefined,
): { name: string; avatarFileId: string | null } | null {
  if (!assignedToUserId) return null
  const row = tx
    .select({ name: users.name, avatarFileId: users.avatarFileId })
    .from(users)
    .where(eq(users.id, assignedToUserId))
    .get()
  return row ? { name: row.name, avatarFileId: row.avatarFileId ?? null } : null
}

function mapWikiDto(row: WikiArticleRow): WikiArticleDto {
  return {
    id: row.id,
    slug: row.slug,
    category: row.category,
    tone: row.tone,
    titleDe: row.titleDe,
    titleEn: row.titleEn,
    summaryDe: row.summaryDe,
    summaryEn: row.summaryEn,
    bodyDe: row.bodyDe,
    bodyEn: row.bodyEn,
    sortOrder: row.sortOrder,
    updatedAt: row.updatedAt,
  }
}

export function listTickets(actor: SessionActor, db: AppDatabase = getDb().db): SupportTicketDto[] {
  const rows = db.query.supportTickets
    .findMany({
      where: isManagementRole(actor.role) ? undefined : eq(supportTickets.authorUserId, actor.id),
      orderBy: [desc(supportTickets.updatedAt)],
      with: {
        author: {
          columns: { name: true, email: true, role: true, avatarFileId: true },
        },
        assignedTo: {
          columns: { name: true, avatarFileId: true },
        },
        messages: {
          columns: { id: true },
        },
      },
    })
    .sync()

  return rows.map((row) =>
    mapTicketDto(
      row,
      row.author ?? undefined,
      row.messages.length,
      undefined,
      undefined,
      row.assignedTo ?? null,
    ),
  )
}

export function getTicketById(
  actor: SessionActor,
  ticketId: string,
  db: AppDatabase = getDb().db,
): SupportTicketDto {
  const row = db.query.supportTickets
    .findFirst({
      where: eq(supportTickets.id, ticketId),
      with: {
        author: {
          columns: { name: true, email: true, role: true, avatarFileId: true },
        },
        assignedTo: {
          columns: { name: true, avatarFileId: true },
        },
        messages: {
          orderBy: [asc(supportMessages.createdAt)],
        },
      },
    })
    .sync()

  if (!row) {
    throw new DaoError(404, 'TICKET_NOT_FOUND', 'Support ticket not found')
  }
  if (!isManagementRole(actor.role) && row.authorUserId !== actor.id) {
    throw new DaoError(403, 'FORBIDDEN', 'You can only view your own support tickets')
  }

  return mapTicketDto(
    row,
    row.author ?? undefined,
    row.messages.length,
    row.messages,
    getAvatarMap(db),
    row.assignedTo ?? null,
  )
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

      if (!created) {
        throw new DaoError(500, 'TICKET_CREATE_FAILED', 'Failed to create support ticket')
      }

      const firstMessage = tx
        .insert(supportMessages)
        .values({
          id: randomUUID(),
          ticketId: id,
          authorUserId: actor.id,
          authorName: actor.name,
          authorRole: actor.role,
          body: input.body.trim(),
          createdAt: nowIso,
        })
        .returning()
        .get()

      const managementEmails = getActiveManagementEmailsInTx(tx)
      enqueueEmailsInTx(
        tx,
        managementEmails,
        `[Luminovia Support] Neues Ticket ${ticketCode}: ${created.subject}`,
        `Von: ${actor.name} (${actor.email}, ${actor.role})\nKategorie: ${created.category}\nPriorität: ${created.priority}\n\n${input.body.trim()}`,
        undefined,
        nowIso,
        { category: 'support', link: '/support' },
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

      const actorAvatarFileId =
        tx
          .select({ avatarFileId: users.avatarFileId })
          .from(users)
          .where(eq(users.id, actor.id))
          .get()?.avatarFileId ?? null
      const avatarMap = new Map<string, string | null>([[actor.id, actorAvatarFileId]])

      return mapTicketDto(
        created,
        {
          name: actor.name,
          email: actor.email,
          role: actor.role,
          avatarFileId: actorAvatarFileId,
        },
        firstMessage ? 1 : 0,
        firstMessage ? [firstMessage] : [],
        avatarMap,
        null,
      )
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
      if (!ticket) {
        throw new DaoError(404, 'TICKET_NOT_FOUND', 'Support ticket not found')
      }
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
        .select({
          name: users.name,
          email: users.email,
          role: users.role,
          avatarFileId: users.avatarFileId,
        })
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
          link: '/support',
        })
      } else {
        const managementEmails = getActiveManagementEmailsInTx(tx)
        enqueueEmailsInTx(
          tx,
          managementEmails,
          `[Luminovia Support] Rückmeldung zu Ticket ${ticket.ticketCode}: ${ticket.subject}`,
          `Von: ${actor.name} (${actor.email})\n\n${input.body.trim()}`,
          undefined,
          nowIso,
          { category: 'support', link: '/support' },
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

      const messages = tx
        .select()
        .from(supportMessages)
        .where(eq(supportMessages.ticketId, ticketId))
        .orderBy(asc(supportMessages.createdAt))
        .all()
      const finalRow = updated ?? ticket

      return mapTicketDto(
        finalRow,
        author,
        messages.length,
        messages,
        getAvatarMap(tx),
        loadAssigneeInTx(tx, finalRow.assignedToUserId),
      )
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
      if (!ticket) {
        throw new DaoError(404, 'TICKET_NOT_FOUND', 'Support ticket not found')
      }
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
      let assigneeUser:
        | { id: string; name: string; email: string; avatarFileId: string | null }
        | undefined
      if (input.assignedToUserId !== undefined) {
        if (input.assignedToUserId === null) {
          nextAssignedToUserId = null
        } else {
          const foundAssignee = tx
            .select({
              id: users.id,
              name: users.name,
              email: users.email,
              avatarFileId: users.avatarFileId,
            })
            .from(users)
            .where(
              and(
                eq(users.id, input.assignedToUserId),
                inArray(users.role, ['admin', 'manager']),
                eq(users.isActive, true),
              ),
            )
            .get()
          if (!foundAssignee) {
            throw new DaoError(
              400,
              'INVALID_ASSIGNEE',
              'Tickets können nur aktiven Administratoren oder Managern zugewiesen werden.',
            )
          }
          nextAssignedToUserId = foundAssignee.id
          assigneeUser = {
            ...foundAssignee,
            avatarFileId: foundAssignee.avatarFileId ?? null,
          }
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

      const author = tx
        .select({
          name: users.name,
          email: users.email,
          role: users.role,
          avatarFileId: users.avatarFileId,
        })
        .from(users)
        .where(eq(users.id, ticket.authorUserId))
        .get()

      if (input.status !== undefined) {
        if (isMgmt && author) {
          enqueueEmailInTx(tx, {
            to: author.email,
            subject: `[Luminovia Support] Ticket ${ticket.ticketCode} Status: ${nextStatus}`,
            text: `Der Status Ihres Tickets "${nextSubject}" (${ticket.ticketCode}) wurde auf "${nextStatus}" geändert.`,
            nowIso,
            category: 'support',
            link: '/support',
          })
        } else {
          const managementEmails = getActiveManagementEmailsInTx(tx)
          enqueueEmailsInTx(
            tx,
            managementEmails,
            `[Luminovia Support] Ticket ${ticket.ticketCode} Status: ${nextStatus}`,
            `${actor.name} hat den Status von Ticket ${ticket.ticketCode} auf "${nextStatus}" geändert.`,
            undefined,
            nowIso,
            { category: 'support', link: '/support' },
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
          link: '/support',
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

      const messages = tx
        .select()
        .from(supportMessages)
        .where(eq(supportMessages.ticketId, ticketId))
        .orderBy(asc(supportMessages.createdAt))
        .all()
      const finalRow = updated ?? ticket

      return mapTicketDto(
        finalRow,
        author,
        messages.length,
        messages,
        getAvatarMap(tx),
        assigneeUser ?? loadAssigneeInTx(tx, finalRow.assignedToUserId),
      )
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
      if (!ticket) {
        throw new DaoError(404, 'TICKET_NOT_FOUND', 'Support ticket not found')
      }

      const deleted = tx
        .delete(supportMessages)
        .where(and(eq(supportMessages.id, messageId), eq(supportMessages.ticketId, ticketId)))
        .returning()
        .get()
      if (!deleted) {
        throw new DaoError(404, 'MESSAGE_NOT_FOUND', 'Support ticket message not found')
      }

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

      const author = tx
        .select({
          name: users.name,
          email: users.email,
          role: users.role,
          avatarFileId: users.avatarFileId,
        })
        .from(users)
        .where(eq(users.id, ticket.authorUserId))
        .get()

      const messages = tx
        .select()
        .from(supportMessages)
        .where(eq(supportMessages.ticketId, ticketId))
        .orderBy(asc(supportMessages.createdAt))
        .all()
      const finalRow = updated ?? ticket

      return mapTicketDto(
        finalRow,
        author,
        messages.length,
        messages,
        getAvatarMap(tx),
        loadAssigneeInTx(tx, finalRow.assignedToUserId),
      )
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
      if (!existing) {
        throw new DaoError(404, 'TICKET_NOT_FOUND', 'Support ticket not found')
      }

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
          link: '/support',
        })
      }

      return { deleted: true as const, id: ticketId }
    },
    { behavior: 'immediate' },
  )
}

export function listWikiArticles(
  category?: string,
  db: AppDatabase = getDb().db,
): WikiArticleDto[] {
  const rows = db
    .select()
    .from(wikiArticles)
    .orderBy(asc(wikiArticles.sortOrder), asc(wikiArticles.titleEn))
    .all()
  return rows.filter((row) => !category || row.category === category).map(mapWikiDto)
}

export function getWikiArticleBySlug(slug: string, db: AppDatabase = getDb().db): WikiArticleDto {
  const row = db.select().from(wikiArticles).where(eq(wikiArticles.slug, slug.trim())).get()
  if (!row) {
    throw new DaoError(404, 'WIKI_NOT_FOUND', 'Wiki article not found')
  }
  return mapWikiDto(row)
}

export function upsertWikiArticle(
  actor: SessionActor,
  input: WikiArticleInput,
  targetId?: string,
  db: AppDatabase = getDb().db,
): WikiArticleDto {
  requireManagement(actor)

  return db.transaction(
    (tx) => {
      const slug = input.slug.trim().toLowerCase()
      const nowIso = nowUtcIso()
      const existing = targetId
        ? tx.select().from(wikiArticles).where(eq(wikiArticles.id, targetId)).get()
        : tx.select().from(wikiArticles).where(eq(wikiArticles.slug, slug)).get()

      if (targetId && !existing) {
        throw new DaoError(404, 'WIKI_NOT_FOUND', 'Wiki article not found')
      }

      if (existing) {
        if (targetId) {
          const slugCollision = tx
            .select({ id: wikiArticles.id })
            .from(wikiArticles)
            .where(and(eq(wikiArticles.slug, slug), ne(wikiArticles.id, targetId)))
            .get()
          if (slugCollision) {
            throw new DaoError(
              409,
              'WIKI_SLUG_CONFLICT',
              `A wiki article with slug "${slug}" already exists`,
            )
          }
        }
        const updated = tx
          .update(wikiArticles)
          .set({
            slug,
            category: input.category,
            tone: input.tone,
            titleDe: input.titleDe.trim(),
            titleEn: input.titleEn.trim(),
            summaryDe: input.summaryDe.trim(),
            summaryEn: input.summaryEn.trim(),
            bodyDe: input.bodyDe.trim(),
            bodyEn: input.bodyEn.trim(),
            sortOrder: input.sortOrder,
            updatedAt: nowIso,
          })
          .where(eq(wikiArticles.id, existing.id))
          .returning()
          .get()

        if (!updated) {
          throw new DaoError(500, 'WIKI_UPDATE_FAILED', 'Failed to update wiki article')
        }

        insertAuditLogInTx(tx, {
          actor,
          action: 'wiki.updated',
          entityType: 'wiki_article',
          entityId: updated.id,
          summary: `Updated wiki article "${slug}"`,
          nowIso,
        })

        return mapWikiDto(updated)
      }

      const id = randomUUID()
      const created = tx
        .insert(wikiArticles)
        .values({
          id,
          slug,
          category: input.category,
          tone: input.tone,
          titleDe: input.titleDe.trim(),
          titleEn: input.titleEn.trim(),
          summaryDe: input.summaryDe.trim(),
          summaryEn: input.summaryEn.trim(),
          bodyDe: input.bodyDe.trim(),
          bodyEn: input.bodyEn.trim(),
          sortOrder: input.sortOrder,
          updatedAt: nowIso,
        })
        .returning()
        .get()

      if (!created) {
        throw new DaoError(500, 'WIKI_CREATE_FAILED', 'Failed to create wiki article')
      }

      insertAuditLogInTx(tx, {
        actor,
        action: 'wiki.created',
        entityType: 'wiki_article',
        entityId: id,
        summary: `Created wiki article "${slug}"`,
        nowIso,
      })

      return mapWikiDto(created)
    },
    { behavior: 'immediate' },
  )
}

export function deleteWikiArticle(
  actor: SessionActor,
  idOrSlug: string,
  db: AppDatabase = getDb().db,
): { deleted: true; id: string } {
  requireAdmin(actor)

  return db.transaction(
    (tx) => {
      const existing =
        tx.select().from(wikiArticles).where(eq(wikiArticles.id, idOrSlug)).get() ??
        tx.select().from(wikiArticles).where(eq(wikiArticles.slug, idOrSlug)).get()

      if (!existing) {
        throw new DaoError(404, 'WIKI_NOT_FOUND', 'Wiki article not found')
      }

      tx.delete(wikiArticles).where(eq(wikiArticles.id, existing.id)).run()
      insertAuditLogInTx(tx, {
        actor,
        action: 'wiki.deleted',
        entityType: 'wiki_article',
        entityId: existing.id,
        summary: `Deleted wiki article "${existing.slug}"`,
      })

      return { deleted: true as const, id: existing.id }
    },
    { behavior: 'immediate' },
  )
}
