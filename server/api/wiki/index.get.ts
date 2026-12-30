import { listWikiArticles } from '../../dao/support.dao'
import { handleApiError, requireActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    await requireActor(event)
    const query = getQuery(event)
    const category =
      typeof query.category === 'string' && query.category.trim()
        ? query.category.trim()
        : undefined
    return listWikiArticles(category)
  } catch (error) {
    handleApiError(error)
  }
})
