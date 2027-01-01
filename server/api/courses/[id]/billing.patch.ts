import { updateCourseBillingSchema } from '../../../../shared/schemas/courses'
import { updateCourseBillingStatus } from '../../../dao/finance.dao'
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
    const input = parseWithSchema(updateCourseBillingSchema, rawBody)
    return updateCourseBillingStatus(actor, id, input.clientBillingStatus)
  } catch (error) {
    handleApiError(error)
  }
})
