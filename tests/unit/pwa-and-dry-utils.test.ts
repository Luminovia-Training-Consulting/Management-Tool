import { afterEach, describe, expect, test } from 'bun:test'
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { escapeHtml } from '../../server/dao/audit.dao'
import {
  clearChangeRequestsStore,
  readChangeRequestsFile,
  registerAuditStore,
  writeChangeRequestsFile,
  type AuditLogRecord,
} from '../../server/utils/audit-file'
import { formatShortIsoDate } from '../../shared/utils/dates'
import { formatPayoutValueInput, resolveCurrencyCode } from '../../shared/utils/money'
import {
  DEV_COMMIT_HASH,
  isNewerBuildAvailable,
  normalizeCommitHash,
} from '../../shared/utils/version'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('shared/utils/version', () => {
  test('normalizeCommitHash sanitizes, lowercases, truncates to 6 chars, and falls back to dev000', () => {
    expect(normalizeCommitHash('1665668ABCDEF')).toBe('166566')
    expect(normalizeCommitHash('  A1B2C3!!  ')).toBe('a1b2c3')
    expect(normalizeCommitHash('ab_12-cd')).toBe('ab_12-')
    expect(normalizeCommitHash('')).toBe(DEV_COMMIT_HASH)
    expect(normalizeCommitHash(null)).toBe(DEV_COMMIT_HASH)
    expect(normalizeCommitHash('!!!')).toBe(DEV_COMMIT_HASH)
  })

  test('isNewerBuildAvailable detects real mismatches and ignores dev000 or matching builds', () => {
    expect(isNewerBuildAvailable('111111', '222222')).toBe(true)
    expect(isNewerBuildAvailable('111111', '111111abcdef')).toBe(false)
    expect(isNewerBuildAvailable('AABBCC', 'aabbcc')).toBe(false)
    expect(isNewerBuildAvailable('dev000', '222222')).toBe(false)
    expect(isNewerBuildAvailable('111111', 'dev000')).toBe(false)
    expect(isNewerBuildAvailable('', '222222')).toBe(false)
  })
})

describe('shared/utils DRY formatting helpers', () => {
  test('formatShortIsoDate formats DE/EN dates and preserves short strings', () => {
    expect(formatShortIsoDate('2027-03-15', 'de')).toBe('15.03.2027')
    expect(formatShortIsoDate('2027-03-15T10:30:00Z', 'de')).toBe('15.03.2027')
    expect(formatShortIsoDate('2027-03-15', 'en')).toBe('2027-03-15')
    expect(formatShortIsoDate('', 'de')).toBe('')
    expect(formatShortIsoDate('2027', 'de')).toBe('2027')
  })

  test('formatPayoutValueInput formats percent/fixed values per locale with fallback', () => {
    expect(formatPayoutValueInput('percent', 6250, 'de')).toBe('62,5')
    expect(formatPayoutValueInput('percent', 6250, 'en')).toBe('62.5')
    expect(formatPayoutValueInput('fixed', 250000, 'de')).toBe('2500,00')
    expect(formatPayoutValueInput('fixed', 250000, 'en')).toBe('2500.00')
    expect(formatPayoutValueInput('auto', null, 'de', '50')).toBe('50')
    expect(formatPayoutValueInput('percent', undefined, 'de', '')).toBe('')
  })

  test('resolveCurrencyCode keeps supported currencies and defaults to EUR', () => {
    expect(resolveCurrencyCode('EUR')).toBe('EUR')
    expect(resolveCurrencyCode('USD')).toBe('USD')
    expect(resolveCurrencyCode('AUD')).toBe('AUD')
    expect(resolveCurrencyCode('CHF')).toBe('CHF')
    expect(resolveCurrencyCode('GBP')).toBe('EUR')
    expect(resolveCurrencyCode(null)).toBe('EUR')
    expect(resolveCurrencyCode(undefined)).toBe('EUR')
  })

  test('escapeHtml escapes all 5 HTML special characters and handles nullish/numeric input', () => {
    expect(escapeHtml(`<a href="x" onclick='y'>&</a>`)).toBe(
      '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;',
    )
    expect(escapeHtml(42)).toBe('42')
    expect(escapeHtml(null)).toBe('')
    expect(escapeHtml(undefined)).toBe('')
  })
})

describe('JSON file logging integration (audit.jsonl & change-requests.json)', () => {
  test('persists, survives malformed JSONL lines, deduplicates, and roundtrips change-requests.json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lum-json-log-'))
    tempDirs.push(dir)
    const dbKey = {}
    const dbPath = join(dir, 'luminovia.db')
    const store = registerAuditStore(dbKey, dbPath)

    const e1: AuditLogRecord = {
      id: 'audit-1',
      actorUserId: 'u1',
      actorEmail: 'admin@luminovia.test',
      actorRole: 'admin',
      action: 'course.created',
      entityType: 'course',
      entityId: 'c1',
      summary: 'Created course C1',
      detailsJson: JSON.stringify({ code: 'C-001' }),
      createdAt: '2027-01-01T10:00:00.000Z',
    }
    const e2: AuditLogRecord = {
      ...e1,
      id: 'audit-2',
      action: 'course.updated',
      summary: 'Updated course C1',
      createdAt: '2027-01-01T11:00:00.000Z',
    }

    store.recordEntry(e1)
    expect(store.filePath).toBe(join(dir, 'logs', 'audit.jsonl'))
    appendFileSync(store.filePath!, '{malformed-json-line\n', 'utf8')
    store.recordEntry(e2)

    const readBack = store.readEntries()
    expect(readBack.map((x) => x.id)).toEqual(['audit-2', 'audit-1'])

    const added = store.upsertEntries([e1, e2])
    expect(added).toBe(0)

    const removed = store.pruneOlderThan('2027-01-01T10:30:00.000Z')
    expect(removed).toBe(1)
    expect(store.readEntries().map((x) => x.id)).toEqual(['audit-2'])

    const cr = [{ id: 'cr-1', courseId: 'c1', status: 'pending' }]
    writeChangeRequestsFile(dbKey, cr)
    const crFile = join(dir, 'logs', 'change-requests.json')
    expect(JSON.parse(readFileSync(crFile, 'utf8'))).toEqual(cr)
    expect(readChangeRequestsFile<(typeof cr)[number]>(dbKey)).toEqual(cr)

    clearChangeRequestsStore(dbKey)
    expect(readChangeRequestsFile(dbKey)).toEqual([])
  })
})
