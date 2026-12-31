import { z } from 'zod'
import { luminoviaToneSchema } from './common'

export const createLabelSchema = z.object({
  name: z.string().trim().min(1, 'Label name is required').max(60),
  tone: luminoviaToneSchema.default('blue'),
  companyId: z.string().trim().min(1).nullable().optional(),
})
export type CreateLabelInput = z.infer<typeof createLabelSchema>
