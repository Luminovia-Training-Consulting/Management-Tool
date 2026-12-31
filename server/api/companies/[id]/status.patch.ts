import { updateAccountStatusSchema } from '../../../../shared/schemas/auth'
import { updateCompanyStatus } from '../../../dao/companies.dao'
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
    const input = parseWithSchema(updateAccountStatusSchema, rawBody)
    return updateCompanyStatus(actor, id, input.isActive)
  } catch (error) {
    handleApiError(error)
  }
})
