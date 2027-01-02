import { getInviteTargetUser, issueAndEnqueueUserInvite } from '../../../dao/user-onboarding.dao'
import {
  assertRateLimit,
  handleApiError,
  recordRateLimitFailure,
  requireManagementActor,
  requireRouteParam,
  resolvePublicAppBaseUrl,
} from '../../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireManagementActor(event)
    const rateKey = `user-invite:${actor.id}`
    assertRateLimit(rateKey, 15, 60_000)
    recordRateLimitFailure(rateKey, 60_000)
    const id = requireRouteParam(event, 'id')
    const target = getInviteTargetUser(actor, id)
    return issueAndEnqueueUserInvite(actor, target, resolvePublicAppBaseUrl(), false)
  } catch (error) {
    handleApiError(error)
  }
})
