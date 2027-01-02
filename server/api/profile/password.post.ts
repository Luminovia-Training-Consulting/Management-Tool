import { changeOwnPasswordSchema } from '../../../shared/schemas/settings'
import { DaoError } from '../../dao/audit.dao'
import { changeOwnPassword } from '../../dao/user-onboarding.dao'
import { findUserForLogin } from '../../dao/users.dao'
import {
  assertRateLimit,
  buildSessionUserPayload,
  clearRateLimit,
  handleApiError,
  parseWithSchema,
  recordRateLimitFailure,
  requireActor,
  sessionConfigFor,
} from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const rateKey = `pwd-change:${actor.id}`
    assertRateLimit(rateKey, 8, 10 * 60 * 1000)

    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(changeOwnPasswordSchema, rawBody)

    const record = findUserForLogin(actor.email)
    if (!record) {
      throw new DaoError(404, 'USER_NOT_FOUND', 'Benutzer wurde nicht gefunden.')
    }

    const valid = await Bun.password.verify(input.currentPassword, record.passwordHash)
    if (!valid) {
      recordRateLimitFailure(rateKey)
      throw new DaoError(
        401,
        'INVALID_CURRENT_PASSWORD',
        'Das aktuelle Passwort ist nicht korrekt.',
      )
    }

    // Hash password outside SQLite transaction (AGENTS.md invariant #3).
    const newPasswordHash = await Bun.password.hash(input.newPassword, { algorithm: 'argon2id' })
    const { sessionVersion } = changeOwnPassword(actor, newPasswordHash)
    clearRateLimit(rateKey)

    const currentSession = await getUserSession(event)
    const rememberMe = currentSession.rememberMe !== false
    const nowIso = new Date().toISOString()
    await replaceUserSession(
      event,
      {
        user: buildSessionUserPayload({
          ...record,
          sessionVersion,
        }),
        loggedInAt: currentSession.loggedInAt ?? nowIso,
        refreshedAt: nowIso,
        rememberMe,
      },
      sessionConfigFor(rememberMe),
    )
    delete (event.context as { _verifiedSessionUser?: unknown })._verifiedSessionUser

    return { ok: true, sessionVersion }
  } catch (error) {
    handleApiError(error)
  }
})
