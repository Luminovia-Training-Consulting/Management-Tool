import { wikiArticleSchema } from '../../../shared/schemas/support'
import { upsertWikiArticle } from '../../dao/support.dao'
import { handleApiError, parseWithSchema, requireManagementActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireManagementActor(event)
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(wikiArticleSchema, rawBody)
    const created = upsertWikiArticle(actor, input, undefined, undefined, { createOnly: true })
    setResponseStatus(event, 201)
    return created
  } catch (error) {
    handleApiError(error)
  }
})
