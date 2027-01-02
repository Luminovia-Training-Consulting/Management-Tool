import { z } from 'zod'
import { createInvoiceSchema } from '../../../shared/schemas/finance'
import { createInvoice } from '../../dao/finance.dao'
import { handleApiError, parseWithSchema, requireActor } from '../../utils/api'
import { getOrRefreshExchangeRates } from '../../utils/fx-rates'

const createInvoiceRequestSchema = createInvoiceSchema.extend({
  lecturerId: z.string().trim().min(1).optional(),
})

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(createInvoiceRequestSchema, rawBody)
    await getOrRefreshExchangeRates()
    const created = createInvoice(actor, input, input.lecturerId)
    setResponseStatus(event, 201)
    return created
  } catch (error) {
    handleApiError(error)
  }
})
