import {
  euroToCentsSchema,
  isManagementRole,
  isSeniorLecturerRole,
  SUPPORTED_CURRENCIES,
} from '../schemas/common'
import type { CoursePayoutMode, CurrencyCode, PayoutModeType, UserRole } from '../schemas/common'
import { countUniqueSessionDays } from './dates'

export type ExchangeRatesMap = Record<CurrencyCode, number>

/** Default reference rates relative to 1 EUR (overridable via cached online rates). */
export const DEFAULT_EUR_RATES: ExchangeRatesMap = {
  EUR: 1,
  USD: 1.08,
  AUD: 1.65,
  CHF: 0.95,
}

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
  const safePrice = Number.isFinite(params.companyPriceCents)
    ? Math.max(0, Math.round(params.companyPriceCents))
    : 0
  const safeValue = Number.isFinite(params.value) ? Math.max(0, Math.round(params.value)) : 0
  const safeDays = Number.isFinite(params.totalDays) ? Math.max(1, Math.round(params.totalDays)) : 1

  if (params.mode === 'percent') {
    const clampedBps = Math.min(10000, safeValue)
    return Math.round((safePrice * clampedBps) / 10000)
  }

  if (params.mode === 'daily') {
    const product = safeValue * safeDays
    return Number.isSafeInteger(product) ? product : Number.MAX_SAFE_INTEGER
  }

  return safeValue
}

/**
 * Converts integer minor units between supported currencies using EUR-based exchange rates.
 */
export function convertMoneyCents(
  cents: number,
  from: CurrencyCode,
  to: CurrencyCode,
  rates: Partial<ExchangeRatesMap> = DEFAULT_EUR_RATES,
): number {
  if (!Number.isFinite(cents)) return 0
  if (from === to || cents === 0) return Math.round(cents)
  const rawFrom = rates[from]
  const rawTo = rates[to]
  const fromRate =
    typeof rawFrom === 'number' && Number.isFinite(rawFrom) && rawFrom > 0
      ? rawFrom
      : DEFAULT_EUR_RATES[from]
  const toRate =
    typeof rawTo === 'number' && Number.isFinite(rawTo) && rawTo > 0 ? rawTo : DEFAULT_EUR_RATES[to]
  return Math.round((cents * toRate) / fromRate)
}

/**
 * Formats integer cents as localized currency string (EUR in de-DE matches historical output identically).
 */
export function formatMoneyCents(
  cents: number,
  currency: CurrencyCode = 'EUR',
  locale: 'de' | 'en' = 'de',
): string {
  const intlLocale = locale === 'en' ? 'en-US' : 'de-DE'
  return new Intl.NumberFormat(intlLocale, {
    style: 'currency',
    currency,
  }).format(cents / 100)
}

/**
 * Compact localized currency string for SVG chart axes & tight badges (e.g. "12,5 T€" / "$12.5K").
 */
export function formatCompactMoneyCents(
  cents: number,
  currency: CurrencyCode = 'EUR',
  locale: 'de' | 'en' = 'de',
): string {
  const intlLocale = locale === 'en' ? 'en-US' : 'de-DE'
  const abs = Math.abs(cents) / 100
  return new Intl.NumberFormat(intlLocale, {
    style: 'currency',
    currency,
    notation: abs >= 1000 ? 'compact' : 'standard',
    maximumFractionDigits: abs >= 1000 ? 1 : 0,
  }).format(cents / 100)
}

/**
 * Formats integer cents as localized EUR string.
 */
export function formatEuroCents(cents: number, locale: 'de' | 'en' = 'de'): string {
  return formatMoneyCents(cents, 'EUR', locale)
}

/**
 * Formats a payout rule for human-readable display.
 */
