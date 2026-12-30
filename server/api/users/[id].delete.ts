import { existsSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { deleteUserCascading } from '../../dao/users.dao'
import {
  assertPathInsideDir,
  getSafeFilesDir,
  handleApiError,
  requireAdminActor,
  requireRouteParam,
} from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireAdminActor(event)
    const id = requireRouteParam(event, 'id')
    const res = deleteUserCascading(actor, id)
    const filesDir = getSafeFilesDir()

    for (const storedName of res.storedFileNames) {
      try {
        const fullPath = assertPathInsideDir(filesDir, join(filesDir, storedName))
        if (existsSync(fullPath)) unlinkSync(fullPath)
      } catch {
        // Ignore individual disk cleanup errors after committed cascading DB delete.
      }
    }

    return { deleted: true, id: res.deletedUserId, deletedFiles: res.storedFileNames.length }
  } catch (error) {
    handleApiError(error)
  }
})
