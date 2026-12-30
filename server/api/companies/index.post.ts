import { createCompanySchema } from '../../../shared/schemas/auth'
import { createCompany } from '../../dao/companies.dao'
import { handleApiError, parseWithSchema, requireAdminActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireAdminActor(event)
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(createCompanySchema, rawBody)
    const created = createCompany(actor, input)
    setResponseStatus(event, 201)
    return created
  } catch (error) {
    handleApiError(error)
  }
})
