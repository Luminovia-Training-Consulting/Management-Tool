import { updateLecturerPayoutSchema } from '../../../../shared/schemas/auth'
import { updateLecturerPayout } from '../../../dao/lecturers.dao'
import { getUserProfile } from '../../../dao/users.dao'
import {
  buildSessionUserPayload,
  handleApiError,
  parseWithSchema,
  requireManagementActor,
  requireRouteParam,
  sessionConfigFor,
} from '../../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireManagementActor(event)
    const id = requireRouteParam(event, 'id')
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(updateLecturerPayoutSchema, rawBody)
    const updated = updateLecturerPayout(actor, id, input)
    if (id === actor.id) {
      const currentSession = await getUserSession(event)
      const freshUser = getUserProfile(actor).user
      const rememberMe = currentSession.rememberMe !== false
      const nowIso = new Date().toISOString()
      await replaceUserSession(
        event,
        {
          user: buildSessionUserPayload(freshUser),
          loggedInAt: currentSession.loggedInAt ?? nowIso,
          refreshedAt: nowIso,
          rememberMe,
        },
        sessionConfigFor(rememberMe),
      )
    }
    return updated
  } catch (error) {
    handleApiError(error)
  }
})
