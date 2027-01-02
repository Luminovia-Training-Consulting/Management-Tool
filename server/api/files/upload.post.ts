import { extname } from 'node:path'
import { fileCategorySchema, isManagementRole } from '../../../shared/schemas/common'
import { createFileRecord, resolveUploadStorageTarget } from '../../dao/files.dao'
import { getUserProfile } from '../../dao/users.dao'
import {
  assertMaxContentLength,
  getSafeFilesDir,
  handleApiError,
  parseWithSchema,
  refreshCurrentActorSession,
  requireActor,
  safeFilename,
} from '../../utils/api'
import {
  buildStoredRelativePath,
  removeStoredFiles,
  writeStoredFile,
} from '../../utils/file-storage'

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

function hasBytesAt(data: Uint8Array, offset: number, sig: readonly number[]): boolean {
  if (data.byteLength < offset + sig.length) return false
  for (let i = 0; i < sig.length; i += 1) {
    if (data[offset + i] !== sig[i]) return false
  }
  return true
}

function verifyFileSignature(ext: string, data: Uint8Array): string | null {
  switch (ext) {
    case '.pdf':
      return hasBytesAt(data, 0, [0x25, 0x50, 0x44, 0x46, 0x2d]) // %PDF-
        ? null
        : 'File content does not match PDF signature (%PDF-)'
    case '.png':
      return hasBytesAt(data, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
        ? null
        : 'File content does not match PNG signature'
    case '.jpg':
    case '.jpeg':
      return hasBytesAt(data, 0, [0xff, 0xd8, 0xff])
        ? null
        : 'File content does not match JPEG signature'
    case '.webp':
      return hasBytesAt(data, 0, [0x52, 0x49, 0x46, 0x46]) &&
        hasBytesAt(data, 8, [0x57, 0x45, 0x42, 0x50])
        ? null
        : 'File content does not match WebP signature'
    case '.zip':
    case '.docx':
    case '.xlsx':
    case '.pptx':
      return hasBytesAt(data, 0, [0x50, 0x4b, 0x03, 0x04]) ||
        (ext === '.zip' && hasBytesAt(data, 0, [0x50, 0x4b, 0x05, 0x06]))
        ? null
        : `File content does not match ${ext} archive signature`
    case '.doc':
      return hasBytesAt(data, 0, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
        ? null
        : 'File content does not match DOC signature'
    case '.txt':
    case '.md':
    case '.csv': {
      const sample = data.subarray(0, Math.min(data.byteLength, 4096))
      for (const byte of sample) {
        if (byte === 0x00) return 'Binary content is not allowed in text files'
      }
      return null
    }
    default:
      return null
  }
}

export default defineEventHandler(async (event) => {
  const filesDir = getSafeFilesDir()
  let writtenStoredName: string | null = null

  try {
    const actor = await requireActor(event)
    assertMaxContentLength(event, MAX_UPLOAD_BYTES + 2 * 1024 * 1024)
    const parts = await readMultipartFormData(event)
    if (!parts || parts.length === 0) {
      throw createError({ statusCode: 400, statusMessage: 'Expected multipart form-data upload' })
    }

    const totalBytes = parts.reduce((sum, p) => sum + p.data.byteLength, 0)
    if (totalBytes > MAX_UPLOAD_BYTES + 2 * 1024 * 1024) {
      throw createError({
        statusCode: 413,
        statusMessage: 'Payload exceeds maximum allowed size of 25 MB',
        data: { code: 'PAYLOAD_TOO_LARGE' },
      })
    }

    const filePart = parts.find((p) => p.name === 'file' && Boolean(p.filename))
    if (!filePart || !filePart.filename) {
      throw createError({ statusCode: 400, statusMessage: 'Missing file part' })
    }
    if (filePart.data.byteLength === 0) {
      throw createError({ statusCode: 400, statusMessage: 'Uploaded file is empty' })
    }
    if (filePart.data.byteLength > MAX_UPLOAD_BYTES) {
      throw createError({
        statusCode: 413,
        statusMessage: 'File exceeds maximum allowed size of 25 MB',
        data: { code: 'PAYLOAD_TOO_LARGE' },
      })
    }

    const category = parseWithSchema(fileCategorySchema, readPartText(parts, 'category'))
    if (actor.role === 'company' && category !== 'material' && category !== 'avatar') {
      throw createError({
        statusCode: 403,
        statusMessage: 'Companies can only upload course material or avatar files',
      })
    }

    const rawBase = (filePart.filename.replaceAll('\\', '/').split('/').pop() ?? '').trim()
    const rawExt = extname(rawBase).toLowerCase()
    const allowedMimes = ALLOWED_EXTENSION_MIMES[rawExt]
    if (!allowedMimes) {
      throw createError({
        statusCode: 400,
        statusMessage: `Unsupported file extension: ${rawExt || '(none)'}`,
      })
    }
    const originalName = safeFilename(filePart.filename)
    const safeExt = rawExt

    const rawMime = filePart.type?.split(';')[0]?.trim().toLowerCase()
    if (rawMime && rawMime !== 'application/octet-stream' && !allowedMimes.includes(rawMime)) {
      throw createError({
        statusCode: 400,
        statusMessage: `File MIME type "${rawMime}" does not match extension "${safeExt}"`,
      })
    }

    const sigError = verifyFileSignature(safeExt, filePart.data)
    if (sigError) {
      throw createError({
        statusCode: 400,
        statusMessage: sigError,
        data: { code: 'INVALID_FILE_SIGNATURE' },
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
          statusCode: 413,
          statusMessage: 'Avatar exceeds maximum allowed size of 5 MB',
          data: { code: 'PAYLOAD_TOO_LARGE' },
        })
      }
    }

    const label = readPartText(parts, 'label')?.slice(0, 160)
    const courseId = readPartText(parts, 'courseId')
    const templateId = readPartText(parts, 'templateId')
    const ownerUserId = isManagementRole(actor.role)
      ? readPartText(parts, 'ownerUserId')
      : undefined

    const target = resolveUploadStorageTarget(actor, {
      category,
      ownerUserId,
      courseId,
      templateId,
    })
    const storedName = buildStoredRelativePath({
      ownerUserId: target.ownerUserId,
      isLecturerOwner: target.isLecturerOwner,
      companyId: target.companyId,
      category,
      ext: safeExt,
    })

    // Write file to disk outside the synchronous SQLite transaction.
    writtenStoredName = storedName
    writeStoredFile(filesDir, storedName, filePart.data)

    const created = createFileRecord(actor, {
      ownerUserId,
      courseId,
      templateId,
      category,
      label,
      originalName,
      storedName,
      mimeType: resolvedMime,
      sizeBytes: filePart.data.byteLength,
    })

    writtenStoredName = null
    const { replacedStoredNames, ...dto } = created
    if (replacedStoredNames && replacedStoredNames.length > 0) {
      removeStoredFiles(filesDir, replacedStoredNames)
    }

    if (dto.category === 'avatar' && dto.ownerUserId === actor.id) {
      await refreshCurrentActorSession(event, getUserProfile(actor).user)
    }

    setResponseStatus(event, 201)
    return dto
  } catch (error) {
    if (writtenStoredName) removeStoredFiles(filesDir, [writtenStoredName])
    handleApiError(error)
  }
})
