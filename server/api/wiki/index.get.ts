import { z } from 'zod'
import { WIKI_CATEGORIES } from '../../../shared/schemas/support'
import { listWikiArticles } from '../../dao/support.dao'
import { handleApiError, parseWithSchema, requireActor } from '../../utils/api'

const categoryQuerySchema = z.enum(WIKI_CATEGORIES)

export default defineEventHandler(async (event) => {
  try {
    await requireActor(event)
    const query = getQuery(event)
    const rawCat =
      typeof query.category === 'string' && query.category.trim()
        ? query.category.trim()
        : undefined
    const category = rawCat ? parseWithSchema(categoryQuerySchema, rawCat) : undefined
    return listWikiArticles(category)
  } catch (error) {
    handleApiError(error)
  }
})
