import { isManagementRole, isPlainObject } from '../../../shared/schemas/common'
import {
  IMPORT_EXPORT_SCHEMA_VERSION,
  importCourseItemSchema,
} from '../../../shared/schemas/import-export'
import type { ImportCourseItem } from '../../../shared/schemas/import-export'
import { extractJsonFilesFromZip } from '../../../shared/utils/zip'
import {
  enrichCoursesWithCompanionEntities,
  previewCourseImportResolution,
} from '../../dao/course-import.dao'
import {
  assertMaxContentLength,
  handleApiError,
  requireActor,
  safeFilename,
  toHttpStatusMessage,
} from '../../utils/api'

const MAX_IMPORT_BYTES = 20 * 1024 * 1024
const COMPANION_ENTITIES = new Set([
  'companies',
  'lecturers',
  'templates',
  'invoices',
  'ratings',
  'tickets',
  'wiki',
  'logs',
  'finance',
])

interface ParseErrorEntry {
  sourceFile: string
  index: number
  title?: string
  message: string
}

interface ParsedImportCandidate extends ImportCourseItem {
  clientKey: string
  sourceFile: string
}

function badRequest(message: string, statusCode = 400): never {
  throw createError({
    statusCode,
    statusMessage: toHttpStatusMessage(message),
    message,
  })
}

