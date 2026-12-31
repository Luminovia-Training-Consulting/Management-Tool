import { and, count, desc, eq } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { notifications } from '../db/schema'
import type { NotificationRow } from '../db/schema'
import type {
  ListNotificationsQuery,
  NotificationCategory,
} from '../../shared/schemas/notifications'
import { nowUtcIso } from '../../shared/utils/dates'
import { DaoError } from './audit.dao'
import type { SessionActor } from './audit.dao'

export interface NotificationDto {
  id: string
  userId: string
  category: NotificationCategory
  title: string
  body: string
  link: string
  isRead: boolean
  readAt: string | null
  createdAt: string
}

export interface NotificationListResult {
  items: NotificationDto[]
  unreadCount: number
}

function mapNotificationDto(row: NotificationRow): NotificationDto {
  return {
    id: row.id,
    userId: row.userId,
    category: row.category,
    title: row.title,
    body: row.body,
    link: row.link,
    isRead: row.isRead,
    readAt: row.readAt,
    createdAt: row.createdAt,
  }
}

export function listNotifications(
  actor: SessionActor,
  filters: Partial<ListNotificationsQuery> = {},
  db: AppDatabase = getDb().db,
): NotificationListResult {
  const unreadOnly = filters.unreadOnly === 'true' || filters.unreadOnly === '1'
  const limit = Math.max(1, Math.min(100, Math.floor(filters.limit ?? 40)))

  const conditions = [eq(notifications.userId, actor.id)]
  if (unreadOnly) conditions.push(eq(notifications.isRead, false))
  if (filters.category) conditions.push(eq(notifications.category, filters.category))

  const rows = db
    .select()
    .from(notifications)
    .where(and(...conditions))
    .orderBy(desc(notifications.createdAt))
    .limit(limit)
    .all()

  const unreadRow = db
    .select({ value: count() })
    .from(notifications)
    .where(and(eq(notifications.userId, actor.id), eq(notifications.isRead, false)))
    .get()

  return {
    items: rows.map(mapNotificationDto),
    unreadCount: Number(unreadRow?.value ?? 0),
  }
}

export function markNotificationRead(
  actor: SessionActor,
  notificationId: string,
  isRead = true,
  db: AppDatabase = getDb().db,
): NotificationDto {
  return db.transaction(
    (tx) => {
      const existing = tx
        .select()
        .from(notifications)
        .where(and(eq(notifications.id, notificationId), eq(notifications.userId, actor.id)))
        .get()
      if (!existing) {
        throw new DaoError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found')
      }

      const nowIso = nowUtcIso()
      const updated = tx
        .update(notifications)
        .set({
          isRead,
          readAt: isRead ? (existing.readAt ?? nowIso) : null,
        })
        .where(and(eq(notifications.id, notificationId), eq(notifications.userId, actor.id)))
        .returning()
        .get()

      if (!updated) {
        throw new DaoError(500, 'NOTIFICATION_UPDATE_FAILED', 'Failed to update notification')
      }
      return mapNotificationDto(updated)
    },
    { behavior: 'immediate' },
  )
}

export function markAllNotificationsRead(
  actor: SessionActor,
  db: AppDatabase = getDb().db,
): { updated: number } {
  return db.transaction(
    (tx) => {
      const nowIso = nowUtcIso()
      const rows = tx
        .update(notifications)
        .set({ isRead: true, readAt: nowIso })
        .where(and(eq(notifications.userId, actor.id), eq(notifications.isRead, false)))
        .returning({ id: notifications.id })
        .all()
      return { updated: rows.length }
    },
    { behavior: 'immediate' },
  )
}

export function deleteNotification(
  actor: SessionActor,
  notificationId: string,
  db: AppDatabase = getDb().db,
): { deleted: true; id: string } {
  return db.transaction(
    (tx) => {
      const deleted = tx
        .delete(notifications)
        .where(and(eq(notifications.id, notificationId), eq(notifications.userId, actor.id)))
        .returning({ id: notifications.id })
        .get()
      if (!deleted) {
        throw new DaoError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found')
      }
      return { deleted: true as const, id: deleted.id }
    },
    { behavior: 'immediate' },
  )
}

export function clearReadNotifications(
  actor: SessionActor,
  db: AppDatabase = getDb().db,
): { deleted: number } {
  return db.transaction(
    (tx) => {
      const rows = tx
        .delete(notifications)
        .where(and(eq(notifications.userId, actor.id), eq(notifications.isRead, true)))
        .returning({ id: notifications.id })
        .all()
      return { deleted: rows.length }
    },
    { behavior: 'immediate' },
  )
}
