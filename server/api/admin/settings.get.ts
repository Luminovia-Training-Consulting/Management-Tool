import { getSystemSettings } from '../../dao/settings.dao'
import { handleApiError, requireAdminActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireAdminActor(event)
    return getSystemSettings(actor)
  } catch (error) {
    handleApiError(error)
  }
})
