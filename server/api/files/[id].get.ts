import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getFileRecordById } from '../../dao/files.dao'
import {
  assertPathInsideDir,
  getSafeFilesDir,
  handleApiError,
  requireActor,
  requireRouteParam,
  safeFilename,
} from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    const record = getFileRecordById(actor, id)
    const filesDir = getSafeFilesDir()
    const fullPath = assertPathInsideDir(filesDir, join(filesDir, record.storedName))

    if (!existsSync(fullPath)) {
      throw createError({
        statusCode: 404,
        statusMessage: 'File content not found on disk',
      })
    }

    const downloadName = safeFilename(record.originalName)
    setResponseHeader(event, 'Content-Type', record.mimeType || 'application/octet-stream')
    setResponseHeader(event, 'X-Content-Type-Options', 'nosniff')
    setResponseHeader(event, 'Content-Disposition', `attachment; filename="${downloadName}"`)
    return readFileSync(fullPath)
  } catch (error) {
    handleApiError(error)
  }
})
