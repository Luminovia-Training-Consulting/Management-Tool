import { importEntityEnvelope } from '../../dao/import-export.dao'
import { handleApiError, requireActor, safeFilename } from '../../utils/api'

const MAX_IMPORT_BYTES = 20 * 1024 * 1024

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const contentType = (getRequestHeader(event, 'content-type') ?? '').toLowerCase()
    let parsed: unknown

    if (contentType.includes('multipart/form-data')) {
      const parts = await readMultipartFormData(event)
      const filePart = parts?.find((p) => p.name === 'file' && Boolean(p.filename))
      if (!filePart || !filePart.filename) {
        throw createError({
          statusCode: 400,
          statusMessage: 'Missing import file (.json)',
        })
      }
      if (filePart.data.byteLength === 0) {
        throw createError({
          statusCode: 400,
          statusMessage: 'Import file is empty',
        })
      }
      if (filePart.data.byteLength > MAX_IMPORT_BYTES) {
        throw createError({
          statusCode: 400,
          statusMessage: 'Import file exceeds maximum allowed size of 20 MB',
        })
      }

      const filename = safeFilename(filePart.filename)
      if (!filename.toLowerCase().endsWith('.json')) {
        throw createError({
          statusCode: 400,
          statusMessage: 'Only .json files are supported for universal entity import',
        })
      }

      try {
        parsed = JSON.parse(filePart.data.toString('utf8')) as unknown
      } catch {
        throw createError({
          statusCode: 400,
          statusMessage: `Invalid JSON in file "${filename}"`,
        })
      }
    } else {
      const body = await readBody(event).catch(() => undefined)
      if (!isPlainObject(body)) {
        throw createError({
          statusCode: 400,
          statusMessage:
            'Expected multipart .json upload or JSON body containing an import envelope or "json" field',
        })
      }

      if ('json' in body) {
        if (typeof body.json === 'string') {
          try {
            parsed = JSON.parse(body.json) as unknown
          } catch {
            throw createError({
              statusCode: 400,
              statusMessage: 'Invalid JSON payload string',
            })
          }
        } else {
          parsed = body.json
        }
      } else {
        parsed = body
      }
    }

    const result = importEntityEnvelope(actor, parsed)
    setResponseStatus(event, 201)
    return result
  } catch (error) {
    handleApiError(error)
  }
})
