import { TZDate } from '@date-fns/tz'
import { format } from 'date-fns'

export const BERLIN_TIMEZONE = 'Europe/Berlin'
export const LECTURER_CANCEL_MIN_DAYS_BEFORE = 14
export const COMPANY_DELETE_MIN_DAYS_BEFORE = 7
export const STANDARD_WORKING_DAYS_PER_YEAR = 220

export interface SessionDateRange {
  startDate: string
  endDate: string
  startTime?: string
  endTime?: string
}

/**
 * Formats a Date as a YYYY-MM-DD calendar date in Europe/Berlin.
 */
export function formatBerlinDate(date: Date = new Date()): string {
  const berlinDate = new TZDate(date, BERLIN_TIMEZONE)
  return format(berlinDate, 'yyyy-MM-dd')
}

/**
 * Returns the current UTC timestamp in ISO-8601 format.
 */
export function nowUtcIso(): string {
  return new Date().toISOString()
}

function parseYmdUtc(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y || 1970, (m || 1) - 1, d || 1))
}

/**
 * Computes signed calendar day difference (toYmd - fromYmd) strictly in UTC.
 */
export function daysBetweenBerlinDates(fromYmd: string, toYmd: string): number {
  return Math.round((parseYmdUtc(toYmd).getTime() - parseYmdUtc(fromYmd).getTime()) / 86_400_000)
}

/**
 * Counts inclusive calendar days between startDate and endDate (minimum 1).
 */
export function countInclusiveDays(startDate: string, endDate: string): number {
  const diff = daysBetweenBerlinDates(startDate, endDate)
  return Math.max(1, diff + 1)
}

/**
 * Adds a number of calendar days to a YYYY-MM-DD string strictly in UTC.
 */
export function addBerlinDays(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y || 1970, (m || 1) - 1, (d || 1) + days)).toISOString().slice(0, 10)
}

/**
 * Checks whether two date/time sessions overlap.
 * Multi-day sessions overlap whenever their date ranges intersect.
 * Same-day single-day sessions with both times supplied compare HH:mm intervals.
 */
export function sessionsOverlap(a: SessionDateRange, b: SessionDateRange): boolean {
  if (a.endDate < b.startDate || b.endDate < a.startDate) {
    return false
  }
  const sameSingleDay =
    a.startDate === a.endDate &&
    b.startDate === b.endDate &&
    a.startDate === b.startDate &&
    Boolean(a.startTime && a.endTime && b.startTime && b.endTime)

  if (sameSingleDay) {
    return a.startTime! < b.endTime! && b.startTime! < a.endTime!
  }

  return true
}

/**
 * Classifies a course timeline relative to today in Europe/Berlin.
 */
export function classifyCourseTimeline(
  firstStartDate: string,
  lastEndDate: string,
  todayBerlin: string = formatBerlinDate(),
): 'current' | 'upcoming' | 'past' {
  if (lastEndDate < todayBerlin) return 'past'
  if (firstStartDate > todayBerlin) return 'upcoming'
  return 'current'
}

export function formatDateBadge(
  ymd: string,
  locale: 'de' | 'en' = 'de',
): { day: string; month: string } {
  const [y, m, d] = ymd.split('-').map(Number)
  if (!y || !m || !d) return { day: '--', month: '' }
  const date = new Date(Date.UTC(y, m - 1, d))
  return {
    day: String(d).padStart(2, '0'),
    month: new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'de-DE', {
      month: 'short',
      timeZone: 'UTC',
    })
      .format(date)
      .replace('.', '')
      .toUpperCase(),
  }
}
