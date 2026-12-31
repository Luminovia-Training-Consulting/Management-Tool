import { z } from 'zod'
import { updateInvoiceStatus } from '../../../dao/finance.dao'
import {
  handleApiError,
  parseWithSchema,
  requireManagementActor,
  requireRouteParam,
} from '../../../utils/api'

const payInvoiceSchema = z
  .object({
    notes: z.string().trim().max(1000).optional(),
  })
  .optional()

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireManagementActor(event)
    const id = requireRouteParam(event, 'id')
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(payInvoiceSchema, rawBody)
    return updateInvoiceStatus(actor, id, {
      status: 'paid',
      notes: input?.notes,
    })
  } catch (error) {
    handleApiError(error)
  }
})
