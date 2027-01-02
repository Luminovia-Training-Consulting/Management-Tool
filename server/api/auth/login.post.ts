import { loginSchema } from '../../../shared/schemas/auth'
import { findUserForLogin } from '../../dao/users.dao'
import {
  assertMaxContentLength,
  assertRateLimit,
  buildSessionUserPayload,
  clearRateLimit,
  getRateLimitClientIp,
  handleApiError,
  parseWithSchema,
  recordRateLimitFailure,
  sessionConfigFor,
} from '../../utils/api'

const DUMMY_HASH_PROMISE = Bun.password.hash('luminovia-timing-guard-placeholder', {
  algorithm: 'argon2id',
})
const LOGIN_IP_WINDOW_MS = 60_000
const LOGIN_IP_MAX_FAILURES = 25
const LOGIN_ACCT_WINDOW_MS = 5 * 60_000
const LOGIN_ACCT_MAX_FAILURES = 12

export default defineEventHandler(async (event) => {
  try {
    assertMaxContentLength(event, 16 * 1024)
    const clientIp = getRateLimitClientIp(event)
    const ipKey = `login-ip:${clientIp}`
    assertRateLimit(ipKey, LOGIN_IP_MAX_FAILURES, LOGIN_IP_WINDOW_MS)

    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(loginSchema, rawBody)
    const acctKey = `login-acct:${input.email.toLowerCase()}`
    assertRateLimit(acctKey, LOGIN_ACCT_MAX_FAILURES, LOGIN_ACCT_WINDOW_MS)

    const record = findUserForLogin(input.email)
    if (!record) {
      await Bun.password.verify(input.password, await DUMMY_HASH_PROMISE).catch(() => false)
      recordRateLimitFailure(ipKey, LOGIN_IP_WINDOW_MS)
      recordRateLimitFailure(acctKey, LOGIN_ACCT_WINDOW_MS)
      throw createError({
        statusCode: 401,
        statusMessage: 'Invalid email or password',
        data: { code: 'INVALID_CREDENTIALS' },
      })
    }

    const passwordValid = await Bun.password.verify(input.password, record.passwordHash)
    if (!passwordValid) {
      recordRateLimitFailure(ipKey, LOGIN_IP_WINDOW_MS)
      recordRateLimitFailure(acctKey, LOGIN_ACCT_WINDOW_MS)
      throw createError({
        statusCode: 401,
        statusMessage: 'Invalid email or password',
        data: { code: 'INVALID_CREDENTIALS' },
      })
    }
    clearRateLimit(ipKey)
    clearRateLimit(acctKey)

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
