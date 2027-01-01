import { substituteSessionsSchema } from '../../../../shared/schemas/courses'
import { assignSessionSubstitute } from '../../../dao/courses.dao'
import {
  handleApiError,
  parseWithSchema,
  requireManagementActor,
  requireRouteParam,
} from '../../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireManagementActor(event)
    const id = requireRouteParam(event, 'id')
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(substituteSessionsSchema, rawBody)
    return assignSessionSubstitute(actor, id, input)
  } catch (error) {
    handleApiError(error)
  }
})
