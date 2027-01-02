import { createChangeRequestSchema } from '../../../shared/schemas/courses'
import { createChangeRequest } from '../../dao/change-requests.dao'
import { handleApiError, parseWithSchema, requireActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const body = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(createChangeRequestSchema, body)
    const created = createChangeRequest(actor, input)
    setResponseStatus(event, 201)
    return created
  } catch (error) {
    handleApiError(error)
  }
})
