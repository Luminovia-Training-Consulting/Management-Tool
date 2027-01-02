import { updateLecturerPayoutSchema } from '../../../../shared/schemas/auth'
import { updateLecturerPayout } from '../../../dao/lecturers.dao'
import { getUserProfile } from '../../../dao/users.dao'
import {
  handleApiError,
  parseWithSchema,
  refreshCurrentActorSession,
  requireManagementActor,
  requireRouteParam,
} from '../../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireManagementActor(event)
    const id = requireRouteParam(event, 'id')
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(updateLecturerPayoutSchema, rawBody)
    const updated = updateLecturerPayout(actor, id, input)
    if (id === actor.id) {
      await refreshCurrentActorSession(event, getUserProfile(actor).user)
    }
    return updated
  } catch (error) {
    handleApiError(error)
  }
})
