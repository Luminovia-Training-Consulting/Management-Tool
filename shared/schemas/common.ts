import { z } from 'zod'

export const USER_ROLES = ['admin', 'lecturer', 'company'] as const
export type UserRole = (typeof USER_ROLES)[number]

export const userRoleSchema = z.enum(USER_ROLES)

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
    if (!Number.isSafeInteger(cents)) {
      ctx.addIssue({ code: 'custom', message: 'Amount exceeds safe integer range' })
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
      // German format: 1.450,50
      normalized = trimmed.replaceAll('.', '').replace(',', '.')
    } else {
      // US/international format: 1,450.50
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
  if (!Number.isSafeInteger(cents) || cents < 0) {
    ctx.addIssue({ code: 'custom', message: 'Amount exceeds safe integer range' })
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

export const utcTimestampSchema = z.iso.datetime()

export const healthResponseSchema = z.object({
  ok: z.boolean(),
  database: z.object({
    journalMode: z.string(),
    foreignKeys: z.number(),
    sqliteVersion: z.string(),
  }),
  timezone: z.literal('Europe/Berlin'),
  timestamp: utcTimestampSchema,
})

export type HealthResponse = z.infer<typeof healthResponseSchema>
