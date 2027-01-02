import { verifySessionUser } from '../dao/users.dao'
import type { VerifiedSessionUser } from '../dao/users.dao'
import { buildSessionUserPayload, isShortSessionExpired, resealSessionIfNeeded } from '../utils/api'
import type { SessionStateLike } from '../utils/api'

export default defineNitroPlugin(() => {
  sessionHooks.hook('fetch', async (session, event) => {
    if (!session.user) {
      return
    }

    const invalidateSession = async () => {
      if (event) {
        delete (event.context as { _verifiedSessionUser?: VerifiedSessionUser })
          ._verifiedSessionUser
        await clearUserSession(event)
      }
      Reflect.deleteProperty(session, 'user')
    }

    if (isShortSessionExpired(session as SessionStateLike)) {
      await invalidateSession()
      return
    }

    const verified = verifySessionUser(session.user.id, session.user.sessionVersion)
    if (!verified) {
      await invalidateSession()
      return
    }

    if (event) {
      await resealSessionIfNeeded(event, session as SessionStateLike, verified)
      ;(event.context as { _verifiedSessionUser?: VerifiedSessionUser })._verifiedSessionUser =
        verified
    }
    session.user = buildSessionUserPayload(verified)
  })
})
