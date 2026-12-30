import { createTicketSchema } from '../../../shared/schemas/support'
import { createTicket } from '../../dao/support.dao'
import { handleApiError, parseWithSchema, requireActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(createTicketSchema, rawBody)
    const created = createTicket(actor, input)
    setResponseStatus(event, 201)
    return created
  } catch (error) {
    handleApiError(error)
  }
})
