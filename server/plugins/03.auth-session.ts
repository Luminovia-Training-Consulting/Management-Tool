import { verifySessionUser } from '../dao/users.dao'
import type { VerifiedSessionUser } from '../dao/users.dao'
import { buildSessionUserPayload, isShortSessionExpired, resealSessionIfNeeded } from '../utils/api'
import type { SessionStateLike } from '../utils/api'

export default defineNitroPlugin(() => {
  sessionHooks.hook('fetch', async (session, event) => {
    if (!session.user) {
      return
    }

    if (isShortSessionExpired(session as SessionStateLike)) {
      if (event) {
        delete (event.context as { _verifiedSessionUser?: VerifiedSessionUser })
          ._verifiedSessionUser
        await clearUserSession(event)
      }
      Reflect.deleteProperty(session, 'user')
      return
    }

    const verified = verifySessionUser(session.user.id, session.user.sessionVersion)
    if (!verified) {
      if (event) {
        delete (event.context as { _verifiedSessionUser?: VerifiedSessionUser })
          ._verifiedSessionUser
        await clearUserSession(event)
      }
      Reflect.deleteProperty(session, 'user')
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
