import { updateLecturerProfileSchema } from '../../../shared/schemas/auth'
import { updateLecturerProfile } from '../../dao/lecturers.dao'
import {
  handleApiError,
  parseWithSchema,
  requireAdminActor,
  requireRouteParam,
} from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireAdminActor(event)
    const id = requireRouteParam(event, 'id')
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(updateLecturerProfileSchema, rawBody)
    return updateLecturerProfile(actor, input, id)
  } catch (error) {
    handleApiError(error)
  }
})
