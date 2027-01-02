import { randomBytes } from 'node:crypto'
import { createUserSchema } from '../../../shared/schemas/auth'
import { getDefaultOnboardingPassword } from '../../dao/settings.dao'
import { enqueueInviteEmail } from '../../dao/user-onboarding.dao'
import { createUser, isCompanyIdActive } from '../../dao/users.dao'
import {
  handleApiError,
  parseWithSchema,
  requireManagementActor,
  resolvePublicAppBaseUrl,
} from '../../utils/api'
import { issueInviteToken, revokeInviteTokensForUsers } from '../../utils/invite-tokens'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireManagementActor(event)
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(createUserSchema, rawBody)

    const hasExplicitPassword = Boolean(input.password && input.password.length >= 8)
    const usedDefaultPassword = !hasExplicitPassword && Boolean(input.useDefaultPassword)
    const rawPassword = hasExplicitPassword
      ? input.password!
      : usedDefaultPassword
        ? getDefaultOnboardingPassword() || 'Luminovia-Start2027!'
        : randomBytes(32).toString('base64url')

    // Hash password outside SQLite transaction (AGENTS.md invariant #3).
    const passwordHash = await Bun.password.hash(rawPassword, { algorithm: 'argon2id' })
    const created = createUser(actor, input, passwordHash)

    let inviteUrl: string | undefined
    let inviteExpiresAt: string | undefined
    if (
      (input.sendInvite || !hasExplicitPassword) &&
      (created.role !== 'company' || isCompanyIdActive(created.companyId))
    ) {
      const entry = issueInviteToken(created.id, created.email, created.name)
      const baseUrl = resolvePublicAppBaseUrl()
      inviteUrl = `${baseUrl}/activate?token=${entry.token}`
      inviteExpiresAt = new Date(entry.expiresAt).toISOString()
      try {
        enqueueInviteEmail(actor, created.id, inviteUrl, hasExplicitPassword || usedDefaultPassword)
      } catch (err) {
        revokeInviteTokensForUsers([created.id])
        throw err
      }
    }

    setResponseStatus(event, 201)
    return {
      ...created,
      ...(inviteUrl ? { inviteUrl, inviteExpiresAt } : {}),
    }
  } catch (error) {
    handleApiError(error)
  }
})
