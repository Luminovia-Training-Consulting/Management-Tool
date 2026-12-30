import { getCourseById } from '../../dao/courses.dao'
import { handleApiError, requireActor, requireRouteParam } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    return getCourseById(actor, id)
  } catch (error) {
    handleApiError(error)
  }
})
