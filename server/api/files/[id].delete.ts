import { deleteFileRecord } from '../../dao/files.dao'
import { getSafeFilesDir, handleApiError, requireActor, requireRouteParam } from '../../utils/api'
import { removeStoredFiles } from '../../utils/file-storage'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    const deleted = deleteFileRecord(actor, id)
    removeStoredFiles(getSafeFilesDir(), [deleted.storedName])
    return { deleted: true, id }
  } catch (error) {
    handleApiError(error)
  }
})
