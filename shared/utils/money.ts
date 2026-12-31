import type { PayoutModeType } from '../schemas/common'

interface ComputeLecturerFeeParams {
  companyPriceCents: number
  mode: PayoutModeType
  /** For 'percent': basis points (5000 = 50.00%). For 'fixed'/'daily': integer cents. */
  value: number
  totalDays: number
}

/**
 * Computes lecturer compensation strictly in integer cents.
 */
export function computeLecturerFeeCents(params: ComputeLecturerFeeParams): number {
  const safePrice = Math.max(0, Math.round(params.companyPriceCents))
  const safeValue = Math.max(0, Math.round(params.value))
  const safeDays = Math.max(1, Math.round(params.totalDays))

  if (params.mode === 'percent') {
    const clampedBps = Math.min(10000, safeValue)
    return Math.round((safePrice * clampedBps) / 10000)
  }

  if (params.mode === 'daily') {
    return safeValue * safeDays
  }

  return safeValue
}

/**
 * Formats integer cents as localized EUR string.
 */
export function formatEuroCents(cents: number, locale: 'de' | 'en' = 'de'): string {
  const intlLocale = locale === 'en' ? 'en-US' : 'de-DE'
  return new Intl.NumberFormat(intlLocale, {
    style: 'currency',
    currency: 'EUR',
  }).format(cents / 100)
}

/**
 * Formats a payout rule for human-readable display.
 */
export function formatPayoutRule(
  mode: PayoutModeType,
  value: number,
  locale: 'de' | 'en' = 'de',
): string {
  if (mode === 'percent') {
    const pct = (value / 100).toFixed(value % 100 === 0 ? 0 : 2)
    return `${pct}%`
  }
  const euro = formatEuroCents(value, locale)
  if (mode === 'daily') {
    return locale === 'en' ? `${euro} / day` : `${euro} / Tag`
  }
  return locale === 'en' ? `${euro} fixed` : `${euro} fest`
}
