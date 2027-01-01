import { getLecturerDetail } from '../../dao/lecturers.dao'
import { handleApiError, requireActor, requireRouteParam } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    return getLecturerDetail(actor, id)
  } catch (error) {
    handleApiError(error)
  }
})
