import { verifySessionUser } from '../dao/users.dao'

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
      throw createError({
        statusCode: 401,
        statusMessage: 'Session expired or revoked',
      })
    }

    session.user = {
      ...verified,
      isLecturer: Boolean(verified.isLecturer),
      canBookCourses: Boolean(verified.canBookCourses),
    }
  })
})
