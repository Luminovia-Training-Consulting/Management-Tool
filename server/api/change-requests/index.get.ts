import { listChangeRequests } from '../../dao/change-requests.dao'
import { handleApiError, requireActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    return listChangeRequests(actor)
  } catch (error) {
    handleApiError(error)
  }
})
