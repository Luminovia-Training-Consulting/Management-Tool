import { listUsers } from '../../dao/users.dao'
import { handleApiError, requireManagementActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireManagementActor(event)
    return listUsers(actor)
  } catch (error) {
    handleApiError(error)
  }
})
