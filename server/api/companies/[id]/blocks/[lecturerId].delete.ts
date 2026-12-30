import { unblockLecturerForCompany } from '../../../../dao/companies.dao'
import { handleApiError, requireActor, requireRouteParam } from '../../../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    const lecturerId = requireRouteParam(event, 'lecturerId')
    return unblockLecturerForCompany(actor, id, lecturerId)
  } catch (error) {
    handleApiError(error)
  }
})
