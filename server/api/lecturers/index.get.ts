import { listLecturers } from '../../dao/lecturers.dao'
import { handleApiError, requireActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    return listLecturers(actor)
  } catch (error) {
    handleApiError(error)
  }
})
