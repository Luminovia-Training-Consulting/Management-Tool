import { z } from 'zod'
import { getFinanceSummary } from '../../dao/finance.dao'
import { handleApiError, parseWithSchema, requireActor } from '../../utils/api'
import { getOrRefreshExchangeRates } from '../../utils/fx-rates'

const yearSchema = z.coerce.number().int().min(2000).max(2100)
const scopeSchema = z.enum(['platform', 'personal'])

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const query = getQuery(event)
    const rawYear = typeof query.year === 'string' ? query.year.trim() : ''
    const year = rawYear ? parseWithSchema(yearSchema, rawYear) : undefined
    const rawScope = typeof query.scope === 'string' ? query.scope.trim() : ''
    const scope = rawScope ? parseWithSchema(scopeSchema, rawScope) : undefined
    await getOrRefreshExchangeRates()
    return getFinanceSummary(actor, year, undefined, scope)
  } catch (error) {
    handleApiError(error)
  }
})
