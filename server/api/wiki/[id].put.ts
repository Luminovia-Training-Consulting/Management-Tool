import { wikiArticleSchema } from '../../../shared/schemas/support'
import { upsertWikiArticle } from '../../dao/support.dao'
import { handleApiError, parseWithSchema, requireAdminActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireAdminActor(event)
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(wikiArticleSchema, rawBody)
    return upsertWikiArticle(actor, input)
  } catch (error) {
    handleApiError(error)
  }
})
