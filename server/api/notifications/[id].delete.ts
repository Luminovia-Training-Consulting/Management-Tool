import { clearReadNotifications, deleteNotification } from '../../dao/notifications.dao'
import { handleApiError, requireActor, requireRouteParam } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    if (id === 'clear-read') {
      return clearReadNotifications(actor)
    }
    return deleteNotification(actor, id)
  } catch (error) {
    handleApiError(error)
  }
})
