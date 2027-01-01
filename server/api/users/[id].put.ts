import { updateUserByAdmin } from '../../dao/users.dao'
import { updateAdminUserSchema } from '../../../shared/schemas/auth'
import {
  buildSessionUserPayload,
  handleApiError,
  parseWithSchema,
  requireManagementActor,
  requireRouteParam,
  sessionConfigFor,
} from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireManagementActor(event)
    const id = requireRouteParam(event, 'id')
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(updateAdminUserSchema, rawBody)
    const passwordHash = input.password
      ? await Bun.password.hash(input.password, { algorithm: 'argon2id' })
      : undefined
    const updated = updateUserByAdmin(actor, id, input, passwordHash)
    if (id === actor.id) {
      const currentSession = await getUserSession(event)
      const rememberMe = currentSession.rememberMe !== false
      const nowIso = new Date().toISOString()
      await replaceUserSession(
        event,
        {
          user: buildSessionUserPayload(updated),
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
