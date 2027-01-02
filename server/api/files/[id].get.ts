import { createReadStream, existsSync, lstatSync } from 'node:fs'
import { sendStream } from 'h3'
import { getFileRecordById } from '../../dao/files.dao'
import {
  getSafeFilesDir,
  handleApiError,
  requireActor,
  requireRouteParam,
  safeFilename,
  toHttpStatusMessage,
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
    const stat = lstatSync(fullPath)
    if (!stat.isFile()) {
      throw createError({ statusCode: 403, statusMessage: 'Invalid file entry' })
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
    const encodedName = encodeURIComponent(downloadName.toWellFormed()).replace(
      /['()*]/g,
      (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
    )
    const asciiFallback = toHttpStatusMessage(downloadName, 'file').replaceAll('"', '_')
    const size = stat.size
    setResponseHeader(event, 'Content-Type', mimeType)
    setResponseHeader(event, 'Content-Length', size)
    setResponseHeader(event, 'X-Content-Type-Options', 'nosniff')
    setResponseHeader(event, 'Cache-Control', 'private, no-cache, no-store, must-revalidate')
    if (disposition === 'inline' && mimeType !== 'application/pdf') {
      setResponseHeader(
        event,
        'Content-Security-Policy',
        "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      )
    }
    setResponseHeader(
      event,
      'Content-Disposition',
      `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encodedName}`,
    )
    return sendStream(event, createReadStream(fullPath))
  } catch (error) {
    handleApiError(error)
  }
})
