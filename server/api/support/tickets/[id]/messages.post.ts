import { replyTicketSchema } from '../../../../../shared/schemas/support'
import { replyToTicket } from '../../../../dao/support.dao'
import {
  handleApiError,
  parseWithSchema,
  requireActor,
  requireRouteParam,
} from '../../../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(replyTicketSchema, rawBody)
    const updated = replyToTicket(actor, id, input)
    setResponseStatus(event, 201)
    return updated
  } catch (error) {
    handleApiError(error)
  }
})
