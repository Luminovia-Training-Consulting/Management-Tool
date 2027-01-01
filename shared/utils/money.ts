import { euroToCentsSchema } from '../schemas/common'
import type { PayoutModeType, UserRole } from '../schemas/common'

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

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function centsToEuroInput(cents: number, locale: 'de' | 'en' = 'de'): string {
  return (cents / 100).toFixed(2).replace('.', locale === 'de' ? ',' : '.')
}

export function parsePayoutInput(
  mode: PayoutModeType,
  raw: string,
): { ok: true; value: number } | { ok: false; kind: 'percent' | 'euro' } {
  if (mode === 'percent') {
    const trimmed = raw.trim()
    if (!trimmed) return { ok: false, kind: 'percent' }
    const num = Number(trimmed.replace(',', '.'))
    if (!Number.isFinite(num) || num < 0 || num > 100) {
      return { ok: false, kind: 'percent' }
    }
    return { ok: true, value: Math.round(num * 100) }
  }
  const res = euroToCentsSchema.safeParse(raw)
  if (!res.success) return { ok: false, kind: 'euro' }
  return { ok: true, value: res.data }
}

export function computeAvgRating(starsList: readonly number[]): number | null {
  if (starsList.length === 0) return null
  const sum = starsList.reduce((acc, s) => acc + s, 0)
  return Math.round((sum / starsList.length) * 10) / 10
}

export function defaultPayoutForRole(role: UserRole): { mode: PayoutModeType; value: number } {
  return role !== 'lecturer' ? { mode: 'fixed', value: 0 } : { mode: 'percent', value: 5000 }
}

export function resolvePlatformSharePercent(course: {
  platformSharePercent?: number | null
  marginCents?: number
  companyPriceCents?: number
}): number | null {
  if (typeof course.platformSharePercent === 'number') return course.platformSharePercent
  if (
    typeof course.companyPriceCents === 'number' &&
    course.companyPriceCents > 0 &&
    typeof course.marginCents === 'number'
  ) {
    return Math.round((course.marginCents / course.companyPriceCents) * 1000) / 10
  }
  return null
}
