import { randomUUID } from 'node:crypto'
import { existsSync, unlinkSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { fileCategorySchema, isManagementRole } from '../../../shared/schemas/common'
import { createFileRecord } from '../../dao/files.dao'
import {
  assertPathInsideDir,
  getSafeFilesDir,
  handleApiError,
  parseWithSchema,
  requireActor,
  safeFilename,
} from '../../utils/api'

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024
const MAX_AVATAR_BYTES = 5 * 1024 * 1024

const AVATAR_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp'])

const ALLOWED_EXTENSION_MIMES: Record<string, string[]> = {
  '.pdf': ['application/pdf'],
  '.doc': ['application/msword'],
  '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  '.png': ['image/png'],
  '.jpg': ['image/jpeg'],
  '.jpeg': ['image/jpeg'],
  '.webp': ['image/webp'],
  '.txt': ['text/plain'],
  '.md': ['text/markdown', 'text/plain'],
  '.csv': ['text/csv', 'text/plain', 'application/csv'],
  '.xlsx': ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  '.pptx': ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  '.zip': ['application/zip', 'application/x-zip-compressed'],
}

function readPartText(
  parts: NonNullable<Awaited<ReturnType<typeof readMultipartFormData>>>,
  name: string,
): string | undefined {
  const part = parts.find((p) => p.name === name && !p.filename)
  if (!part) return undefined
  const text = part.data.toString('utf8').trim()
  return text ? text : undefined
}

export default defineEventHandler(async (event) => {
  let writtenPath: string | null = null

  try {
    const actor = await requireActor(event)
    const parts = await readMultipartFormData(event)
    if (!parts || parts.length === 0) {
      throw createError({
        statusCode: 400,
        statusMessage: 'Expected multipart form-data upload',
      })
    }

    const filePart = parts.find((p) => p.name === 'file' && Boolean(p.filename))
    if (!filePart || !filePart.filename) {
      throw createError({
        statusCode: 400,
        statusMessage: 'Missing file part',
      })
    }

    if (filePart.data.byteLength === 0) {
      throw createError({
        statusCode: 400,
        statusMessage: 'Uploaded file is empty',
      })
    }

    if (filePart.data.byteLength > MAX_UPLOAD_BYTES) {
      throw createError({
        statusCode: 400,
        statusMessage: 'File exceeds maximum allowed size of 25 MB',
      })
    }

    const category = parseWithSchema(fileCategorySchema, readPartText(parts, 'category'))
    if (actor.role === 'company' && category !== 'material' && category !== 'avatar') {
      throw createError({
        statusCode: 403,
        statusMessage: 'Companies can only upload course material or avatar files',
      })
    }

    const originalName = safeFilename(filePart.filename)
    const safeExt = extname(originalName).toLowerCase()
    const allowedMimes = ALLOWED_EXTENSION_MIMES[safeExt]
    if (!allowedMimes) {
      throw createError({
        statusCode: 400,
        statusMessage: `Unsupported file extension: ${safeExt || '(none)'}`,
      })
    }

    const rawMime = filePart.type?.split(';')[0]?.trim().toLowerCase()
    if (rawMime && rawMime !== 'application/octet-stream' && !allowedMimes.includes(rawMime)) {
      throw createError({
        statusCode: 400,
        statusMessage: `File MIME type "${rawMime}" does not match extension "${safeExt}"`,
      })
    }

    const resolvedMime = allowedMimes[0] ?? 'application/octet-stream'
    if (category === 'avatar') {
      if (!AVATAR_MIMES.has(resolvedMime)) {
        throw createError({
          statusCode: 400,
          statusMessage: 'Avatar must be a PNG, JPEG, or WebP image',
        })
      }
      if (filePart.data.byteLength > MAX_AVATAR_BYTES) {
        throw createError({
          statusCode: 400,
          statusMessage: 'Avatar exceeds maximum allowed size of 5 MB',
        })
      }
    }

    const label = readPartText(parts, 'label')?.slice(0, 160)
    const courseId = readPartText(parts, 'courseId')
    const ownerUserId = isManagementRole(actor.role)
      ? readPartText(parts, 'ownerUserId')
      : undefined

    const filesDir = getSafeFilesDir()
    const storedName = `${randomUUID()}${safeExt}`
    const fullPath = assertPathInsideDir(filesDir, join(filesDir, storedName))

    // Write file to disk outside the synchronous SQLite transaction.
    writeFileSync(fullPath, filePart.data)
    writtenPath = fullPath

    const created = createFileRecord(actor, {
      ownerUserId,
      courseId,
      category,
      label,
      originalName,
      storedName,
      mimeType: resolvedMime,
      sizeBytes: filePart.data.byteLength,
    })

    writtenPath = null
    const { replacedStoredNames, ...dto } = created
    if (replacedStoredNames && replacedStoredNames.length > 0) {
      for (const oldName of replacedStoredNames) {
        try {
          const oldPath = assertPathInsideDir(filesDir, join(filesDir, oldName))
          if (existsSync(oldPath)) unlinkSync(oldPath)
        } catch {
          // Ignore cleanup errors for superseded avatar files.
        }
      }
    }

    setResponseStatus(event, 201)
    return dto
  } catch (error) {
    if (writtenPath && existsSync(writtenPath)) {
      try {
        unlinkSync(writtenPath)
      } catch {
        // Ignore cleanup errors when surfacing the original failure.
      }
    }
    handleApiError(error)
  }
})
