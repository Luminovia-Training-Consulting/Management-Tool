import { completeCourse } from '../../../dao/courses.dao'
import { handleApiError, requireActor, requireRouteParam } from '../../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    return completeCourse(actor, id)
  } catch (error) {
    handleApiError(error)
  }
})
