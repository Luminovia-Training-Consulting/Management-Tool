import { listCompanies } from '../../dao/companies.dao'
import { handleApiError, requireActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    return listCompanies(actor)
  } catch (error) {
    handleApiError(error)
  }
})
