import { enqueueInviteEmail, getInviteTargetUser } from '../../../dao/user-onboarding.dao'
import {
  handleApiError,
  requireManagementActor,
  requireRouteParam,
  resolvePublicAppBaseUrl,
} from '../../../utils/api'
import { issueInviteToken } from '../../../utils/invite-tokens'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireManagementActor(event)
    const id = requireRouteParam(event, 'id')
    const target = getInviteTargetUser(actor, id)
    const entry = issueInviteToken(target.id, target.email, target.name)
    const baseUrl = resolvePublicAppBaseUrl()
    const inviteUrl = `${baseUrl}/activate?token=${entry.token}`
    const expiresAt = new Date(entry.expiresAt).toISOString()
    enqueueInviteEmail(actor, target.id, inviteUrl, false)
    return { inviteUrl, expiresAt }
  } catch (error) {
    handleApiError(error)
  }
})
