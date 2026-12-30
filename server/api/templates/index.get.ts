import { listTemplates } from '../../dao/templates.dao'
import { handleApiError, requireActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    return listTemplates(actor)
  } catch (error) {
    handleApiError(error)
  }
})
