import { activateAccountSchema } from '../../../shared/schemas/settings'
import { DaoError } from '../../dao/audit.dao'
import { activateUserWithPassword, getPublicInviteUser } from '../../dao/users.dao'
import { handleApiError, parseWithSchema } from '../../utils/api'
import { consumeInviteToken, peekInviteToken } from '../../utils/invite-tokens'

export default defineEventHandler(async (event) => {
  try {
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(activateAccountSchema, rawBody)

    const preview = peekInviteToken(input.token)
    if (!preview) {
      throw new DaoError(
        410,
        'INVITE_EXPIRED',
        'Dieser Einladungslink ist ungültig oder abgelaufen.',
      )
    }

    const publicUser = getPublicInviteUser(preview.userId)
    if (!publicUser) {
      throw new DaoError(
        410,
        'INVITE_EXPIRED',
        'Das zugehörige Konto ist nicht mehr aktiv oder wurde entfernt.',
      )
    }

    // Hash password outside SQLite transaction (AGENTS.md invariant #3).
    const passwordHash = await Bun.password.hash(input.password, { algorithm: 'argon2id' })

    const consumed = consumeInviteToken(input.token)
    if (!consumed) {
      throw new DaoError(
        410,
        'INVITE_EXPIRED',
        'Dieser Einladungslink wurde bereits verwendet oder ist abgelaufen.',
      )
    }

    const user = activateUserWithPassword(consumed.userId, passwordHash, input.name)
    await setUserSession(event, {
      user,
      loggedInAt: new Date().toISOString(),
    })

    return { ok: true, user }
  } catch (error) {
    handleApiError(error)
  }
})
