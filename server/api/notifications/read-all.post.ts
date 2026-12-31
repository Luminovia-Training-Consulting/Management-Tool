import { markAllNotificationsRead } from '../../dao/notifications.dao'
import { handleApiError, requireActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    return markAllNotificationsRead(actor)
  } catch (error) {
    handleApiError(error)
  }
})
