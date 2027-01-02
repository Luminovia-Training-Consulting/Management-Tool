import { z } from 'zod'
import { daysBetweenBerlinDates, formatBerlinDate } from '../utils/dates'
import { currencyCodeSchema, isoDateSchema } from './common'

export const INVOICE_STATUSES = ['open', 'checked', 'paid', 'rejected'] as const
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number]
export const invoiceStatusSchema = z.enum(INVOICE_STATUSES)

export type InvoiceUrgency =
  | 'paid'
  | 'rejected'
  | 'overdue'
  | 'immediate'
  | 'very_important'
  | 'due_soon'
  | 'important'
  | 'normal'

export function computeInvoiceUrgency(
  status: InvoiceStatus,
  dueDate: string | null | undefined,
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

export const createInvoiceSchema = z.object({
  invoiceNumber: z.string().trim().min(1).max(80),
  courseId: z.string().trim().min(1).nullable().optional(),
  fileId: z.string().trim().min(1).nullable().optional(),
  currency: currencyCodeSchema.optional(),
  amountCents: z.number().int().min(1, 'Invoice amount must be greater than zero').max(500_000_000),
  dueDate: isoDateSchema.nullable().optional(),
  notes: z.string().trim().max(1000).default(''),
})
export type CreateInvoiceInput = z.infer<typeof createInvoiceSchema>

export const payInvoiceSchema = z.object({
  notes: z.string().trim().max(1000).optional(),
})

export const updateInvoiceStatusSchema = z.object({
  status: invoiceStatusSchema,
  notes: z.string().trim().max(1000).optional(),
})
export type UpdateInvoiceStatusInput = z.infer<typeof updateInvoiceStatusSchema>

export const updateInvoiceSchema = z
  .object({
    invoiceNumber: z.string().trim().min(1).max(80).optional(),
    currency: currencyCodeSchema.optional(),
    amountCents: z
      .number()
      .int()
      .min(1, 'Invoice amount must be greater than zero')
      .max(500_000_000)
      .optional(),
    courseId: z.string().trim().min(1).nullable().optional(),
    dueDate: isoDateSchema.nullable().optional(),
    status: invoiceStatusSchema.optional(),
    notes: z.string().trim().max(1000).optional(),
  })
  .refine(
    (data) =>
      data.invoiceNumber !== undefined ||
      data.currency !== undefined ||
      data.amountCents !== undefined ||
      data.courseId !== undefined ||
      data.dueDate !== undefined ||
      data.status !== undefined ||
      data.notes !== undefined,
    'At least one invoice field must be provided',
  )
export type UpdateInvoiceInput = z.infer<typeof updateInvoiceSchema>

export const createRatingSchema = z.object({
  lecturerId: z.string().trim().min(1),
  courseId: z.string().trim().min(1).nullable().optional(),
  stars: z.number().int().min(1).max(5),
  comment: z.string().trim().min(1).max(2000),
})
export type CreateRatingInput = z.infer<typeof createRatingSchema>

export const updateRatingSchema = z.object({
  stars: z.number().int().min(1).max(5),
  comment: z.string().trim().min(1).max(2000),
})
export type UpdateRatingInput = z.infer<typeof updateRatingSchema>
