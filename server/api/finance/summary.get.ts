import { z } from 'zod'
import { getFinanceSummary } from '../../dao/finance.dao'
import { handleApiError, parseWithSchema, requireActor } from '../../utils/api'

const yearSchema = z.coerce.number().int().min(2000).max(2100)

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const query = getQuery(event)
    const rawYear = typeof query.year === 'string' ? query.year.trim() : ''
    const year = rawYear ? parseWithSchema(yearSchema, rawYear) : undefined
    return getFinanceSummary(actor, year)
  } catch (error) {
    handleApiError(error)
  }
})
