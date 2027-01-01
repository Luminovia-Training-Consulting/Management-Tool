import type { CurrencyCode } from '../../../shared/schemas/common'
import { SUPPORTED_CURRENCIES } from '../../../shared/schemas/common'
import { DEFAULT_EUR_RATES } from '../../../shared/utils/money'
import type { ExchangeRatesMap } from '../../../shared/utils/money'
import { handleApiError, requireActor } from '../../utils/api'

const CACHE_TTL_MS = 6 * 60 * 60 * 1000 // 6 hours

interface CachedRates {
  base: 'EUR'
  rates: ExchangeRatesMap
  source: 'live' | 'fallback'
  updatedAt: string
  fetchedAtMs: number
}

let cached: CachedRates | null = null

export default defineEventHandler(async (event) => {
  try {
    await requireActor(event)
    const query = getQuery(event)
    const forceRefresh = query.refresh === '1' || query.refresh === 'true'
    const now = Date.now()

    if (!forceRefresh && cached && now - cached.fetchedAtMs < CACHE_TTL_MS) {
      return {
        base: cached.base,
        rates: cached.rates,
        source: cached.source,
        updatedAt: cached.updatedAt,
      }
    }

    try {
      const response = await fetch(
        'https://api.frankfurter.dev/v1/latest?base=EUR&symbols=USD,AUD,CHF',
        { signal: AbortSignal.timeout(1500) },
      )
      if (response.ok) {
        const json = (await response.json()) as {
          rates?: Partial<Record<CurrencyCode, number>>
        }
        const nextRates: ExchangeRatesMap = { ...DEFAULT_EUR_RATES }
        for (const cur of SUPPORTED_CURRENCIES) {
          if (cur === 'EUR') continue
          const val = json.rates?.[cur]
          if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
            nextRates[cur] = val
          }
        }
        cached = {
          base: 'EUR',
          rates: nextRates,
          source: 'live',
          updatedAt: new Date(now).toISOString(),
          fetchedAtMs: now,
        }
        return {
          base: cached.base,
          rates: cached.rates,
          source: cached.source,
          updatedAt: cached.updatedAt,
        }
      }
    } catch {
      // Offline, rate-limited, or timed out — gracefully fall back to cached/default rates
    }

    const fallback: CachedRates = cached ?? {
      base: 'EUR',
      rates: { ...DEFAULT_EUR_RATES },
      source: 'fallback',
      updatedAt: new Date(now).toISOString(),
      fetchedAtMs: now - (6 * 60 * 60 * 1000 - 5 * 60 * 1000),
    }
    if (!cached) {
      cached = fallback
    } else {
      cached = { ...cached, fetchedAtMs: now - (6 * 60 * 60 * 1000 - 5 * 60 * 1000) }
    }
    return {
      base: cached.base,
      rates: cached.rates,
      source: cached.source,
      updatedAt: cached.updatedAt,
    }
  } catch (error) {
    handleApiError(error)
  }
})
