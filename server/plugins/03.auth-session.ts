import { verifySessionUser } from '../dao/users.dao'
import { buildSessionUserPayload, sessionConfigFor, shouldResealSession } from '../utils/api'
import type { SessionStateLike } from '../utils/api'

export default defineNitroPlugin(() => {
  sessionHooks.hook('fetch', async (session, event) => {
    if (!session.user) {
      return
    }

    const verified = verifySessionUser(session.user.id, session.user.sessionVersion)
    if (!verified) {
      if (event) {
        await clearUserSession(event)
      }
      Reflect.deleteProperty(session, 'user')
      return
    }

    const sessionState = session as SessionStateLike
    const freshUser = buildSessionUserPayload(verified)
    const needsReseal = shouldResealSession(sessionState, verified)

    session.user = freshUser

    if (event && needsReseal) {
      const nowIso = new Date().toISOString()
      const rememberMe = sessionState.rememberMe !== false
      // refreshedAt/rememberMe extend UserSession beyond the base #auth-utils declaration.
      await setUserSession(
        event,
        {
          user: freshUser,
          loggedInAt: sessionState.loggedInAt || nowIso,
          refreshedAt: nowIso,
          rememberMe,
        } as Parameters<typeof setUserSession>[1],
        sessionConfigFor(rememberMe),
      )
    }
  })
})
