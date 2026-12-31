import { deleteRating } from '../../dao/ratings.dao'
import { handleApiError, requireActor, requireRouteParam } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    return deleteRating(actor, id)
  } catch (error) {
    handleApiError(error)
  }
})
