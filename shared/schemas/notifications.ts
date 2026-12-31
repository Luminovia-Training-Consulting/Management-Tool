import { z } from 'zod'

export const NOTIFICATION_CATEGORIES = [
  'tender',
  'course',
  'finance',
  'rating',
  'support',
  'system',
] as const

export const notificationCategorySchema = z.enum(NOTIFICATION_CATEGORIES)
export type NotificationCategory = z.infer<typeof notificationCategorySchema>

export const listNotificationsQuerySchema = z.object({
  unreadOnly: z.enum(['true', 'false', '1', '0']).optional(),
  category: notificationCategorySchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(40),
})
export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>

export const markNotificationReadSchema = z.object({
  isRead: z.boolean().default(true),
})
export type MarkNotificationReadInput = z.infer<typeof markNotificationReadSchema>
