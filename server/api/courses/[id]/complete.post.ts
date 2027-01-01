import { completeCourseSchema } from '../../../../shared/schemas/courses'
import { completeCourse } from '../../../dao/courses.dao'
import {
  handleApiError,
  parseWithSchema,
  requireActor,
  requireRouteParam,
} from '../../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    const rawBody = await readBody(event).catch(() => ({}))
    const input = parseWithSchema(completeCourseSchema, rawBody ?? {})
    return completeCourse(actor, id, input)
  } catch (error) {
    handleApiError(error)
  }
})
