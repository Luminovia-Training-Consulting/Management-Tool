import { existsSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { deleteFileRecord } from '../../dao/files.dao'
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
    const deleted = deleteFileRecord(actor, id)
    const filesDir = getSafeFilesDir()
    const fullPath = assertPathInsideDir(filesDir, join(filesDir, deleted.storedName))

    if (existsSync(fullPath)) {
      unlinkSync(fullPath)
    }

    return { deleted: true, id }
  } catch (error) {
    handleApiError(error)
  }
})