function unwrapLuminoviaV1Candidates(
  sourceFile: string,
  parsed: unknown,
  parseErrors: ParseErrorEntry[],
): unknown[] {
  if (Array.isArray(parsed)) {
    return parsed
  }

  if (!isPlainObject(parsed)) {
    return [parsed]
  }

  const leafName = sourceFile.split(/::|\//).pop()?.toLowerCase() ?? ''
  if (
    leafName === 'manifest.json' &&
    !Array.isArray(parsed.items) &&
    !Array.isArray(parsed.courses) &&
    !(isPlainObject(parsed.data) && Array.isArray(parsed.data.courses)) &&
    !Array.isArray(parsed.sessions)
  ) {
    return []
  }

  if (parsed.schemaVersion !== undefined && parsed.schemaVersion !== IMPORT_EXPORT_SCHEMA_VERSION) {
    parseErrors.push({
      sourceFile,
      index: 0,
      message: `schemaVersion: Expected "${IMPORT_EXPORT_SCHEMA_VERSION}"`,
    })
    return []
  }

  const entityKey = typeof parsed.entity === 'string' ? parsed.entity.toLowerCase() : ''
  if (COMPANION_ENTITIES.has(entityKey)) {
    return []
  }

  if (Array.isArray(parsed.items)) {
    return parsed.items
  }
  if (Array.isArray(parsed.courses)) {
    return parsed.courses
  }
  if (isPlainObject(parsed.data) && Array.isArray(parsed.data.courses)) {
    return parsed.data.courses
  }
  return [parsed]
}

function prepareLuminoviaV1Candidate(raw: unknown): unknown {
  if (!isPlainObject(raw)) {
    return raw
  }
  if (
    raw.targetMode === undefined &&
    (raw.status === 'draft' || raw.status === 'published' || raw.status === 'assigned')
  ) {
    return { ...raw, targetMode: raw.status }
  }
  return raw
}

function collectSources(
  sources: Array<{ sourceFile: string; parsed: unknown }>,
  validatedItems: ParsedImportCandidate[],
  parseErrors: ParseErrorEntry[],
): void {
  for (const source of sources) {
    const rawItems = unwrapLuminoviaV1Candidates(source.sourceFile, source.parsed, parseErrors)
    for (let idx = 0; idx < rawItems.length; idx += 1) {
      const candidate = prepareLuminoviaV1Candidate(rawItems[idx])
      const candidateTitle =
        isPlainObject(candidate) && typeof candidate.title === 'string' && candidate.title.trim()
          ? candidate.title.trim().slice(0, 200)
          : undefined
      if (
        isPlainObject(candidate) &&
        candidate.schemaVersion !== undefined &&
        candidate.schemaVersion !== IMPORT_EXPORT_SCHEMA_VERSION
      ) {
        parseErrors.push({
          sourceFile: source.sourceFile,
          index: idx,
          ...(candidateTitle ? { title: candidateTitle } : {}),
          message: `schemaVersion: Expected "${IMPORT_EXPORT_SCHEMA_VERSION}"`,
        })
        continue
      }

      const result = importCourseItemSchema.safeParse(candidate)
      if (!result.success) {
        parseErrors.push({
          sourceFile: source.sourceFile,
          index: idx,
          ...(candidateTitle ? { title: candidateTitle } : {}),
          message: result.error.issues
            .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
            .join('; '),
        })
        continue
      }

      const clientKey = result.data.clientKey || `${source.sourceFile}#${idx + 1}`
      validatedItems.push({
        ...result.data,
        clientKey: clientKey.slice(0, 120),
        sourceFile: (result.data.sourceFile || source.sourceFile).slice(0, 260),
      })
    }
  }
}

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    if (!isManagementRole(actor.role) && actor.role !== 'company') {
      badRequest('Only management and companies can import courses', 403)
    }

    const contentType = (getRequestHeader(event, 'content-type') ?? '').toLowerCase()
    const sources: Array<{ sourceFile: string; parsed: unknown }> = []
    const validatedItems: ParsedImportCandidate[] = []
    const parseErrors: ParseErrorEntry[] = []

    if (contentType.includes('multipart/form-data')) {
      assertMaxContentLength(event, MAX_IMPORT_BYTES + 2 * 1024 * 1024)
      const parts = await readMultipartFormData(event)
      const filePart = parts?.find((p) => p.name === 'file' && Boolean(p.filename))
      if (!filePart || !filePart.filename) {
        badRequest('Missing import file (.zip or .json)')
      }
      if (filePart.data.byteLength === 0) {
        badRequest('Import file is empty')
      }
      if (filePart.data.byteLength > MAX_IMPORT_BYTES) {
        badRequest('Import file exceeds maximum allowed size of 20 MB')
      }

      const filename = safeFilename(filePart.filename)
      const lower = filename.toLowerCase()

      if (lower.endsWith('.zip')) {
        try {
          const entries = extractJsonFilesFromZip(new Uint8Array(filePart.data))
          for (const entry of entries) {
            sources.push({ sourceFile: entry.path, parsed: entry.parsed })
          }
        } catch (error) {
          badRequest(error instanceof Error ? error.message : 'Invalid ZIP archive')
        }
      } else if (lower.endsWith('.json')) {
        try {
          const parsed = JSON.parse(filePart.data.toString('utf8')) as unknown
          sources.push({ sourceFile: filename, parsed })
        } catch {
          badRequest(`Invalid JSON in file "${filename}"`)
        }
      } else {
        badRequest('Only .zip and .json files are supported for import')
      }
    } else {
      assertMaxContentLength(event, MAX_IMPORT_BYTES)
      const rawBuf = await readRawBody(event, false).catch(() => undefined)
      if (rawBuf && rawBuf.byteLength > MAX_IMPORT_BYTES) {
        badRequest('Import payload exceeds maximum allowed size of 20 MB')
      }
      let body: unknown
      try {
        body = rawBuf ? JSON.parse(rawBuf.toString('utf8')) : undefined
      } catch {
        badRequest('Invalid JSON request body')
      }
      if (!isPlainObject(body) || !('json' in body)) {
        badRequest('Expected multipart file upload or JSON body with "json" field')
      }

      let parsed: unknown = body.json
      if (typeof parsed === 'string') {
        try {
          parsed = JSON.parse(parsed) as unknown
        } catch {
          badRequest('Invalid JSON payload string')
        }
      }
      sources.push({ sourceFile: 'inline.json', parsed })
    }

    collectSources(sources, validatedItems, parseErrors)
    enrichCoursesWithCompanionEntities(sources, validatedItems)
    const preview = previewCourseImportResolution(actor, validatedItems)

    return {
      items: validatedItems,
      errors: parseErrors,
      sourceCount: sources.length,
      detectedCompanies: preview.detectedCompanies,
      detectedLecturers: preview.detectedLecturers,
    }
  } catch (error) {
    handleApiError(error)
  }
})
