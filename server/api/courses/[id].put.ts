import { updateCourseSchema } from '../../../shared/schemas/courses'
import { updateCourse } from '../../dao/courses.dao'
import { handleApiError, parseWithSchema, requireActor, requireRouteParam } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(updateCourseSchema, rawBody)
    return updateCourse(actor, id, input)
  } catch (error) {
    handleApiError(error)
  }
})
