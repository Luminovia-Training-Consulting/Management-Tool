import { createReadStream } from 'node:fs'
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
import { resolveVerifiedExistingFilePath } from '../../utils/file-storage'

const INLINE_SAFE_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
  'text/markdown',
  'text/csv',
])

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    const record = getFileRecordById(actor, id)
    const filesDir = getSafeFilesDir()

    const verified = resolveVerifiedExistingFilePath(filesDir, record.storedName)
    if (!verified) {
      throw createError({
        statusCode: 404,
        statusMessage: 'File content not found on disk',
      })
    }

    const query = getQuery(event)
    const wantInline = query.inline === '1' || query.inline === 'true'
    const mimeType = record.mimeType || 'application/octet-stream'
    const disposition = wantInline && INLINE_SAFE_MIMES.has(mimeType) ? 'inline' : 'attachment'

    const downloadName = safeFilename(record.originalName)
    const encodedName = encodeURIComponent(downloadName.toWellFormed()).replace(
      /['()*]/g,
      (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
    )
    const asciiFallback = toHttpStatusMessage(downloadName, 'file').replaceAll(/[\\"]/g, '_')
    const size = verified.size
    const contentType = mimeType.startsWith('text/')
      ? `${disposition === 'inline' ? 'text/plain' : mimeType}; charset=utf-8`
      : mimeType

    setResponseHeader(event, 'Content-Type', contentType)
    setResponseHeader(event, 'Accept-Ranges', 'bytes')
    setResponseHeader(event, 'X-Content-Type-Options', 'nosniff')
    setResponseHeader(event, 'X-Frame-Options', 'SAMEORIGIN')
    setResponseHeader(event, 'Cross-Origin-Resource-Policy', 'same-origin')
    setResponseHeader(event, 'Vary', 'Cookie')
    setResponseHeader(event, 'Cache-Control', 'private, no-cache, no-store, must-revalidate')

    if (disposition === 'inline') {
      if (mimeType === 'application/pdf') {
        setResponseHeader(
          event,
          'Content-Security-Policy',
          "default-src 'none'; object-src 'self' blob:; img-src 'self' data: blob:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
        )
      } else {
        setResponseHeader(
          event,
          'Content-Security-Policy',
          "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox",
        )
      }
    } else {
      setResponseHeader(event, 'Content-Security-Policy', "default-src 'none'; sandbox")
    }

    setResponseHeader(
      event,
      'Content-Disposition',
      `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encodedName}`,
    )

    const rangeHeader = getRequestHeader(event, 'range')
    if (rangeHeader && size > 0 && !rangeHeader.includes(',')) {
      const m = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim())
      if (m) {
        const startStr = m[1] ?? ''
        const endStr = m[2] ?? ''
        let start = startStr ? Number(startStr) : 0
        let end = endStr ? Number(endStr) : size - 1
        if (!startStr && endStr) {
          const suffix = Number(endStr)
          start = Math.max(0, size - suffix)
          end = size - 1
        }
        if (
          (!startStr && !endStr) ||
          !Number.isInteger(start) ||
          !Number.isInteger(end) ||
          start < 0 ||
          start >= size ||
          end < start
        ) {
          setResponseStatus(event, 416)
          setResponseHeader(event, 'Content-Range', `bytes */${size}`)
          return null
        }
        end = Math.min(end, size - 1)
        setResponseStatus(event, 206)
        setResponseHeader(event, 'Content-Range', `bytes ${start}-${end}/${size}`)
        setResponseHeader(event, 'Content-Length', end - start + 1)
        const rangeStream = createReadStream(verified.fullPath, { start, end })
        event.node?.res?.once('close', () => rangeStream.destroy())
        rangeStream.once('error', () => rangeStream.destroy())
        return sendStream(event, rangeStream)
      }
    }

    setResponseHeader(event, 'Content-Length', size)
    const stream = createReadStream(verified.fullPath)
    event.node?.res?.once('close', () => stream.destroy())
    stream.once('error', () => stream.destroy())
    return sendStream(event, stream)
  } catch (error) {
    handleApiError(error)
  }
})
