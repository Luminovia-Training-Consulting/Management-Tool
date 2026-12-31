import { z } from 'zod'
import { listInvoices } from '../../dao/finance.dao'
import { handleApiError, parseWithSchema, requireActor } from '../../utils/api'

const scopeSchema = z.enum(['platform', 'personal'])

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const query = getQuery(event)
    const rawScope = typeof query.scope === 'string' ? query.scope.trim() : ''
    const scope = rawScope ? parseWithSchema(scopeSchema, rawScope) : undefined
    return listInvoices(actor, undefined, scope)
  } catch (error) {
    handleApiError(error)
  }
})
