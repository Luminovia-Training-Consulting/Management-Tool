import { TZDate } from '@date-fns/tz'
import { format } from 'date-fns'

export const BERLIN_TIMEZONE = 'Europe/Berlin'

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