export function formatPayoutRule(
  mode: PayoutModeType,
  value: number,
  locale: 'de' | 'en' = 'de',
  currency: CurrencyCode = 'EUR',
): string {
  if (mode === 'percent') {
    const safeVal = Number.isFinite(value) ? value : 0
    const raw = (safeVal / 100).toFixed(safeVal % 100 === 0 ? 0 : 2)
    const pct = locale === 'de' ? raw.replace('.', ',') : raw
    return `${pct}%`
  }
  const formatted = formatMoneyCents(value, currency, locale)
  if (mode === 'daily') {
    return locale === 'en' ? `${formatted} / day` : `${formatted} / Tag`
  }
  return locale === 'en' ? `${formatted} fixed` : `${formatted} fest`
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

export function formatPayoutValueInput(
  mode: PayoutModeType | 'auto' | undefined,
  value?: number | null,
  locale: 'de' | 'en' = 'de',
  emptyFallback = '',
): string {
  if (value === null || value === undefined) return emptyFallback
  if (mode === 'percent') {
    return String(value / 100).replace('.', locale === 'de' ? ',' : '.')
  }
  return centsToEuroInput(value, locale)
}

export function resolveCurrencyCode(raw?: string | null): CurrencyCode {
  return raw && (SUPPORTED_CURRENCIES as readonly string[]).includes(raw)
    ? (raw as CurrencyCode)
    : 'EUR'
}

export function parsePayoutInput(
  mode: PayoutModeType,
  raw: string,
): { ok: true; value: number } | { ok: false; kind: 'percent' | 'euro' } {
  if (mode === 'percent') {
    const normalized = raw.trim().replace(',', '.')
    const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(normalized)
    if (!match) return { ok: false, kind: 'percent' }
    const whole = Number(match[1])
    const frac = Number((match[2] ?? '').padEnd(2, '0'))
    const bps = whole * 100 + frac
    if (!Number.isSafeInteger(bps) || bps < 0 || bps > 10000) {
      return { ok: false, kind: 'percent' }
    }
    return { ok: true, value: bps }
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
  if (role === 'senior_lecturer') return { mode: 'percent', value: 6250 }
  if (role === 'lecturer') return { mode: 'percent', value: 5000 }
  return { mode: 'fixed', value: 0 }
}

/**
 * Pure 4-tier lecturer fee preview resolver used by wizards & forms:
 * 1) course override -> 2) dual-role management 0 EUR default -> 3) company default -> 4) profile/role default.
 */
export function resolvePreviewLecturerFeeCents(params: {
  companyPriceCents: number
  totalDays: number
  courseMode: CoursePayoutMode
  courseValue?: number | null
  courseSeniorValue?: number | null
  lecturer?: {
    role?: UserRole | null
    payoutMode?: PayoutModeType | null
    payoutValue?: number | null
  } | null
  company?: {
    defaultLecturerPayoutMode?: CoursePayoutMode | null
    defaultLecturerPayoutValue?: number | null
    defaultSeniorPayoutValue?: number | null
  } | null
  defaultPlatformShareBps?: number
}): number {
  const effectiveRole = params.lecturer?.role ?? null
  const isSenior = isSeniorLecturerRole(effectiveRole)

  if (params.courseMode !== 'auto') {
    const courseVal =
      isSenior && params.courseSeniorValue != null ? params.courseSeniorValue : params.courseValue
    if (courseVal !== null && courseVal !== undefined) {
      return computeLecturerFeeCents({
        companyPriceCents: params.companyPriceCents,
        mode: params.courseMode,
        value: courseVal,
        totalDays: params.totalDays,
      })
    }
  }

  const profileMode = params.lecturer?.payoutMode ?? null
  const profileVal = params.lecturer?.payoutValue ?? null
  if (
    effectiveRole &&
    isManagementRole(effectiveRole) &&
    (profileMode === null || (profileMode === 'fixed' && (profileVal ?? 0) === 0))
  ) {
    return 0
  }

  if (
    params.company?.defaultLecturerPayoutMode &&
    params.company.defaultLecturerPayoutMode !== 'auto'
  ) {
    const companyVal =
      isSenior && params.company.defaultSeniorPayoutValue != null
        ? params.company.defaultSeniorPayoutValue
        : params.company.defaultLecturerPayoutValue
    if (companyVal !== null && companyVal !== undefined) {
      return computeLecturerFeeCents({
        companyPriceCents: params.companyPriceCents,
        mode: params.company.defaultLecturerPayoutMode,
        value: companyVal,
        totalDays: params.totalDays,
      })
    }
  }

  const shareBps = params.defaultPlatformShareBps ?? 5000
  const fallbackBps = isSenior ? 6250 : Math.max(0, 10000 - shareBps)
  return computeLecturerFeeCents({
    companyPriceCents: params.companyPriceCents,
    mode: profileMode ?? 'percent',
    value: profileVal ?? fallbackBps,
    totalDays: params.totalDays,
  })
}

/**
 * Splits total lecturer fee proportionally across primary and substitute lecturers
 * weighted by deduplicated unique calendar days per lecturer.
 */
export function prorateSplitsBySessionDays(
  totalFeeCents: number,
  primaryLecturerId: string,
  sessions: ReadonlyArray<{ startDate: string; endDate: string; lecturerId: string | null }>,
): Array<{ lecturerId: string; amountCents: number; days: number }> {
  const sessionsByLecturer = new Map<string, Array<{ startDate: string; endDate: string }>>()
  for (const s of sessions) {
    const lid = s.lecturerId ?? primaryLecturerId
    if (!lid) continue
    const list = sessionsByLecturer.get(lid) ?? []
    list.push({ startDate: s.startDate, endDate: s.endDate })
    sessionsByLecturer.set(lid, list)
  }
  if (
    sessionsByLecturer.size === 0 ||
    (sessionsByLecturer.size === 1 && sessionsByLecturer.has(primaryLecturerId))
  ) {
    return []
  }
  const orderedIds = [
    ...(sessionsByLecturer.has(primaryLecturerId) ? [primaryLecturerId] : []),
    ...[...sessionsByLecturer.keys()].filter((id) => id !== primaryLecturerId),
  ]
  const daysByLecturer = new Map<string, number>()
  let totalDays = 0
  for (const lid of orderedIds) {
    const days = countUniqueSessionDays(sessionsByLecturer.get(lid) ?? [])
    daysByLecturer.set(lid, days)
    totalDays += days
  }
  if (totalDays <= 0) return []
  let allocated = 0
  return orderedIds.map((lid, idx) => {
    const days = daysByLecturer.get(lid) ?? 0
    const amountCents =
      idx === orderedIds.length - 1
        ? Math.max(0, totalFeeCents - allocated)
        : Math.round((totalFeeCents * days) / totalDays)
    allocated += amountCents
    return { lecturerId: lid, amountCents, days }
  })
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

/**
 * Checks whether an invoice amount in `invoiceCurrency` deviates from `expectedCents` in
 * `expectedCurrency` by more than 1 EUR or 1% of the EUR-equivalent expected fee.
 */
export function isCrossCurrencyAmountMismatch(
  amountCents: number,
  invoiceCurrency: CurrencyCode,
  expectedCents: number,
  expectedCurrency: CurrencyCode,
  rates: ExchangeRatesMap = DEFAULT_EUR_RATES,
): boolean {
  const invEur = convertMoneyCents(amountCents, invoiceCurrency, 'EUR', rates)
  const expEur = convertMoneyCents(expectedCents, expectedCurrency, 'EUR', rates)
  return Math.abs(invEur - expEur) > Math.max(100, Math.round(expEur * 0.01))
}

export function resolveExpectedLecturerCourseFeeCents(
  course: {
    lecturerId?: string | null
    lecturerFeeCents?: number | null
    myPayoutSplit?: { lecturerId: string; amountCents: number } | null
    payoutSplits?: ReadonlyArray<{ lecturerId: string; amountCents: number }> | null
  },
  lecturerId?: string | null,
): number | null {
  if (!lecturerId) return course.lecturerFeeCents ?? null
  if (course.myPayoutSplit && course.myPayoutSplit.lecturerId === lecturerId) {
    return course.myPayoutSplit.amountCents
  }
  if (course.payoutSplits && course.payoutSplits.length > 0) {
    const match = course.payoutSplits.find((s) => s.lecturerId === lecturerId)
    return match ? match.amountCents : 0
  }
  if (course.lecturerId === lecturerId) {
    return course.lecturerFeeCents ?? null
  }
  return 0
}
