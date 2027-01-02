import { deleteFileRecord } from '../../dao/files.dao'
import { getUserProfile } from '../../dao/users.dao'
import {
  getSafeFilesDir,
  handleApiError,
  refreshCurrentActorSession,
  requireActor,
  requireRouteParam,
} from '../../utils/api'
import { removeStoredFiles } from '../../utils/file-storage'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    const deleted = deleteFileRecord(actor, id)
    removeStoredFiles(getSafeFilesDir(), [deleted.storedName])
    if (deleted.category === 'avatar' && deleted.ownerUserId === actor.id) {
      await refreshCurrentActorSession(event, getUserProfile(actor).user)
    }
    return { deleted: true, id }
  } catch (error) {
    handleApiError(error)
  }
})
