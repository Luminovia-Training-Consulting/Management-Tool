import { updateInvoiceSchema } from '../../../shared/schemas/finance'
import { updateInvoiceByAdmin } from '../../dao/finance.dao'
import {
  handleApiError,
  parseWithSchema,
  requireAdminActor,
  requireRouteParam,
} from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireAdminActor(event)
    const id = requireRouteParam(event, 'id')
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(updateInvoiceSchema, rawBody)
    return updateInvoiceByAdmin(actor, id, input)
  } catch (error) {
    handleApiError(error)
  }
})
