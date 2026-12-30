import { rotateIcsToken } from '../../dao/users.dao'
import { handleApiError, requireActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    return rotateIcsToken(actor)
  } catch (error) {
    handleApiError(error)
  }
})
