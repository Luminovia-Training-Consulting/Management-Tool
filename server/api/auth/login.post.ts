import { loginSchema } from '../../../shared/schemas/auth'
import { findUserForLogin } from '../../dao/users.dao'
import {
  buildSessionUserPayload,
  handleApiError,
  parseWithSchema,
  sessionConfigFor,
} from '../../utils/api'

const DUMMY_HASH_PROMISE = Bun.password.hash('luminovia-timing-guard-placeholder', {
  algorithm: 'argon2id',
})
const LOGIN_FAIL_WINDOW_MS = 60_000
const LOGIN_MAX_FAILURES = 30
const failedLoginsByIp = new Map<string, { count: number; resetAt: number }>()

function checkLoginRateLimit(ip: string): void {
  const now = Date.now()
  const entry = failedLoginsByIp.get(ip)
  if (!entry || entry.resetAt <= now) {
    if (entry) failedLoginsByIp.delete(ip)
    return
  }
  if (entry.count >= LOGIN_MAX_FAILURES) {
    throw createError({
      statusCode: 429,
      statusMessage: 'Too many failed login attempts. Please wait a minute.',
      data: { code: 'RATE_LIMITED' },
    })
  }
}

function recordLoginFailure(ip: string): void {
  const now = Date.now()
  const entry = failedLoginsByIp.get(ip)
  if (!entry || entry.resetAt <= now) {
    if (failedLoginsByIp.size > 5000) failedLoginsByIp.clear()
    failedLoginsByIp.set(ip, { count: 1, resetAt: now + LOGIN_FAIL_WINDOW_MS })
    return
  }
  entry.count += 1
}

export default defineEventHandler(async (event) => {
  try {
    const clientIp = getRequestIP(event, { xForwardedFor: true }) || 'unknown'
    checkLoginRateLimit(clientIp)
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(loginSchema, rawBody)

    const record = findUserForLogin(input.email)
    if (!record) {
      await Bun.password.verify(input.password, await DUMMY_HASH_PROMISE).catch(() => false)
      recordLoginFailure(clientIp)
      throw createError({
        statusCode: 401,
        statusMessage: 'Invalid email or password',
        data: { code: 'INVALID_CREDENTIALS' },
      })
    }

    const passwordValid = await Bun.password.verify(input.password, record.passwordHash)
    if (!passwordValid) {
      recordLoginFailure(clientIp)
      throw createError({
        statusCode: 401,
        statusMessage: 'Invalid email or password',
        data: { code: 'INVALID_CREDENTIALS' },
      })
    }
    failedLoginsByIp.delete(clientIp)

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
