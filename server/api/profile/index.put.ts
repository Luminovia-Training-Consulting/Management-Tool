import { updateCompanySchema, updateLecturerProfileSchema } from '../../../shared/schemas/auth'
import { listFiles } from '../../dao/files.dao'
import { getUserProfile, updateCompany, updateLecturerProfile } from '../../dao/users.dao'
import { handleApiError, parseWithSchema, requireActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const rawBody = await readBody(event).catch(() => ({}))

    if (actor.role === 'lecturer') {
      const input = parseWithSchema(updateLecturerProfileSchema, rawBody)
      updateLecturerProfile(actor, input)
      const profile = getUserProfile(actor)
      const files = listFiles(actor, { ownerUserId: actor.id })
      return { ...profile, files }
    }

    if (actor.role === 'company') {
      if (!actor.companyId) {
        throw createError({
          statusCode: 400,
          statusMessage: 'Company account is not linked to a company',
        })
      }
      const input = parseWithSchema(updateCompanySchema, rawBody)
      updateCompany(actor, actor.companyId, input)
      const profile = getUserProfile(actor)
      return { ...profile, files: [] }
    }

    // Admin profile updates are a clean no-op returning current profile.
    const profile = getUserProfile(actor)
    const files = listFiles(actor, { ownerUserId: actor.id })
    return { ...profile, files }
  } catch (error) {
    handleApiError(error)
  }
})
