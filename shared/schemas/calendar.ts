import { z } from 'zod'
import { isoDateSchema, luminoviaToneSchema, timeHhMmSchema } from './common'

export const createCalendarEventSchema = z
  .object({
    title: z.string().trim().min(1, 'Title is required').max(160),
    description: z.string().trim().max(2000).default(''),
    startDate: isoDateSchema,
    endDate: isoDateSchema,
    startTime: timeHhMmSchema.default('09:00'),
    endTime: timeHhMmSchema.default('10:00'),
    tone: luminoviaToneSchema.default('sky'),
  })
  .refine((event) => event.endDate >= event.startDate, {
    message: 'End date must be on or after start date',
    path: ['endDate'],
  })
export type CreateCalendarEventInput = z.infer<typeof createCalendarEventSchema>

export const updateCalendarEventSchema = z
  .object({
    title: z.string().trim().min(1, 'Title is required').max(160).optional(),
    description: z.string().trim().max(2000).optional(),
    startDate: isoDateSchema.optional(),
    endDate: isoDateSchema.optional(),
    startTime: timeHhMmSchema.optional(),
    endTime: timeHhMmSchema.optional(),
    tone: luminoviaToneSchema.optional(),
  })
  .refine((event) => !event.startDate || !event.endDate || event.endDate >= event.startDate, {
    message: 'End date must be on or after start date',
    path: ['endDate'],
  })
  .refine(
    (event) =>
      event.title !== undefined ||
      event.description !== undefined ||
      event.startDate !== undefined ||
      event.endDate !== undefined ||
      event.startTime !== undefined ||
      event.endTime !== undefined ||
      event.tone !== undefined,
    'At least one calendar event field must be provided',
  )
export type UpdateCalendarEventInput = z.infer<typeof updateCalendarEventSchema>
