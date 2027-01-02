import { handleApiError, requireActor } from '../../utils/api'
import { getOrRefreshExchangeRates } from '../../utils/fx-rates'

export default defineEventHandler(async (event) => {
  try {
    await requireActor(event)
    const query = getQuery(event)
    const forceRefresh = query.refresh === '1' || query.refresh === 'true'
    const result = await getOrRefreshExchangeRates(forceRefresh)
    return {
      base: result.base,
      rates: result.rates,
      source: result.source,
      updatedAt: result.updatedAt,
    }
  } catch (error) {
    handleApiError(error)
  }
})
