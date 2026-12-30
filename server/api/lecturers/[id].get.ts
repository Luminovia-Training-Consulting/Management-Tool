import { listFiles } from '../../dao/files.dao'
import { listRatings } from '../../dao/finance.dao'
import { getLecturerDetail } from '../../dao/users.dao'
import { handleApiError, requireActor, requireRouteParam } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    const detail = getLecturerDetail(actor, id)
    const files = listFiles(actor, { ownerUserId: id })
    const ratings = listRatings(actor, id)
    return { ...detail, files, ratings }
  } catch (error) {
    handleApiError(error)
  }
})
