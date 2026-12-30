import { importCourseItemSchema } from '../../../shared/schemas/import-export'
import type { ImportCourseItem } from '../../../shared/schemas/import-export'
import { extractJsonFilesFromZip } from '../../../shared/utils/zip'
import { handleApiError, requireActor, safeFilename } from '../../utils/api'

const MAX_IMPORT_BYTES = 20 * 1024 * 1024

interface ParseErrorEntry {
  sourceFile: string
  index: number
  message: string
}

interface ParsedImportCandidate extends ImportCourseItem {
  clientKey: string
  sourceFile: string
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function extractRawItems(sourceFile: string, parsed: unknown): unknown[] {
  if (Array.isArray(parsed)) {
    return parsed
  }
  if (!isPlainObject(parsed)) {
    return []
  }

  // Skip export archive metadata manifests that do not contain course records.
  const baseName = sourceFile.split('/').pop()?.toLowerCase() ?? ''
  if (
    baseName === 'manifest.json' &&
    !Array.isArray(parsed.items) &&
    !Array.isArray(parsed.courses) &&
    !Array.isArray(parsed.sessions)
  ) {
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

function collectSources(
  sources: Array<{ sourceFile: string; parsed: unknown }>,
  validatedItems: ParsedImportCandidate[],
  parseErrors: ParseErrorEntry[],
): void {
  for (const source of sources) {
    const rawItems = extractRawItems(source.sourceFile, source.parsed)
    for (let idx = 0; idx < rawItems.length; idx += 1) {
      const candidate = rawItems[idx]
      const result = importCourseItemSchema.safeParse(candidate)
      if (!result.success) {
        parseErrors.push({
          sourceFile: source.sourceFile,
          index: idx,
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
    if (actor.role !== 'admin' && actor.role !== 'company') {
      throw createError({
        statusCode: 403,
        statusMessage: 'Only admins and companies can import courses',
      })
    }

    const contentType = (getRequestHeader(event, 'content-type') ?? '').toLowerCase()
    const sources: Array<{ sourceFile: string; parsed: unknown }> = []
    const validatedItems: ParsedImportCandidate[] = []
    const parseErrors: ParseErrorEntry[] = []

    if (contentType.includes('multipart/form-data')) {
      const parts = await readMultipartFormData(event)
      const filePart = parts?.find((p) => p.name === 'file' && Boolean(p.filename))
      if (!filePart || !filePart.filename) {
        throw createError({
          statusCode: 400,
          statusMessage: 'Missing import file (.zip or .json)',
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
      const lower = filename.toLowerCase()

      if (lower.endsWith('.zip')) {
        try {
          const entries = extractJsonFilesFromZip(new Uint8Array(filePart.data))
          for (const entry of entries) {
            sources.push({ sourceFile: entry.path, parsed: entry.parsed })
          }
        } catch (error) {
          throw createError({
            statusCode: 400,
            statusMessage: error instanceof Error ? error.message : 'Invalid ZIP archive',
          })
        }
      } else if (lower.endsWith('.json')) {
        try {
          const parsed = JSON.parse(filePart.data.toString('utf8')) as unknown
          sources.push({ sourceFile: filename, parsed })
        } catch {
          throw createError({
            statusCode: 400,
            statusMessage: `Invalid JSON in file "${filename}"`,
          })
        }
      } else {
        throw createError({
          statusCode: 400,
          statusMessage: 'Only .zip and .json files are supported for import',
        })
      }
    } else {
      const body = await readBody(event).catch(() => undefined)
      if (!isPlainObject(body) || !('json' in body)) {
        throw createError({
          statusCode: 400,
          statusMessage: 'Expected multipart file upload or JSON body with "json" field',
        })
      }

      let parsed: unknown = body.json
      if (typeof parsed === 'string') {
        try {
          parsed = JSON.parse(parsed) as unknown
        } catch {
          throw createError({
            statusCode: 400,
            statusMessage: 'Invalid JSON payload string',
          })
        }
      }
      sources.push({ sourceFile: 'inline.json', parsed })
    }

    collectSources(sources, validatedItems, parseErrors)

    return {
      items: validatedItems,
      errors: parseErrors,
      sourceCount: sources.length,
    }
  } catch (error) {
    handleApiError(error)
  }
})
