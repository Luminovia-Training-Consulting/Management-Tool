import { rejectLecturerSchema } from '../../../../shared/schemas/courses'
import { rejectLecturerFromCourse } from '../../../dao/courses.dao'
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
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(rejectLecturerSchema, rawBody)
    return rejectLecturerFromCourse(actor, id, input)
  } catch (error) {
    handleApiError(error)
  }
})
