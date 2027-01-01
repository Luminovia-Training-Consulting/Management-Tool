import { cancelCourseSchema } from '../../../../shared/schemas/courses'
import { cancelCourseByLecturer } from '../../../dao/courses.dao'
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
    const input = parseWithSchema(cancelCourseSchema.optional(), rawBody ?? {})
    return cancelCourseByLecturer(actor, id, input?.reason ?? '')
  } catch (error) {
    handleApiError(error)
  }
})
