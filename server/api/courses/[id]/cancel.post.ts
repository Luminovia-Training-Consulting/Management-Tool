import { z } from 'zod'
import { cancelCourseByLecturer } from '../../../dao/courses.dao'
import {
  handleApiError,
  parseWithSchema,
  requireActor,
  requireRouteParam,
} from '../../../utils/api'

const cancelCourseSchema = z
  .object({
    reason: z.string().trim().max(500).optional(),
  })
  .optional()

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(cancelCourseSchema, rawBody)
    return cancelCourseByLecturer(actor, id, input?.reason ?? '')
  } catch (error) {
    handleApiError(error)
  }
})
