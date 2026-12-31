import { DaoError } from '../../dao/audit.dao'
import { getPublicInviteUser } from '../../dao/user-onboarding.dao'
import { handleApiError } from '../../utils/api'
import { peekInviteToken } from '../../utils/invite-tokens'

export default defineEventHandler((event) => {
  try {
    const query = getQuery(event)
    const token = typeof query.token === 'string' ? query.token.trim() : ''
    if (!token) {
      throw new DaoError(
        410,
        'INVITE_EXPIRED',
        'Dieser Einladungslink ist ungültig oder abgelaufen.',
      )
    }

    const entry = peekInviteToken(token)
    if (!entry) {
      throw new DaoError(
        410,
        'INVITE_EXPIRED',
        'Dieser Einladungslink ist ungültig oder abgelaufen.',
      )
    }

    const user = getPublicInviteUser(entry.userId)
    if (!user) {
      throw new DaoError(
        410,
        'INVITE_EXPIRED',
        'Das zugehörige Konto ist nicht mehr aktiv oder wurde entfernt.',
      )
    }

    return {
      valid: true,
      user,
      expiresAt: new Date(entry.expiresAt).toISOString(),
    }
  } catch (error) {
    handleApiError(error)
  }
})
