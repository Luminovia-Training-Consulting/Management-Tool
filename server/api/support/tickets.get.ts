import { listTickets } from '../../dao/support.dao'
import { handleApiError, requireActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    return listTickets(actor)
  } catch (error) {
    handleApiError(error)
  }
})
