import { z } from 'zod'

export const USER_ROLES = ['admin', 'manager', 'lecturer', 'senior_lecturer', 'company'] as const
export type UserRole = (typeof USER_ROLES)[number]

export const userRoleSchema = z.enum(USER_ROLES)

export function isManagementRole(role?: string | null): boolean {
  return role === 'admin' || role === 'manager'
}

export function isLecturerRole(role?: string | null): boolean {
  return role === 'lecturer' || role === 'senior_lecturer'
}

export function isSeniorLecturerRole(role?: string | null): boolean {
  return role === 'senior_lecturer'
}

export const LUMINOVIA_TONES = [
  'blue',
  'sky',
  'mint',
  'yellow',
  'peach',
  'lilac',
  'pink',
  'slate',
] as const
export type LuminoviaTone = (typeof LUMINOVIA_TONES)[number]
export const luminoviaToneSchema = z.enum(LUMINOVIA_TONES)

export const PAYOUT_MODES = ['percent', 'fixed', 'daily'] as const
export type PayoutModeType = (typeof PAYOUT_MODES)[number]
export const payoutModeSchema = z.enum(PAYOUT_MODES)

export const COURSE_PAYOUT_MODES = ['auto', 'percent', 'fixed', 'daily'] as const
export type CoursePayoutMode = (typeof COURSE_PAYOUT_MODES)[number]
export const coursePayoutModeSchema = z.enum(COURSE_PAYOUT_MODES)

export const COURSE_STATUSES = ['draft', 'published', 'assigned', 'completed', 'cancelled'] as const
export type CourseStatus = (typeof COURSE_STATUSES)[number]
export const courseStatusSchema = z.enum(COURSE_STATUSES)

export const ACCESS_TYPES = ['company_credentials', 'meeting_link'] as const
export type AccessType = (typeof ACCESS_TYPES)[number]
export const accessTypeSchema = z.enum(ACCESS_TYPES)

export const FILE_CATEGORIES = ['cv', 'qualification', 'invoice', 'material', 'avatar'] as const
export type FileCategory = (typeof FILE_CATEGORIES)[number]
export const fileCategorySchema = z.enum(FILE_CATEGORIES)

export const SUPPORTED_CURRENCIES = ['EUR', 'USD', 'AUD', 'CHF'] as const
export type CurrencyCode = (typeof SUPPORTED_CURRENCIES)[number]
export const currencyCodeSchema = z.enum(SUPPORTED_CURRENCIES)

export const CLAIM_MODES = ['instant', 'apply'] as const
export type ClaimMode = (typeof CLAIM_MODES)[number]
export const claimModeSchema = z.enum(CLAIM_MODES)

export const CLIENT_BILLING_STATUSES = ['unbilled', 'invoiced', 'paid'] as const
export type ClientBillingStatus = (typeof CLIENT_BILLING_STATUSES)[number]
export const clientBillingStatusSchema = z.enum(CLIENT_BILLING_STATUSES)

export const CANCELLATION_BILLING_MODES = ['none', 'billable', 'no_fee'] as const
export type CancellationBillingMode = (typeof CANCELLATION_BILLING_MODES)[number]
export const cancellationBillingModeSchema = z.enum(CANCELLATION_BILLING_MODES)

export const CALENDAR_EVENT_KINDS = ['personal', 'blackout'] as const
export type CalendarEventKind = (typeof CALENDAR_EVENT_KINDS)[number]
export const calendarEventKindSchema = z.enum(CALENDAR_EVENT_KINDS)

/**
 * Coerces a euro form input (number or localized string such as "1.450,50", "1450,50", "1450.50")
 * into a safe non-negative integer cent amount (e.g. 145050).
 */
export const euroToCentsSchema = z.union([z.number(), z.string()]).transform((raw, ctx): number => {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'Amount must be a non-negative finite number',
      })
      return z.NEVER
    }
    const cents = Math.round(raw * 100)
    if (!Number.isSafeInteger(cents) || cents > 500_000_000) {
      ctx.addIssue({ code: 'custom', message: 'Amount exceeds allowed range (max 5,000,000.00)' })
      return z.NEVER
    }
    return cents
  }

  const trimmed = raw.trim().replace(/\s+/g, '')
  if (!trimmed) {
    ctx.addIssue({ code: 'custom', message: 'Amount is required' })
    return z.NEVER
  }

  let normalized = trimmed
  if (trimmed.includes(',') && trimmed.includes('.')) {
    if (trimmed.lastIndexOf(',') > trimmed.lastIndexOf('.')) {
      normalized = trimmed.replaceAll('.', '').replace(',', '.')
    } else {
      normalized = trimmed.replaceAll(',', '')
    }
  } else if (trimmed.includes(',')) {
    normalized = trimmed.replace(',', '.')
  }

  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) {
    ctx.addIssue({
      code: 'custom',
      message: 'Amount must be a non-negative euro value with at most 2 decimals',
    })
    return z.NEVER
  }

  const [eurosPart, decimalsPart = ''] = normalized.split('.')
  const cents = Number(eurosPart) * 100 + Number(decimalsPart.padEnd(2, '0'))
  if (!Number.isSafeInteger(cents) || cents < 0 || cents > 500_000_000) {
    ctx.addIssue({ code: 'custom', message: 'Amount exceeds allowed range (max 5,000,000.00)' })
    return z.NEVER
  }

  return cents
})

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export const isoDateSchema = z
  .string()
  .regex(ISO_DATE_RE, 'Date must be formatted as YYYY-MM-DD')
  .refine((value) => {
    const [yearStr, monthStr, dayStr] = value.split('-')
    const year = Number(yearStr)
    const month = Number(monthStr)
    const day = Number(dayStr)
    const probe = new Date(Date.UTC(year, month - 1, day))
    return (
      probe.getUTCFullYear() === year &&
      probe.getUTCMonth() === month - 1 &&
      probe.getUTCDate() === day
    )
  }, 'Date must be a valid calendar date')

