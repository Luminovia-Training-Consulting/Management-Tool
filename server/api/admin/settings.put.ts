import { updateSystemSettingsSchema } from '../../../shared/schemas/settings'
import { updateSystemSettings } from '../../dao/settings.dao'
import { handleApiError, parseWithSchema, requireAdminActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireAdminActor(event)
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(updateSystemSettingsSchema, rawBody)
    return updateSystemSettings(actor, input)
  } catch (error) {
    handleApiError(error)
  }
})
