import { describe, expect, test } from 'bun:test'
import { euroToCentsSchema, isoDateSchema, userRoleSchema } from '../../shared/schemas/common'
import { formatBerlinDate } from '../../shared/utils/dates'

describe('shared schemas & Europe/Berlin date helpers', () => {
  test('euroToCentsSchema converts numeric and localized strings into integer cents', () => {
    expect(euroToCentsSchema.parse(1450)).toBe(145000)
    expect(euroToCentsSchema.parse('1450,00')).toBe(145000)
    expect(euroToCentsSchema.parse('1.450,50')).toBe(145050)
    expect(euroToCentsSchema.parse('1450.99')).toBe(145099)
    expect(euroToCentsSchema.parse('1,450.25')).toBe(145025)
    expect(euroToCentsSchema.parse(0)).toBe(0)
  })

  test('euroToCentsSchema rejects negative and invalid values', () => {
    expect(euroToCentsSchema.safeParse(-1).success).toBe(false)
    expect(euroToCentsSchema.safeParse('-10.00').success).toBe(false)
    expect(euroToCentsSchema.safeParse('').success).toBe(false)
    expect(euroToCentsSchema.safeParse('abc').success).toBe(false)
    expect(euroToCentsSchema.safeParse('12.345').success).toBe(false)
  })

  test('isoDateSchema validates strict YYYY-MM-DD calendar dates', () => {
    expect(isoDateSchema.parse('2026-12-28')).toBe('2026-12-28')
    expect(isoDateSchema.safeParse('2026-02-30').success).toBe(false)
    expect(isoDateSchema.safeParse('28.12.2026').success).toBe(false)
  })

  test('userRoleSchema allows only admin, lecturer, and company', () => {
    expect(userRoleSchema.parse('admin')).toBe('admin')
    expect(userRoleSchema.parse('lecturer')).toBe('lecturer')
    expect(userRoleSchema.parse('company')).toBe('company')
    expect(userRoleSchema.safeParse('superadmin').success).toBe(false)
  })

  test('formatBerlinDate formats UTC instants in Europe/Berlin timezone', () => {
    // 2026-03-31 22:30 UTC is 2026-04-01 00:30 CEST (Europe/Berlin)
    expect(formatBerlinDate(new Date('2026-03-31T22:30:00.000Z'))).toBe('2026-04-01')
    // 2026-01-15 22:30 UTC is 2026-01-15 23:30 CET (Europe/Berlin)
    expect(formatBerlinDate(new Date('2026-01-15T22:30:00.000Z'))).toBe('2026-01-15')
  })
})