export const timeHhMmSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time must be formatted as HH:mm')

const utcTimestampSchema = z.iso.datetime()

export const isoTimestampSchema = z
  .string()
  .trim()
  .max(64)
  .refine((v) => Number.isFinite(Date.parse(v)), 'Timestamp must be a valid ISO-8601 date/time')
  .transform((v) => new Date(v).toISOString())

/**
 * Accepts only http:// or https:// URLs and rejects javascript:, data:, vbscript:, etc.
 */
export function sanitizeHttpUrl(raw?: string | null): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed.href
  } catch {
    return null
  }
}

export function optionalHttpUrlSchema(maxLength = 500) {
  return z
    .string()
    .trim()
    .max(maxLength)
    .refine((val) => !val || sanitizeHttpUrl(val) !== null, {
      message: 'URL must start with http:// or https://',
    })
}

export const healthResponseSchema = z.object({
  ok: z.boolean(),
  version: z.string().min(3),
  database: z.object({
    journalMode: z.string(),
    foreignKeys: z.number(),
    sqliteVersion: z.string().optional(),
  }),
  timezone: z.literal('Europe/Berlin'),
  timestamp: utcTimestampSchema,
})

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function formatZodIssue(
  error: z.ZodError,
  fallback = 'Validation failed',
): { field: string; message: string } {
  const first = error.issues[0]
  if (!first) return { field: '', message: fallback }
  const field = first.path.join('.')
  return { field, message: field ? `${field}: ${first.message}` : first.message }
}

export function hasDefinedValue(obj: Record<string, unknown>): boolean {
  return Object.values(obj).some((v) => v !== undefined)
}

export function isValidPercentBps(
  mode: string | undefined,
  ...values: Array<number | null | undefined>
): boolean {
  return mode !== 'percent' || values.every((v) => v == null || v <= 10000)
}

export function createNonBlankPasswordSchema(
  minMsg = 'Password must be at least 8 characters',
  blankMsg = 'Password cannot consist only of whitespace',
) {
  return z
    .string()
    .min(8, minMsg)
    .max(200)
    .refine((v) => v.trim().length > 0, blankMsg)
}

export function safeTone(
  tone: string | null | undefined,
  fallback: LuminoviaTone = 'slate',
): LuminoviaTone {
  return tone && (LUMINOVIA_TONES as readonly string[]).includes(tone)
    ? (tone as LuminoviaTone)
    : fallback
}

export const CHROMATIC_TONES = [
  'blue',
  'mint',
  'lilac',
  'sky',
  'yellow',
  'peach',
  'pink',
] as const satisfies readonly LuminoviaTone[]
type ChromaticTone = (typeof CHROMATIC_TONES)[number]

const SEMANTIC_TONE_RULES: ReadonlyArray<{ tone: ChromaticTone; pattern: RegExp }> = [
  {
    tone: 'blue',
    pattern:
      /cloud|web|typescript|javascript|nuxt|vue|react|node|bun|software|architektur|architecture|code|dev|it\b|programm/i,
  },
  {
    tone: 'mint',
    pattern:
      /ki\b|ai\b|python|data|daten|security|cyber|sicherheit|wissenschaft|science|analyse|analytics|gesundheit/i,
  },
  {
    tone: 'lilac',
    pattern:
      /management|leadership|führung|projekt|consulting|beratung|strategie|recht|legal|compliance|agile|scrum|hr\b|personal/i,
  },
  {
    tone: 'sky',
    pattern:
      /kalender|calendar|onboarding|docker|kubernetes|linux|netzwerk|network|infra|devops|import|export|sql|datenbank/i,
  },
  {
    tone: 'yellow',
    pattern:
      /finanz|finance|bwl|buchhaltung|steuer|rechnung|invoice|controlling|wirtschaft|budget|kosten/i,
  },
  {
    tone: 'peach',
    pattern:
      /marketing|sales|vertrieb|kommunikation|workshop|training|praxis|seminar|coaching|kunden/i,
  },
  {
    tone: 'pink',
    pattern: /design|ux\b|ui\b|kreativ|medien|media|prüfung|exam|klausur|zertifikat|cert/i,
  },
]

