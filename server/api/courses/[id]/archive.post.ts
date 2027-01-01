import { archiveCourseSchema } from '../../../../shared/schemas/courses'
import { archiveCourse } from '../../../dao/courses.dao'
import {
  handleApiError,
  parseWithSchema,
  requireManagementActor,
  requireRouteParam,
} from '../../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireManagementActor(event)
    const id = requireRouteParam(event, 'id')
    const rawBody = await readBody(event).catch(() => ({}))
    const input = parseWithSchema(archiveCourseSchema, rawBody ?? {})
    return archiveCourse(actor, id, input)
  } catch (error) {
    handleApiError(error)
  }
})
