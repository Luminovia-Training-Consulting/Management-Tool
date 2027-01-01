import { bulkPublishCoursesSchema, updateCourseSchema } from '../../../shared/schemas/courses'
import { publishDraftCoursesBulk, updateCourse } from '../../dao/courses.dao'
import { handleApiError, parseWithSchema, requireActor, requireRouteParam } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    const rawBody = await readBody(event).catch(() => undefined)
    if (id === 'bulk') {
      const input = parseWithSchema(bulkPublishCoursesSchema, rawBody)
      return publishDraftCoursesBulk(actor, input.ids)
    }
    const input = parseWithSchema(updateCourseSchema, rawBody)
    return updateCourse(actor, id, input)
  } catch (error) {
    handleApiError(error)
  }
})
