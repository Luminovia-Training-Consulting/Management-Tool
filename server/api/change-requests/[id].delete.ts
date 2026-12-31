import { deleteChangeRequest } from '../../dao/change-requests.dao'
import { handleApiError, requireActor, requireRouteParam } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    return deleteChangeRequest(actor, id)
  } catch (error) {
    handleApiError(error)
  }
})
