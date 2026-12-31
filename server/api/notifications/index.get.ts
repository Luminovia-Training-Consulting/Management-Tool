import { listNotificationsQuerySchema } from '../../../shared/schemas/settings'
import { listNotifications } from '../../dao/jobs.dao'
import { handleApiError, parseWithSchema, requireActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const query = parseWithSchema(listNotificationsQuerySchema, getQuery(event))
    return listNotifications(actor, query)
  } catch (error) {
    handleApiError(error)
  }
})
