import { applyCourseSchema } from '../../../../shared/schemas/courses'
import { applyForCourse } from '../../../dao/courses.dao'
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
    const input = parseWithSchema(applyCourseSchema, rawBody ?? {})
    return applyForCourse(actor, id, input)
  } catch (error) {
    handleApiError(error)
  }
})
