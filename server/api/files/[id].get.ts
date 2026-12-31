import { existsSync, readFileSync } from 'node:fs'
import { getFileRecordById } from '../../dao/files.dao'
import {
  getSafeFilesDir,
  handleApiError,
  requireActor,
  requireRouteParam,
  safeFilename,
} from '../../utils/api'
import { resolveSafeStoredFilePath } from '../../utils/file-storage'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    const record = getFileRecordById(actor, id)
    const filesDir = getSafeFilesDir()
    let fullPath: string
    try {
      fullPath = resolveSafeStoredFilePath(filesDir, record.storedName)
    } catch {
      throw createError({ statusCode: 403, statusMessage: 'Invalid file path' })
    }

    if (!existsSync(fullPath)) {
      throw createError({
        statusCode: 404,
        statusMessage: 'File content not found on disk',
      })
    }

    const query = getQuery(event)
    const wantInline = query.inline === '1' || query.inline === 'true'
    const INLINE_SAFE_MIMES = new Set([
      'application/pdf',
      'image/png',
      'image/jpeg',
      'image/webp',
      'text/plain',
      'text/markdown',
      'text/csv',
    ])
    const mimeType = record.mimeType || 'application/octet-stream'
    const disposition = wantInline && INLINE_SAFE_MIMES.has(mimeType) ? 'inline' : 'attachment'

    const downloadName = safeFilename(record.originalName)
    setResponseHeader(event, 'Content-Type', mimeType)
    setResponseHeader(event, 'X-Content-Type-Options', 'nosniff')
    setResponseHeader(event, 'Cache-Control', 'private, max-age=60')
    setResponseHeader(event, 'Content-Disposition', `${disposition}; filename="${downloadName}"`)
    return readFileSync(fullPath)
  } catch (error) {
    handleApiError(error)
  }
})
