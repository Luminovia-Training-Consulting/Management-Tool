import { isPlainObject } from '../../../shared/schemas/common'
import { importEntityEnvelope } from '../../dao/universal-import.dao'
import { getUserProfile } from '../../dao/users.dao'
import {
  assertMaxContentLength,
  handleApiError,
  readBoundedRawBody,
  refreshCurrentActorSession,
  requireActor,
  safeFilename,
} from '../../utils/api'

const MAX_IMPORT_BYTES = 20 * 1024 * 1024

function stripBom(text: string): string {
  return text.replace(/^\uFEFF/, '')
}

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const contentType = (getRequestHeader(event, 'content-type') ?? '').toLowerCase()
    let parsed: unknown

    if (contentType.includes('multipart/form-data')) {
      assertMaxContentLength(event, MAX_IMPORT_BYTES + 2 * 1024 * 1024)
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
        parsed = JSON.parse(stripBom(filePart.data.toString('utf8'))) as unknown
      } catch {
        throw createError({
          statusCode: 400,
          statusMessage: `Invalid JSON in file "${filename}"`,
        })
      }
    } else {
      assertMaxContentLength(event, MAX_IMPORT_BYTES)
      const rawBuf = await readBoundedRawBody(event, MAX_IMPORT_BYTES)
      let body: unknown
      try {
        body = rawBuf.byteLength > 0 ? JSON.parse(stripBom(rawBuf.toString('utf8'))) : undefined
      } catch {
        throw createError({
          statusCode: 400,
          statusMessage: 'Invalid JSON request body',
        })
      }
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
            parsed = JSON.parse(stripBom(body.json)) as unknown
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
    if (result.details.lecturers) {
      await refreshCurrentActorSession(event, getUserProfile(actor).user)
    }
    setResponseStatus(event, 201)
    return result
  } catch (error) {
    handleApiError(error)
  }
})
