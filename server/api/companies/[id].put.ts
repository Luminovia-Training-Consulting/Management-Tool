import { updateCompanySchema } from '../../../shared/schemas/auth'
import { updateCompany } from '../../dao/companies.dao'
import { handleApiError, parseWithSchema, requireActor, requireRouteParam } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(updateCompanySchema, rawBody)
    return updateCompany(actor, id, input)
  } catch (error) {
    handleApiError(error)
  }
})
