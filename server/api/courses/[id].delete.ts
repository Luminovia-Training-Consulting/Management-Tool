import { existsSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { deleteCourse } from '../../dao/courses.dao'
import {
  assertPathInsideDir,
  getSafeFilesDir,
  handleApiError,
  requireActor,
  requireRouteParam,
} from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    const res = deleteCourse(actor, id)
    const filesDir = getSafeFilesDir()

    for (const storedName of res.storedFileNames) {
      try {
        const fullPath = assertPathInsideDir(filesDir, join(filesDir, storedName))
        if (existsSync(fullPath)) unlinkSync(fullPath)
      } catch {
        // Ignore individual disk cleanup errors after committed DB delete.
      }
    }

    return { deleted: true, id: res.id, deletedFiles: res.storedFileNames.length }
  } catch (error) {
    handleApiError(error)
  }
})
