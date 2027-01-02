export const BERLIN_TIMEZONE = 'Europe/Berlin'
export const LECTURER_CANCEL_MIN_DAYS_BEFORE = 14
export const COMPANY_DELETE_MIN_DAYS_BEFORE = 7
export const STANDARD_WORKING_DAYS_PER_YEAR = 220

const BERLIN_YMD_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: BERLIN_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

export interface SessionDateRange {
  startDate: string
  endDate: string
  startTime?: string
  endTime?: string
  continuous?: boolean
}

/**
 * Formats a Date as a YYYY-MM-DD calendar date in Europe/Berlin.
 */
export function formatBerlinDate(date: Date = new Date()): string {
  const parts = BERLIN_YMD_FORMATTER.formatToParts(date)
  const year = parts.find((p) => p.type === 'year')?.value ?? '1970'
  const month = parts.find((p) => p.type === 'month')?.value ?? '01'
  const day = parts.find((p) => p.type === 'day')?.value ?? '01'
  return `${year}-${month}-${day}`
}

/**
 * Returns the current UTC timestamp in ISO-8601 format.
 */
export function nowUtcIso(): string {
  return new Date().toISOString()
}

export function parseYmdUtc(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number)
  const date = new Date(0)
  date.setUTCFullYear(y || 1970, (m || 1) - 1, d || 1)
  return date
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
 * Counts unique calendar days covered by a set of sessions (capped at 366 days per session).
 */
export function countUniqueSessionDays(
  sessions: ReadonlyArray<{ startDate: string; endDate: string }>,
): number {
  if (sessions.length === 0) return 0
  const unique = new Set<string>()
  for (const s of sessions) {
    const days = countInclusiveDays(s.startDate, s.endDate)
    for (let i = 0; i < Math.min(days, 366); i++) unique.add(addBerlinDays(s.startDate, i))
  }
  return Math.max(1, unique.size)
}

/**
 * Adds a number of calendar days to a YYYY-MM-DD string strictly in UTC.
 */
