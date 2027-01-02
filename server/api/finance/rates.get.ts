import type { CurrencyCode } from '../../../shared/schemas/common'
import { SUPPORTED_CURRENCIES } from '../../../shared/schemas/common'
import { DEFAULT_EUR_RATES } from '../../../shared/utils/money'
import type { ExchangeRatesMap } from '../../../shared/utils/money'
import { handleApiError, requireActor } from '../../utils/api'

const CACHE_TTL_MS = 6 * 60 * 60 * 1000 // 6 hours
const MIN_REFRESH_COOLDOWN_MS = 60 * 1000 // 60 seconds

interface CachedRates {
  base: 'EUR'
  rates: ExchangeRatesMap
  source: 'live' | 'fallback'
  updatedAt: string
  fetchedAtMs: number
}

let cached: CachedRates | null = null
let lastAttemptAtMs = 0
let inFlightRates: Promise<CachedRates> | null = null

async function fetchOrFallbackRates(now: number): Promise<CachedRates> {
  lastAttemptAtMs = now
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
      let allPresent = true
      for (const cur of SUPPORTED_CURRENCIES) {
        if (cur === 'EUR') continue
        const val = json.rates?.[cur]
        if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
          nextRates[cur] = val
        } else {
          allPresent = false
        }
      }
      cached = {
        base: 'EUR',
        rates: nextRates,
        source: allPresent ? 'live' : 'fallback',
        updatedAt: new Date(now).toISOString(),
        fetchedAtMs: now,
      }
      return cached
    }
  } catch {
    // Offline, rate-limited, or timed out — gracefully fall back to cached/default rates
  }

  if (cached) return cached
  cached = {
    base: 'EUR',
    rates: { ...DEFAULT_EUR_RATES },
    source: 'fallback',
    updatedAt: new Date(now).toISOString(),
    fetchedAtMs: now,
  }
  return cached
}

export default defineEventHandler(async (event) => {
  try {
    await requireActor(event)
    const query = getQuery(event)
    const forceRefresh = query.refresh === '1' || query.refresh === 'true'
    const now = Date.now()

    if (
      cached &&
      ((!forceRefresh && cached.source === 'live' && now - cached.fetchedAtMs < CACHE_TTL_MS) ||
        now - lastAttemptAtMs < MIN_REFRESH_COOLDOWN_MS)
    ) {
      return {
        base: cached.base,
        rates: cached.rates,
        source: cached.source,
        updatedAt: cached.updatedAt,
      }
    }

    if (!inFlightRates) {
      inFlightRates = fetchOrFallbackRates(now).finally(() => {
        inFlightRates = null
      })
    }
    const result = await inFlightRates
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
