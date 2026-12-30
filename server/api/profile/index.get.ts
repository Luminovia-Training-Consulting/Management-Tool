import { listFiles } from '../../dao/files.dao'
import { getUserProfile } from '../../dao/users.dao'
import { handleApiError, requireActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const profile = getUserProfile(actor)
    const files = listFiles(actor, { ownerUserId: actor.id }).filter((f) => f.category !== 'avatar')
    return { ...profile, files }
  } catch (error) {
    handleApiError(error)
  }
})
