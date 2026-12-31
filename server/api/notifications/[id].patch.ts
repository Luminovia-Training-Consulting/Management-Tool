import { markNotificationReadSchema } from '../../../shared/schemas/notifications'
import { markNotificationRead } from '../../dao/notifications.dao'
import { handleApiError, parseWithSchema, requireActor, requireRouteParam } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    const rawBody = await readBody(event).catch(() => ({}))
    const input = parseWithSchema(markNotificationReadSchema, rawBody ?? {})
    return markNotificationRead(actor, id, input.isRead)
  } catch (error) {
    handleApiError(error)
  }
})
