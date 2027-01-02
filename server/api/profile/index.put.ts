import { isLecturerRole } from '../../../shared/schemas/common'
import {
  updateBasicProfileSchema,
  updateCompanySchema,
  updateLecturerProfileSchema,
} from '../../../shared/schemas/auth'
import { updateCompany } from '../../dao/companies.dao'
import { listFiles } from '../../dao/files.dao'
import { updateLecturerProfile } from '../../dao/lecturers.dao'
import { getUserProfile, updateOwnBasicProfile } from '../../dao/users.dao'
import {
  buildSessionUserPayload,
  handleApiError,
  parseWithSchema,
  requireActor,
  sessionConfigFor,
} from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const rawBody = await readBody(event).catch(() => ({}))
    const bodyObj =
      rawBody && typeof rawBody === 'object' ? (rawBody as Record<string, unknown>) : {}

    const hasLecturerFields =
      'headline' in bodyObj ||
      'bio' in bodyObj ||
      'skills' in bodyObj ||
      'qualificationsText' in bodyObj ||
      'phone' in bodyObj ||
      'city' in bodyObj ||
      'website' in bodyObj

    if (isLecturerRole(actor.role) || (actor.isLecturer && hasLecturerFields)) {
      const input = parseWithSchema(updateLecturerProfileSchema, bodyObj)
      updateLecturerProfile(actor, input)
    } else if (actor.role === 'company') {
      if (!actor.companyId) {
        throw createError({
          statusCode: 400,
          statusMessage: 'Company account is not linked to a company',
        })
      }
      const companyInput = parseWithSchema(updateCompanySchema, bodyObj)
      if (Object.keys(companyInput).length > 0) {
        updateCompany(actor, actor.companyId, companyInput)
      }
      const userPatch: { name?: unknown; bio?: unknown } = {}
      if (bodyObj.userName !== undefined) userPatch.name = bodyObj.userName
      if (bodyObj.userBio !== undefined) userPatch.bio = bodyObj.userBio
      if (userPatch.name !== undefined || userPatch.bio !== undefined) {
        const basic = parseWithSchema(updateBasicProfileSchema, userPatch)
        updateOwnBasicProfile(actor, basic)
      }
    } else {
      const basic = parseWithSchema(updateBasicProfileSchema, bodyObj)
      if (basic.name !== undefined || basic.bio !== undefined) {
        updateOwnBasicProfile(actor, basic)
      }
    }

    const profile = getUserProfile(actor)
    const currentSession = await getUserSession(event)
    if (currentSession.user) {
      const rememberMe = currentSession.rememberMe !== false
      const nowIso = new Date().toISOString()
      await replaceUserSession(
        event,
        {
          user: buildSessionUserPayload(profile.user),
          loggedInAt: currentSession.loggedInAt ?? nowIso,
          refreshedAt: nowIso,
          rememberMe,
        },
        sessionConfigFor(rememberMe),
      )
    }

    const files = listFiles(actor, { ownerUserId: actor.id }).filter((f) => f.category !== 'avatar')
    return { ...profile, files }
  } catch (error) {
    handleApiError(error)
  }
})
