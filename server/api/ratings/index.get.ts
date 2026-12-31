import { listRatings } from '../../dao/ratings.dao'
import { handleApiError, requireActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const query = getQuery(event)
    const rawLecturerId =
      typeof query.lecturerId === 'string' && query.lecturerId.trim()
        ? query.lecturerId.trim()
        : undefined
    const lecturerId = query.scope === 'personal' ? actor.id : rawLecturerId
    return listRatings(actor, lecturerId)
  } catch (error) {
    handleApiError(error)
  }
})
