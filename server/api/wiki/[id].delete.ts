import { deleteWikiArticle } from '../../dao/support.dao'
import { handleApiError, requireAdminActor, requireRouteParam } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireAdminActor(event)
    const id = requireRouteParam(event, 'id')
    return deleteWikiArticle(actor, id)
  } catch (error) {
    handleApiError(error)
  }
})
