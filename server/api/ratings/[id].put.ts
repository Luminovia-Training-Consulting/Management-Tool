import { updateRatingSchema } from '../../../shared/schemas/finance'
import { updateRating } from '../../dao/finance.dao'
import { handleApiError, parseWithSchema, requireActor, requireRouteParam } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(updateRatingSchema, rawBody)
    return updateRating(actor, id, input)
  } catch (error) {
    handleApiError(error)
  }
})
