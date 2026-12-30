import { z } from 'zod'

export const INVOICE_STATUSES = ['open', 'paid', 'rejected'] as const
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number]
export const invoiceStatusSchema = z.enum(INVOICE_STATUSES)

export const createInvoiceSchema = z.object({
  invoiceNumber: z.string().trim().min(1).max(80),
  courseId: z.string().trim().min(1).nullable().optional(),
  fileId: z.string().trim().min(1).nullable().optional(),
  amountCents: z.number().int().min(1, 'Invoice amount must be greater than zero').max(500_000_000),
  notes: z.string().trim().max(1000).default(''),
})
export type CreateInvoiceInput = z.infer<typeof createInvoiceSchema>

export const updateInvoiceStatusSchema = z.object({
  status: invoiceStatusSchema,
  notes: z.string().trim().max(1000).optional(),
})
export type UpdateInvoiceStatusInput = z.infer<typeof updateInvoiceStatusSchema>

export const createRatingSchema = z.object({
  lecturerId: z.string().trim().min(1),
  courseId: z.string().trim().min(1).nullable().optional(),
  stars: z.number().int().min(1).max(5),
  comment: z.string().trim().min(1).max(2000),
})
export type CreateRatingInput = z.infer<typeof createRatingSchema>