function hashToneSeed(input: string): number {
  let hash = 0
  const normalized = input.trim().toLowerCase()
  for (let i = 0; i < normalized.length; i += 1) {
    hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0
  }
  return hash
}

function resolveSemanticTone(text: string): ChromaticTone | null {
  const normalized = text.trim()
  if (!normalized) return null
  for (const rule of SEMANTIC_TONE_RULES) {
    if (rule.pattern.test(normalized)) return rule.tone
  }
  return null
}

export function resolveAutoTone(
  seed: string,
  existingTones?: readonly (string | null | undefined)[],
): LuminoviaTone {
  const hash = hashToneSeed(seed)
  const semantic = resolveSemanticTone(seed)

  if (existingTones && existingTones.length > 0) {
    const counts = new Map<LuminoviaTone, number>()
    for (const tone of CHROMATIC_TONES) counts.set(tone, 0)
    for (const raw of existingTones) {
      if (raw && (CHROMATIC_TONES as readonly string[]).includes(raw)) {
        const key = raw as LuminoviaTone
        counts.set(key, (counts.get(key) ?? 0) + 1)
      }
    }
    let minCount = Number.POSITIVE_INFINITY
    for (const count of counts.values()) {
      if (count < minCount) minCount = count
    }
    const leastUsed = CHROMATIC_TONES.filter((t) => (counts.get(t) ?? 0) === minCount)
    if (semantic && leastUsed.includes(semantic)) return semantic
    return leastUsed[hash % leastUsed.length] ?? 'blue'
  }

  if (semantic) return semantic
  return CHROMATIC_TONES[hash % CHROMATIC_TONES.length] ?? 'blue'
}

export function buildLabelToneMap(
  labels: ReadonlyArray<{ name: string; tone: LuminoviaTone }>,
): Record<string, LuminoviaTone> {
  const map: Record<string, LuminoviaTone> = {}
  for (const label of labels) {
    map[label.name] = label.tone
    map[label.name.toLowerCase()] = label.tone
  }
  return map
}

export function resolveLabelTone(
  name: string,
  toneMap?: Record<string, LuminoviaTone>,
): LuminoviaTone {
  const mapped = toneMap?.[name] ?? toneMap?.[name.toLowerCase()]
  if (mapped && (LUMINOVIA_TONES as readonly string[]).includes(mapped)) return mapped
  return resolveAutoTone(name)
}

export function wikiCategoryTone(category?: string | null): LuminoviaTone {
  switch (category) {
    case 'workflow':
      return 'blue'
    case 'lecturers':
      return 'mint'
    case 'companies':
      return 'lilac'
    case 'billing':
      return 'yellow'
    case 'import_export':
      return 'sky'
    default:
      return 'blue'
  }
}

export function roleTone(role?: UserRole | string | null): LuminoviaTone {
  switch (role) {
    case 'admin':
      return 'blue'
    case 'manager':
      return 'lilac'
    case 'senior_lecturer':
      return 'yellow'
    case 'lecturer':
      return 'mint'
    case 'company':
      return 'sky'
    default:
      return 'slate'
  }
}

export function roleBadgeColor(
  role?: UserRole | string | null,
): 'primary' | 'secondary' | 'success' | 'warning' | 'info' | 'neutral' {
  switch (role) {
    case 'admin':
      return 'primary'
    case 'manager':
      return 'secondary'
    case 'senior_lecturer':
      return 'warning'
    case 'lecturer':
      return 'success'
    case 'company':
      return 'info'
    default:
      return 'neutral'
  }
}

export function fileCategoryTone(category?: string | null): LuminoviaTone {
  switch (category) {
    case 'cv':
      return 'blue'
    case 'qualification':
      return 'mint'
    case 'invoice':
      return 'yellow'
    case 'material':
      return 'lilac'
    default:
      return 'slate'
  }
}

export function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export function resolveStatusTone(status: string): LuminoviaTone {
  switch (status) {
    case 'published':
    case 'checked':
    case 'in_progress':
    case 'upcoming':
    case 'processing':
      return 'sky'
    case 'assigned':
    case 'invoiced':
    case 'current':
      return 'blue'
    case 'completed':
    case 'paid':
    case 'resolved':
      return 'mint'
    case 'cancelled_billable':
      return 'peach'
    case 'cancelled':
    case 'rejected':
    case 'failed':
      return 'pink'
    case 'open':
    case 'unbilled':
    case 'pending':
      return 'yellow'
    case 'template':
      return 'lilac'
    default:
      return 'slate'
  }
}
