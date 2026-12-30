import { listFiles } from '../../dao/files.dao'
import { getUserProfile } from '../../dao/users.dao'
import { handleApiError, requireActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const profile = getUserProfile(actor)
    const files = actor.role === 'company' ? [] : listFiles(actor, { ownerUserId: actor.id })
    return { ...profile, files }
  } catch (error) {
    handleApiError(error)
  }
})
