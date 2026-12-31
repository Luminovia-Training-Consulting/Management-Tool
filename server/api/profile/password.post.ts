import { changeOwnPasswordSchema } from '../../../shared/schemas/settings'
import { DaoError } from '../../dao/audit.dao'
import { changeOwnPassword, findUserForLogin } from '../../dao/users.dao'
import { handleApiError, parseWithSchema, requireActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(changeOwnPasswordSchema, rawBody)

    const record = findUserForLogin(actor.email)
    if (!record) {
      throw new DaoError(404, 'USER_NOT_FOUND', 'Benutzer wurde nicht gefunden.')
    }

    const valid = await Bun.password.verify(input.currentPassword, record.passwordHash)
    if (!valid) {
      throw new DaoError(
        401,
        'INVALID_CURRENT_PASSWORD',
        'Das aktuelle Passwort ist nicht korrekt.',
      )
    }

    // Hash password outside SQLite transaction (AGENTS.md invariant #3).
    const newPasswordHash = await Bun.password.hash(input.newPassword, { algorithm: 'argon2id' })
    const { sessionVersion } = changeOwnPassword(actor, newPasswordHash)

    const currentSession = await getUserSession(event)
    await setUserSession(event, {
      user: {
        id: record.id,
        email: record.email,
        name: record.name,
        role: record.role,
        companyId: record.companyId,
        bio: record.bio,
        avatarFileId: record.avatarFileId,
        sessionVersion,
      },
      loggedInAt: currentSession.loggedInAt ?? new Date().toISOString(),
    })

    return { ok: true, sessionVersion }
  } catch (error) {
    handleApiError(error)
  }
})
