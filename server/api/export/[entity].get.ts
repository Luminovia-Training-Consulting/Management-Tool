import { exportEntitySchema } from '../../../shared/schemas/import-export'
import { exportCoursesAsZip, exportEntityData } from '../../dao/import-export.dao'
import { handleApiError, parseWithSchema, requireActor, requireRouteParam } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const entity = parseWithSchema(exportEntitySchema, requireRouteParam(event, 'entity'))
    const query = getQuery(event)
    const format = typeof query.format === 'string' ? query.format.trim().toLowerCase() : ''
    const rawIds = query.ids
    const parsedIds =
      typeof rawIds === 'string'
        ? rawIds
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : Array.isArray(rawIds)
          ? rawIds.flatMap((v) =>
              typeof v === 'string'
                ? v
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean)
                : [],
            )
          : undefined
    const ids = parsedIds && parsedIds.length > 0 ? [...new Set(parsedIds)] : undefined

    setResponseHeader(event, 'Cache-Control', 'private, no-store')
    setResponseHeader(event, 'X-Content-Type-Options', 'nosniff')

    if (entity === 'courses' && format === 'zip') {
      const zipBytes = exportCoursesAsZip(actor, undefined, ids)
      setResponseHeader(event, 'Content-Type', 'application/zip')
      setResponseHeader(
        event,
        'Content-Disposition',
        'attachment; filename="luminovia-courses.zip"',
      )
      return zipBytes
    }

    const payload = exportEntityData(actor, entity, undefined, ids)
    setResponseHeader(event, 'Content-Type', 'application/json; charset=utf-8')
    setResponseHeader(
      event,
      'Content-Disposition',
      `attachment; filename="luminovia-${entity}.json"`,
    )
    return JSON.stringify(payload, null, 2)
  } catch (error) {
    handleApiError(error)
  }
})
