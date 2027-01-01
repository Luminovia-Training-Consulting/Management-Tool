import { payInvoiceSchema } from '../../../../shared/schemas/finance'
import { updateInvoiceStatus } from '../../../dao/finance.dao'
import {
  handleApiError,
  parseWithSchema,
  requireManagementActor,
  requireRouteParam,
} from '../../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireManagementActor(event)
    const id = requireRouteParam(event, 'id')
    const rawBody = await readBody(event).catch(() => ({}))
    const input = parseWithSchema(payInvoiceSchema.optional(), rawBody)
    return updateInvoiceStatus(actor, id, {
      status: 'paid',
      notes: input?.notes,
    })
  } catch (error) {
    handleApiError(error)
  }
})
