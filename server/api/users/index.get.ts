import { listUsers } from '../../dao/users.dao'
import { handleApiError, requireAdminActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireAdminActor(event)
    return listUsers(actor)
  } catch (error) {
    handleApiError(error)
  }
})
