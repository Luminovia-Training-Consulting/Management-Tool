import { exportEntitySchema } from '../../../shared/schemas/import-export'
import { exportCoursesAsZip, exportEntityData } from '../../dao/import-export.dao'
import { handleApiError, parseWithSchema, requireActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const entity = parseWithSchema(exportEntitySchema, getRouterParam(event, 'entity'))
    const query = getQuery(event)
    const format = typeof query.format === 'string' ? query.format.trim().toLowerCase() : ''

    if (entity === 'courses' && format === 'zip') {
      const zipBytes = exportCoursesAsZip(actor)
      setResponseHeader(event, 'Content-Type', 'application/zip')
      setResponseHeader(event, 'X-Content-Type-Options', 'nosniff')
      setResponseHeader(
        event,
        'Content-Disposition',
        'attachment; filename="luminovia-courses.zip"',
      )
      return zipBytes
    }

    const payload = exportEntityData(actor, entity)
    setResponseHeader(event, 'Content-Type', 'application/json; charset=utf-8')
    setResponseHeader(event, 'X-Content-Type-Options', 'nosniff')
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
