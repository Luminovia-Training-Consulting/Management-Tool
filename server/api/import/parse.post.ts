import { isManagementRole, isPlainObject } from '../../../shared/schemas/common'
import {
  IMPORT_EXPORT_SCHEMA_VERSION,
  importCourseItemSchema,
} from '../../../shared/schemas/import-export'
import type { ImportCourseItem } from '../../../shared/schemas/import-export'
import { extractJsonFilesFromZipWithErrors } from '../../../shared/utils/zip'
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

function pushParseError(parseErrors: ParseErrorEntry[], entry: ParseErrorEntry): void {
  if (parseErrors.length >= 500) return
  parseErrors.push({
    sourceFile: entry.sourceFile.slice(0, 260),
    index: entry.index,
    ...(entry.title ? { title: entry.title.slice(0, 200) } : {}),
    message: entry.message.slice(0, 1000),
  })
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
    pushParseError(parseErrors, {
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

  if (entityKey === 'courses') {
    if (Array.isArray(parsed.data)) return parsed.data
    if (Array.isArray(parsed.items)) return parsed.items
    if (Array.isArray(parsed.courses)) return parsed.courses
    pushParseError(parseErrors, {
      sourceFile,
      index: 0,
      message: 'entity "courses" requires an array in "data", "items", or "courses"',
    })
    return []
  }
  if (entityKey === 'bundle') {
    if (isPlainObject(parsed.data) && Array.isArray(parsed.data.courses)) {
      return parsed.data.courses
    }
    if (Array.isArray(parsed.courses)) return parsed.courses
    pushParseError(parseErrors, {
      sourceFile,
      index: 0,
      message: 'entity "bundle" requires an array in "data.courses"',
    })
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
  const usedClientKeys = new Set<string>()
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
        pushParseError(parseErrors, {
          sourceFile: source.sourceFile,
          index: idx,
          ...(candidateTitle ? { title: candidateTitle } : {}),
          message: `schemaVersion: Expected "${IMPORT_EXPORT_SCHEMA_VERSION}"`,
        })
        continue
      }

      const result = importCourseItemSchema.safeParse(candidate)
      if (!result.success) {
        pushParseError(parseErrors, {
          sourceFile: source.sourceFile,
          index: idx,
          ...(candidateTitle ? { title: candidateTitle } : {}),
          message: result.error.issues
            .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
            .join('; '),
        })
        continue
      }

      const baseKey = (result.data.clientKey || `${source.sourceFile}#${idx + 1}`).slice(0, 114)
      let clientKey = baseKey
      let suffix = 2
      while (usedClientKeys.has(clientKey)) {
        clientKey = `${baseKey.slice(0, 119 - String(suffix).length)}#${suffix}`
        suffix += 1
      }
      usedClientKeys.add(clientKey)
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
          const { entries, errors } = extractJsonFilesFromZipWithErrors(
            new Uint8Array(filePart.data),
          )
          for (const entry of entries) {
            sources.push({ sourceFile: entry.path, parsed: entry.parsed })
          }
          for (const zipErr of errors) {
            pushParseError(parseErrors, {
              sourceFile: zipErr.path,
              index: 0,
              message: zipErr.message,
            })
          }
        } catch (error) {
          badRequest(error instanceof Error ? error.message : 'Invalid ZIP archive')
        }
      } else if (lower.endsWith('.json')) {
        try {
          const rawText = filePart.data.toString('utf8').replace(/^\uFEFF/, '')
          const parsed = JSON.parse(rawText) as unknown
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
        body = rawBuf ? JSON.parse(rawBuf.toString('utf8').replace(/^\uFEFF/, '')) : undefined
      } catch {
        badRequest('Invalid JSON request body')
      }
      if (!isPlainObject(body) || !('json' in body)) {
        badRequest('Expected multipart file upload or JSON body with "json" field')
      }

      let parsed: unknown = body.json
      if (typeof parsed === 'string') {
        try {
          parsed = JSON.parse(parsed.replace(/^\uFEFF/, '')) as unknown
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
