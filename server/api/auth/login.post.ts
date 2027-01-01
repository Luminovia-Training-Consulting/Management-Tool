import { loginSchema } from '../../../shared/schemas/auth'
import { findUserForLogin } from '../../dao/users.dao'
import {
  buildSessionUserPayload,
  handleApiError,
  parseWithSchema,
  sessionConfigFor,
} from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(loginSchema, rawBody)

    const record = findUserForLogin(input.email)
    if (!record) {
      throw createError({
        statusCode: 401,
        statusMessage: 'Invalid email or password',
        data: { code: 'INVALID_CREDENTIALS' },
      })
    }

    const passwordValid = await Bun.password.verify(input.password, record.passwordHash)
    if (!passwordValid) {
      throw createError({
        statusCode: 401,
        statusMessage: 'Invalid email or password',
        data: { code: 'INVALID_CREDENTIALS' },
      })
    }

    if (!record.isActive || !record.companyIsActive) {
      throw createError({
        statusCode: 403,
        statusMessage: 'Account is locked',
        data: { code: 'ACCOUNT_LOCKED' },
      })
    }

    const user = buildSessionUserPayload(record)
    const nowIso = new Date().toISOString()
    const rememberMe = input.rememberMe !== false

    await replaceUserSession(
      event,
      {
        user,
        loggedInAt: nowIso,
        refreshedAt: nowIso,
        rememberMe,
      } as Parameters<typeof replaceUserSession>[1],
      sessionConfigFor(rememberMe),
    )

    return { user }
  } catch (error) {
    handleApiError(error)
  }
})
