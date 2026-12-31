import { loginSchema } from '../../../shared/schemas/auth'
import { findUserForLogin } from '../../dao/users.dao'
import { handleApiError, parseWithSchema } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(loginSchema, rawBody)

    const record = findUserForLogin(input.email)
    if (!record) {
      throw createError({
        statusCode: 401,
        statusMessage: 'Invalid email or password',
      })
    }

    const passwordValid = await Bun.password.verify(input.password, record.passwordHash)
    if (!passwordValid) {
      throw createError({
        statusCode: 401,
        statusMessage: 'Invalid email or password',
      })
    }

    if (!record.isActive || !record.companyIsActive) {
      throw createError({
        statusCode: 403,
        statusMessage: 'Account is locked',
        data: { code: 'ACCOUNT_LOCKED' },
      })
    }

    const user = {
      id: record.id,
      email: record.email,
      name: record.name,
      role: record.role,
      companyId: record.companyId,
      isLecturer: Boolean(record.isLecturer),
      canBookCourses: Boolean(record.canBookCourses),
      bio: record.bio,
      avatarFileId: record.avatarFileId,
      sessionVersion: record.sessionVersion,
    }

    await setUserSession(event, {
      user,
      loggedInAt: new Date().toISOString(),
    })

    return { user }
  } catch (error) {
    handleApiError(error)
  }
})
