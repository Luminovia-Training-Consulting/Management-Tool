import { activateAccountSchema } from '../../../shared/schemas/settings'
import { DaoError } from '../../dao/audit.dao'
import { activateUserWithPassword, getPublicInviteUser } from '../../dao/user-onboarding.dao'
import {
  assertRateLimit,
  establishUserSession,
  getRateLimitClientIp,
  handleApiError,
  parseWithSchema,
  recordRateLimitFailure,
} from '../../utils/api'
import {
  consumeInviteToken,
  isInviteEntryRevoked,
  restoreInviteToken,
} from '../../utils/invite-tokens'

export default defineEventHandler(async (event) => {
  try {
    const rateKey = `activate-post:${getRateLimitClientIp(event)}`
    assertRateLimit(rateKey, 15, 10 * 60 * 1000)

    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(activateAccountSchema, rawBody)

    const consumed = consumeInviteToken(input.token)
    if (!consumed) {
      recordRateLimitFailure(rateKey)
      throw new DaoError(
        410,
        'INVITE_EXPIRED',
        'Dieser Einladungslink ist ungültig oder abgelaufen.',
      )
    }

    const publicUser = getPublicInviteUser(consumed.userId, undefined, {
      expectedEmail: consumed.email,
      isRevoked: () => isInviteEntryRevoked(consumed),
    })
    if (!publicUser) {
      recordRateLimitFailure(rateKey)
      throw new DaoError(
        410,
        'INVITE_EXPIRED',
        'Das zugehörige Konto ist nicht mehr aktiv oder wurde entfernt.',
      )
    }

    // Hash password outside SQLite transaction (AGENTS.md invariant #3).
    const passwordHash = await Bun.password.hash(input.password, { algorithm: 'argon2id' })

    let activatedUser
    try {
      activatedUser = activateUserWithPassword(
        consumed.userId,
        passwordHash,
        input.name,
        undefined,
        {
          expectedEmail: consumed.email,
          isRevoked: () => isInviteEntryRevoked(consumed),
        },
      )
    } catch (error) {
      if (!(error instanceof DaoError) || error.statusCode >= 500) {
        restoreInviteToken(consumed)
      }
      throw error
    }

    const user = await establishUserSession(event, activatedUser, true)
    return { ok: true, user }
  } catch (error) {
    handleApiError(error)
  }
})
