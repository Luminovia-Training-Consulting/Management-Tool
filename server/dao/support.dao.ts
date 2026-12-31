import { randomUUID } from 'node:crypto'
import { asc, desc, eq, like } from 'drizzle-orm'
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
import type { LuminoviaTone } from '../../shared/schemas/common'
import { nowUtcIso } from '../../shared/utils/dates'
import {
  DaoError,
  enqueueEmailInTx,
  enqueueEmailsInTx,
  getActiveAdminEmailsInTx,
  insertAuditLogInTx,
  requireAdmin,
} from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'

export interface SupportMessageDto {
  id: string
  ticketId: string
  authorUserId: string | null
  authorName: string
  authorRole: string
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

function generateTicketCodeInTx(tx: DbOrTx, year = 2027): string {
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

function mapMessageDto(row: SupportMessageRow): SupportMessageDto {
  return {
    id: row.id,
    ticketId: row.ticketId,
    authorUserId: row.authorUserId,
    authorName: row.authorName,
    authorRole: row.authorRole,
    body: row.body,
    createdAt: row.createdAt,
  }
}

function mapTicketDto(
  row: SupportTicketRow,
  author: { name: string; email: string; role: string } | undefined,
  messageCount: number,
  messages?: SupportMessageRow[],
): SupportTicketDto {
  const dto: SupportTicketDto = {
    id: row.id,
    ticketCode: row.ticketCode,
    authorUserId: row.authorUserId,
    authorName: author?.name ?? 'Unknown',
    authorEmail: author?.email ?? '',
    authorRole: author?.role ?? 'unknown',
    subject: row.subject,
    category: row.category,
    priority: row.priority,
    status: row.status,
    messageCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
  if (messages) {
    dto.messages = messages.map(mapMessageDto)
  }
  return dto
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
      where: actor.role === 'admin' ? undefined : eq(supportTickets.authorUserId, actor.id),
      orderBy: [desc(supportTickets.updatedAt)],
      with: {
        author: {
          columns: { name: true, email: true, role: true },
        },
        messages: {
          columns: { id: true },
        },
      },
    })
    .sync()

  return rows.map((row) => mapTicketDto(row, row.author ?? undefined, row.messages.length))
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
          columns: { name: true, email: true, role: true },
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
  if (actor.role !== 'admin' && row.authorUserId !== actor.id) {
    throw new DaoError(403, 'FORBIDDEN', 'You can only view your own support tickets')
  }

  return mapTicketDto(row, row.author ?? undefined, row.messages.length, row.messages)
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

      const adminEmails = getActiveAdminEmailsInTx(tx)
      enqueueEmailsInTx(
        tx,
        adminEmails,
        `[Luminovia Support] Neues Ticket ${ticketCode}: ${created.subject}`,
        `Von: ${actor.name} (${actor.email}, ${actor.role})\nKategorie: ${created.category}\nPriorität: ${created.priority}\n\n${input.body.trim()}`,
        undefined,
        nowIso,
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

      return mapTicketDto(
        created,
        { name: actor.name, email: actor.email, role: actor.role },
        firstMessage ? 1 : 0,
        firstMessage ? [firstMessage] : [],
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
      if (actor.role !== 'admin' && ticket.authorUserId !== actor.id) {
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
        actor.role === 'admin' && ticket.status === 'open' ? 'in_progress' : ticket.status

      const updated = tx
        .update(supportTickets)
        .set({ status: nextStatus, updatedAt: nowIso })
        .where(eq(supportTickets.id, ticketId))
        .returning()
        .get()

      const author = tx
        .select({ name: users.name, email: users.email, role: users.role })
        .from(users)
        .where(eq(users.id, ticket.authorUserId))
        .get()

      if (actor.role === 'admin' && author) {
        enqueueEmailInTx(tx, {
          to: author.email,
          subject: `[Luminovia Support] Antwort auf Ticket ${ticket.ticketCode}: ${ticket.subject}`,
          text: `Neue Antwort von ${actor.name}:\n\n${input.body.trim()}`,
          nowIso,
        })
      } else {
        const adminEmails = getActiveAdminEmailsInTx(tx)
        enqueueEmailsInTx(
          tx,
          adminEmails,
          `[Luminovia Support] Rückmeldung zu Ticket ${ticket.ticketCode}: ${ticket.subject}`,
          `Von: ${actor.name} (${actor.email})\n\n${input.body.trim()}`,
          undefined,
          nowIso,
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

      return mapTicketDto(updated ?? ticket, author, messages.length, messages)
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
      if (actor.role !== 'admin') {
        if (ticket.authorUserId !== actor.id) {
          throw new DaoError(403, 'FORBIDDEN', 'You can only update your own support tickets')
        }
        if (input.status !== 'resolved' && input.status !== 'closed') {
          throw new DaoError(403, 'FORBIDDEN', 'Users may only resolve or close their own tickets')
        }
      }

      const nowIso = nowUtcIso()
      const updated = tx
        .update(supportTickets)
        .set({ status: input.status, updatedAt: nowIso })
        .where(eq(supportTickets.id, ticketId))
        .returning()
        .get()

      const author = tx
        .select({ name: users.name, email: users.email, role: users.role })
        .from(users)
        .where(eq(users.id, ticket.authorUserId))
        .get()

      if (actor.role === 'admin' && author) {
        enqueueEmailInTx(tx, {
          to: author.email,
          subject: `[Luminovia Support] Ticket ${ticket.ticketCode} Status: ${input.status}`,
          text: `Der Status Ihres Tickets "${ticket.subject}" (${ticket.ticketCode}) wurde auf "${input.status}" geändert.`,
          nowIso,
        })
      } else {
        const adminEmails = getActiveAdminEmailsInTx(tx)
        enqueueEmailsInTx(
          tx,
          adminEmails,
          `[Luminovia Support] Ticket ${ticket.ticketCode} Status: ${input.status}`,
          `${actor.name} hat den Status von Ticket ${ticket.ticketCode} auf "${input.status}" geändert.`,
          undefined,
          nowIso,
        )
      }

      insertAuditLogInTx(tx, {
        actor,
        action: 'ticket.status_updated',
        entityType: 'support_ticket',
        entityId: ticketId,
        summary: `Updated ticket ${ticket.ticketCode} status to ${input.status}`,
        details: { previousStatus: ticket.status, nextStatus: input.status },
        nowIso,
      })

      const messages = tx
        .select()
        .from(supportMessages)
        .where(eq(supportMessages.ticketId, ticketId))
        .orderBy(asc(supportMessages.createdAt))
        .all()

      return mapTicketDto(updated ?? ticket, author, messages.length, messages)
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

      insertAuditLogInTx(tx, {
        actor,
        action: 'ticket.deleted',
        entityType: 'support_ticket',
        entityId: ticketId,
        summary: `Deleted support ticket ${existing.ticketCode}: ${existing.subject}`,
        details: { ticketCode: existing.ticketCode, deletedMessages: deletedMessages.length },
        nowIso: nowUtcIso(),
      })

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
  db: AppDatabase = getDb().db,
): WikiArticleDto {
  requireAdmin(actor)

  return db.transaction(
    (tx) => {
      const slug = input.slug.trim().toLowerCase()
      const nowIso = nowUtcIso()
      const existing = tx.select().from(wikiArticles).where(eq(wikiArticles.slug, slug)).get()

      if (existing) {
        const updated = tx
          .update(wikiArticles)
          .set({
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