export function addBerlinDays(ymd: string, days: number): string {
  const date = parseYmdUtc(ymd)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

/**
 * Formats a start/end ISO date range, collapsing equal single-day dates.
 */
export function formatIsoDateRange(startDate: string, endDate: string, sep = ' – '): string {
  return !endDate || startDate === endDate ? startDate : `${startDate}${sep}${endDate}`
}

/**
 * Returns the Monday (ISO week start) YYYY-MM-DD for a given calendar date.
 */
export function startOfIsoWeek(ymd: string): string {
  const day = parseYmdUtc(ymd).getUTCDay()
  const diff = day === 0 ? -6 : 1 - day
  return addBerlinDays(ymd, diff)
}

/**
 * Checks whether two date/time sessions overlap.
 * On intersecting date ranges, compares daily HH:mm time windows (defaulting to full-day
 * 00:00..24:00 when times are omitted or inverted on multi-day spans).
 */
export function sessionsOverlap(a: SessionDateRange, b: SessionDateRange): boolean {
  if (a.endDate < b.startDate || b.endDate < a.startDate) {
    return false
  }
  const resolveWindow = (s: SessionDateRange): [string, string] => {
    if (s.continuous && s.endDate > s.startDate) return ['00:00', '24:00']
    if (!s.startTime || !s.endTime) return ['00:00', '24:00']
    if (s.endDate > s.startDate && s.endTime <= s.startTime) return ['00:00', '24:00']
    return [s.startTime, s.endTime]
  }
  const [aStart, aEnd] = resolveWindow(a)
  const [bStart, bEnd] = resolveWindow(b)
  return aStart < bEnd && bStart < aEnd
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

export function formatShortIsoDate(iso: string, locale: 'de' | 'en' = 'de'): string {
  if (!iso || iso.length < 10) return iso
  const [y, m, d] = iso.slice(0, 10).split('-')
  return locale === 'en' ? `${y}-${m}-${d}` : `${d}.${m}.${y}`
}

const ISO_YMD_RE = /^\d{4}-\d{2}-\d{2}$/
const MAX_GENERATED_SPAN_DAYS = 732
const holidayCache = new Map<number, ReadonlySet<string>>()

interface WorkdaySessionOptions {
  skipWeekends: boolean
  skipHolidays: boolean
  mode: 'daily' | 'blocks'
  labelPrefix?: string
}

interface GeneratedWorkdaySession {
  startDate: string
  endDate: string
  startTime: string
  endTime: string
  label: string
}

function isWeekendIsoDate(isoDate: string): boolean {
  if (!ISO_YMD_RE.test(isoDate)) return false
  const day = parseYmdUtc(isoDate).getUTCDay()
  return day === 0 || day === 6
}

function easterSundayIso(year: number): string {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function getGermanPublicHolidaysForYear(year: number): ReadonlySet<string> {
  const cached = holidayCache.get(year)
  if (cached) return cached
  if (holidayCache.size > 32) holidayCache.clear()

  const y = String(year).padStart(4, '0')
  const easter = easterSundayIso(year)
  const set = new Set<string>([
    `${y}-01-01`, // Neujahr
    addBerlinDays(easter, -2), // Karfreitag
    addBerlinDays(easter, 1), // Ostermontag
    `${y}-05-01`, // Tag der Arbeit
    addBerlinDays(easter, 39), // Christi Himmelfahrt
    addBerlinDays(easter, 50), // Pfingstmontag
    `${y}-10-03`, // Tag der Deutschen Einheit
    `${y}-12-25`, // 1. Weihnachtstag
    `${y}-12-26`, // 2. Weihnachtstag
  ])
  holidayCache.set(year, set)
  return set
}

export function isGermanPublicHoliday(isoDate: string): boolean {
  if (!ISO_YMD_RE.test(isoDate)) return false
  const year = Number(isoDate.slice(0, 4))
  if (!Number.isInteger(year) || year < 1583) return false
  return getGermanPublicHolidaysForYear(year).has(isoDate)
}

export function generateWorkdaySessions(
  startDate: string,
  endDate: string,
  startTime = '09:00',
  endTime = '17:00',
  options: WorkdaySessionOptions = { skipWeekends: true, skipHolidays: true, mode: 'daily' },
): GeneratedWorkdaySession[] {
  if (!ISO_YMD_RE.test(startDate) || !ISO_YMD_RE.test(endDate) || endDate < startDate) {
    return []
  }
  const span = Math.min(countInclusiveDays(startDate, endDate), MAX_GENERATED_SPAN_DAYS)
  const activeDates: string[] = []
  for (let i = 0; i < span; i++) {
    const ymd = addBerlinDays(startDate, i)
    if (options.skipWeekends && isWeekendIsoDate(ymd)) continue
    if (options.skipHolidays && isGermanPublicHoliday(ymd)) continue
    activeDates.push(ymd)
  }
  if (activeDates.length === 0) return []
  const prefix = options.labelPrefix?.trim() || ''

  if (options.mode === 'daily') {
    return activeDates.map((ymd, idx) => ({
      startDate: ymd,
      endDate: ymd,
      startTime,
      endTime,
      label: prefix ? `${prefix} ${idx + 1}` : '',
    }))
  }

  const blocks: GeneratedWorkdaySession[] = []
  let blockStart = activeDates[0]!
  let blockEnd = blockStart
  for (let i = 1; i < activeDates.length; i++) {
    const next = activeDates[i]!
    if (addBerlinDays(blockEnd, 1) === next) {
      blockEnd = next
    } else {
      blocks.push({
        startDate: blockStart,
        endDate: blockEnd,
        startTime,
        endTime,
        label: prefix ? `${prefix} ${blocks.length + 1}` : '',
      })
      blockStart = next
      blockEnd = next
    }
  }
  blocks.push({
    startDate: blockStart,
    endDate: blockEnd,
    startTime,
    endTime,
    label: prefix ? `${prefix} ${blocks.length + 1}` : '',
  })
  return blocks
}

export function defaultFreeCancellationUntil(
  firstStartDate: string,
  daysBefore: number = LECTURER_CANCEL_MIN_DAYS_BEFORE,
): string {
  return addBerlinDays(firstStartDate, -Math.max(0, Math.trunc(daysBefore)))
}

export function resolveFreeCancellationUntil(
  firstStartDate: string,
  customUntil?: string | null,
  daysBefore: number = LECTURER_CANCEL_MIN_DAYS_BEFORE,
): string {
  const trimmed = customUntil?.trim()
  if (trimmed && ISO_YMD_RE.test(trimmed)) return trimmed
  return defaultFreeCancellationUntil(firstStartDate, daysBefore)
}

export function isWithinFreeCancellationWindow(
  firstStartDate: string,
  customUntil?: string | null,
  todayBerlin: string = formatBerlinDate(),
  daysBefore: number = LECTURER_CANCEL_MIN_DAYS_BEFORE,
): boolean {
  return todayBerlin <= resolveFreeCancellationUntil(firstStartDate, customUntil, daysBefore)
}
