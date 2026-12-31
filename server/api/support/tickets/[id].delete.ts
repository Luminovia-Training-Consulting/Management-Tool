import { deleteTicket } from '../../../dao/support.dao'
import { handleApiError, requireAdminActor, requireRouteParam } from '../../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireAdminActor(event)
    const id = requireRouteParam(event, 'id')
    return deleteTicket(actor, id)
  } catch (error) {
    handleApiError(error)
  }
})
