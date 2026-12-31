import { z } from 'zod'
import { luminoviaToneSchema } from './common'

export const TICKET_CATEGORIES = ['course', 'billing', 'technical', 'account'] as const
export type TicketCategory = (typeof TICKET_CATEGORIES)[number]

export const TICKET_PRIORITIES = ['normal', 'high'] as const
export type TicketPriority = (typeof TICKET_PRIORITIES)[number]

export const TICKET_STATUSES = ['open', 'in_progress', 'resolved', 'closed'] as const
export type TicketStatus = (typeof TICKET_STATUSES)[number]

export const createTicketSchema = z.object({
  subject: z.string().trim().min(3).max(200),
  category: z.enum(TICKET_CATEGORIES).default('course'),
  priority: z.enum(TICKET_PRIORITIES).default('normal'),
  body: z.string().trim().min(3).max(5000),
})
export type CreateTicketInput = z.infer<typeof createTicketSchema>

export const replyTicketSchema = z.object({
  body: z.string().trim().min(1).max(5000),
})
export type ReplyTicketInput = z.infer<typeof replyTicketSchema>

export const updateTicketStatusSchema = z
  .object({
    status: z.enum(TICKET_STATUSES).optional(),
    subject: z.string().trim().min(3).max(200).optional(),
    category: z.enum(TICKET_CATEGORIES).optional(),
    priority: z.enum(TICKET_PRIORITIES).optional(),
    assignedToUserId: z.string().trim().min(1).nullable().optional(),
  })
  .refine(
    (data) =>
      data.status !== undefined ||
      data.subject !== undefined ||
      data.category !== undefined ||
      data.priority !== undefined ||
      data.assignedToUserId !== undefined,
    'At least one ticket field must be provided',
  )
export type UpdateTicketStatusInput = z.infer<typeof updateTicketStatusSchema>

export const WIKI_CATEGORIES = [
  'workflow',
  'lecturers',
  'companies',
  'billing',
  'import_export',
] as const
export type WikiCategory = (typeof WIKI_CATEGORIES)[number]

export const wikiArticleSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(2)
    .max(120)
    .regex(/^[a-z0-9-]+$/, 'Slug must be lowercase letters, numbers, and hyphens'),
  category: z.enum(WIKI_CATEGORIES).default('workflow'),
  tone: luminoviaToneSchema.default('blue'),
  titleDe: z.string().trim().min(2).max(200),
  titleEn: z.string().trim().min(2).max(200),
  summaryDe: z.string().trim().min(1).max(500),
  summaryEn: z.string().trim().min(1).max(500),
  bodyDe: z.string().trim().min(1).max(20000),
  bodyEn: z.string().trim().min(1).max(20000),
  sortOrder: z.number().int().min(0).max(9999).default(0),
})
export type WikiArticleInput = z.infer<typeof wikiArticleSchema>
