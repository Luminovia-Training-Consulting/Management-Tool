import { deleteTicketMessage } from '../../../../../dao/support.dao'
import { handleApiError, requireAdminActor, requireRouteParam } from '../../../../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireAdminActor(event)
    const ticketId = requireRouteParam(event, 'id')
    const messageId = requireRouteParam(event, 'messageId')
    return deleteTicketMessage(actor, ticketId, messageId)
  } catch (error) {
    handleApiError(error)
  }
})
