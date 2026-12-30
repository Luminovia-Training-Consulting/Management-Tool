import { loginSchema } from '../../../shared/schemas/auth'
import { findUserForLogin } from '../../dao/users.dao'
import { handleApiError, parseWithSchema } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(loginSchema, rawBody)

    const record = findUserForLogin(input.email)
    if (!record || !record.isActive) {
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

    const user = {
      id: record.id,
      email: record.email,
      name: record.name,
      role: record.role,
      companyId: record.companyId,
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
