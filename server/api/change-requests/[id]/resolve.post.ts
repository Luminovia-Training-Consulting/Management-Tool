import { resolveChangeRequestSchema } from '../../../../shared/schemas/courses'
import { resolveChangeRequest } from '../../../dao/change-requests.dao'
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
    const body = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(resolveChangeRequestSchema, body)
    return resolveChangeRequest(actor, id, input)
  } catch (error) {
    handleApiError(error)
  }
})
