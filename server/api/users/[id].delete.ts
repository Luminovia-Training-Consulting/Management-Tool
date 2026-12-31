import { deleteUserCascading } from '../../dao/users.dao'
import {
  getSafeFilesDir,
  handleApiError,
  requireAdminActor,
  requireRouteParam,
} from '../../utils/api'
import { removeStoredFiles } from '../../utils/file-storage'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireAdminActor(event)
    const id = requireRouteParam(event, 'id')
    const res = deleteUserCascading(actor, id)
    const safeId = res.deletedUserId.replaceAll(/[^a-zA-Z0-9_-]/g, '_')
    removeStoredFiles(getSafeFilesDir(), res.storedFileNames, [
      `lecturers/${safeId}`,
      `users/${safeId}`,
    ])
    return { deleted: true, id: res.deletedUserId, deletedFiles: res.storedFileNames.length }
  } catch (error) {
    handleApiError(error)
  }
})
