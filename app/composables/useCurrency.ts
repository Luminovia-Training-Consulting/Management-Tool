import { SUPPORTED_CURRENCIES } from '#shared/schemas/common'
import type { CurrencyCode } from '#shared/schemas/common'
import {
  DEFAULT_EUR_RATES,
  convertMoneyCents,
  formatCompactMoneyCents,
  formatMoneyCents,
} from '#shared/utils/money'
import type { ExchangeRatesMap } from '#shared/utils/money'

const STORAGE_COOKIE = 'luminovia_currency'

let ratesFetchPromise: Promise<void> | null = null
let ratesFetchSeq = 0

export function useCurrency() {
  const { locale } = useLocale()
  const { loggedIn } = useAuthSession()

  const currencyCookie = useCookie<CurrencyCode>(STORAGE_COOKIE, {
    default: () => 'EUR',
    sameSite: 'lax',
    maxAge: 60 * 60 * 24 * 365,
  })

  const displayCurrency = computed<CurrencyCode>({
    get: () => (SUPPORTED_CURRENCIES.includes(currencyCookie.value) ? currencyCookie.value : 'EUR'),
    set: (val) => {
      currencyCookie.value = SUPPORTED_CURRENCIES.includes(val) ? val : 'EUR'
    },
  })

  const rates = useState<ExchangeRatesMap>('lum_fx_rates', () => ({ ...DEFAULT_EUR_RATES }))
  const ratesSource = useState<'live' | 'fallback'>('lum_fx_source', () => 'fallback')
  const ratesUpdatedAt = useState<string | null>('lum_fx_updated', () => null)
  const ratesLoaded = useState<boolean>('lum_fx_loaded', () => false)

  async function fetchRates(forceRefresh = false): Promise<void> {
    if (import.meta.server || !loggedIn.value) return
    if (!forceRefresh && ratesLoaded.value) return
    if (ratesFetchPromise && !forceRefresh) return ratesFetchPromise

    const mySeq = ++ratesFetchSeq
    const currentPromise = (async () => {
      try {
        const res = await $fetch<{
          rates?: Partial<ExchangeRatesMap>
          source?: 'live' | 'fallback'
          updatedAt?: string
        }>('/api/finance/rates', {
          query: forceRefresh ? { refresh: '1' } : undefined,
        })
        if (ratesFetchSeq !== mySeq) return
        if (res?.rates) {
          rates.value = { ...DEFAULT_EUR_RATES, ...res.rates }
        }
        ratesSource.value = res?.source === 'live' ? 'live' : 'fallback'
        ratesUpdatedAt.value = res?.updatedAt ?? null
        ratesLoaded.value = true
      } catch {
        // Keep fallback rates silently
      } finally {
        if (ratesFetchSeq === mySeq) {
          ratesFetchPromise = null
        }
      }
    })()
    ratesFetchPromise = currentPromise
    return currentPromise
  }

  function setDisplayCurrency(next: CurrencyCode) {
    displayCurrency.value = next
    if (import.meta.client && loggedIn.value && !ratesLoaded.value) {
      void fetchRates(false)
    }
  }

  function convertCents(
    cents: number,
    fromCurrency: CurrencyCode = 'EUR',
    toCurrency: CurrencyCode = displayCurrency.value,
  ): number {
    return convertMoneyCents(cents, fromCurrency, toCurrency, rates.value)
  }

  function formatAmount(
    cents: number,
    nativeCurrency: CurrencyCode = 'EUR',
    opts: { compact?: boolean; showConverted?: boolean; forceDisplayOnly?: boolean } = {},
  ): { primary: string; converted: string | null } {
    const loc = locale.value
    const target = displayCurrency.value
    if (opts.forceDisplayOnly) {
      const convertedCents = convertCents(cents, nativeCurrency, target)
      return {
        primary: opts.compact
          ? formatCompactMoneyCents(convertedCents, target, loc)
          : formatMoneyCents(convertedCents, target, loc),
        converted: null,
      }
    }
    const primary = opts.compact
      ? formatCompactMoneyCents(cents, nativeCurrency, loc)
      : formatMoneyCents(cents, nativeCurrency, loc)
    if (!opts.showConverted || target === nativeCurrency) {
      return { primary, converted: null }
    }
    const convertedCents = convertCents(cents, nativeCurrency, target)
    const converted = opts.compact
      ? formatCompactMoneyCents(convertedCents, target, loc)
      : formatMoneyCents(convertedCents, target, loc)
    return { primary, converted }
  }

  function formatDisplayText(
    cents: number,
    nativeCurrency: CurrencyCode = 'EUR',
    opts: { compact?: boolean; showConverted?: boolean; forceDisplayOnly?: boolean } = {},
  ): string {
    const res = formatAmount(cents, nativeCurrency, opts)
    return res.converted ? `${res.primary} (≈ ${res.converted})` : res.primary
  }

  return {
    currencies: SUPPORTED_CURRENCIES,
    displayCurrency,
    rates,
    ratesSource,
    ratesUpdatedAt,
    setDisplayCurrency,
    fetchRates,
    refreshRates: () => fetchRates(true),
    convertCents,
    formatAmount,
    formatDisplayText,
  }
}
