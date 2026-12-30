import { listCompanyBlocks } from '../../../dao/companies.dao'
import { handleApiError, requireActor, requireRouteParam } from '../../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    if (actor.role === 'company' && actor.companyId !== id) {
      throw createError({
        statusCode: 403,
        statusMessage: 'You can only view blocks for your own company',
      })
    }
    return listCompanyBlocks(actor, id)
  } catch (error) {
    handleApiError(error)
  }
})
