import { updateTicketStatusSchema } from '../../../../shared/schemas/support'
import { updateTicketStatus } from '../../../dao/support.dao'
import {
  handleApiError,
  parseWithSchema,
  requireActor,
  requireRouteParam,
} from '../../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(updateTicketStatusSchema, rawBody)
    return updateTicketStatus(actor, id, input)
  } catch (error) {
    handleApiError(error)
  }
})
