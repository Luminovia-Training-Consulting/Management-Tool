import { retryJobByAdmin } from '../../../../dao/jobs.dao'
import { handleApiError, requireManagementActor, requireRouteParam } from '../../../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireManagementActor(event)
    const id = requireRouteParam(event, 'id')
    return retryJobByAdmin(actor, id)
  } catch (error) {
    handleApiError(error)
  }
})
