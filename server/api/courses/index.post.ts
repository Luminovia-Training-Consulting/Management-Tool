import { createCourseSchema } from '../../../shared/schemas/courses'
import { createCourse } from '../../dao/courses.dao'
import { handleApiError, parseWithSchema, requireActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(createCourseSchema, rawBody)
    const created = createCourse(actor, input)
    setResponseStatus(event, 201)
    return created
  } catch (error) {
    handleApiError(error)
  }
})
