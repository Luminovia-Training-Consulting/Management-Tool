import { blockLecturerSchema } from '../../../../shared/schemas/auth'
import { blockLecturerForCompany } from '../../../dao/companies.dao'
import {
  handleApiError,
  parseWithSchema,
  requireActor,
  requireRouteParam,
} from '../../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(blockLecturerSchema, rawBody)
    const created = blockLecturerForCompany(actor, id, input)
    setResponseStatus(event, 201)
    return created
  } catch (error) {
    handleApiError(error)
  }
})
