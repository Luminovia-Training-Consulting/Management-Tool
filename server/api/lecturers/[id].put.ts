import { updateLecturerProfileSchema } from '../../../shared/schemas/auth'
import { updateLecturerProfile } from '../../dao/lecturers.dao'
import { getUserProfile } from '../../dao/users.dao'
import {
  handleApiError,
  parseWithSchema,
  refreshCurrentActorSession,
  requireManagementActor,
  requireRouteParam,
} from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireManagementActor(event)
    const id = requireRouteParam(event, 'id')
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(updateLecturerProfileSchema, rawBody)
    const updated = updateLecturerProfile(actor, input, id)
    if (id === actor.id) {
      await refreshCurrentActorSession(event, getUserProfile(actor).user)
    }
    return updated
  } catch (error) {
    handleApiError(error)
  }
})
