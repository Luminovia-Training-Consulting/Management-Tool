import { listInvoices } from '../../dao/finance.dao'
import { handleApiError, requireActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    return listInvoices(actor)
  } catch (error) {
    handleApiError(error)
  }
})
