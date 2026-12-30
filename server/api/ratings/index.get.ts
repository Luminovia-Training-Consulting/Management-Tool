import { listRatings } from '../../dao/finance.dao'
import { handleApiError, requireActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const query = getQuery(event)
    const lecturerId =
      typeof query.lecturerId === 'string' && query.lecturerId.trim()
        ? query.lecturerId.trim()
        : undefined
    return listRatings(actor, lecturerId)
  } catch (error) {
    handleApiError(error)
  }
})
