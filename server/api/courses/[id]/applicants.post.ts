import { resolveCourseApplicantSchema } from '../../../../shared/schemas/courses'
import { resolveCourseApplicant } from '../../../dao/courses.dao'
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
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(resolveCourseApplicantSchema, rawBody)
    return resolveCourseApplicant(actor, id, input)
  } catch (error) {
    handleApiError(error)
  }
})
