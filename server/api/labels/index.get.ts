import { listLabels } from '../../dao/labels.dao'
import { handleApiError, requireActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    return listLabels(actor)
  } catch (error) {
    handleApiError(error)
  }
})
