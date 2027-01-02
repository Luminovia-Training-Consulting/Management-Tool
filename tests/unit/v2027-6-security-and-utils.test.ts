import { afterEach, describe, expect, test } from 'bun:test'
import { createEvent } from 'h3'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import { Readable } from 'node:stream'
import {
  assertMaxContentLength,
  assertRateLimit,
  clearRateLimit,
  getRateLimitClientIp,
  getSafeFilesDir,
  handleApiError,
  isShortSessionExpired,
  parseWithSchema,
  queryStringParam,
  readBoundedRawBody,
  recordRateLimitFailure,
  requireActor,
  requireAdminActor,
  requireManagementActor,
  resealSessionIfNeeded,
  resolvePublicAppBaseUrl,
  safeFilename,
  sessionConfigFor,
  toHttpStatusMessage,
} from '../../server/utils/api'
import csrfMiddleware from '../../server/middleware/01.csrf'
import {
  getCachedExchangeRates,
  getOrRefreshExchangeRates,
  resetExchangeRatesCache,
} from '../../server/utils/fx-rates'
import { sanitizeSmtpError, verifyAndSendTestEmail } from '../../server/utils/mailer'
import { DaoError } from '../../server/dao/audit.dao'
import { extractJsonFilesFromZip } from '../../shared/utils/zip'
import {
  createCompanySchema,
  createUserSchema,
  updateCompanySchema,
  updateLecturerPayoutSchema,
} from '../../shared/schemas/auth'
import {
  euroToCentsSchema,
  fileCategoryTone,
  resolveLabelTone,
  roleBadgeColor,
  safeTone,
  sanitizeHttpUrl,
} from '../../shared/schemas/common'
import { createCourseSchema, updateCourseSchema } from '../../shared/schemas/courses'
import { updateFileMetadataSchema, updateSystemSettingsSchema } from '../../shared/schemas/settings'
import { updateTicketStatusSchema, wikiArticleSchema } from '../../shared/schemas/support'
import { extractApiErrorCode, formatApiError } from '../../app/utils/error'
import { renderWikiMarkdown } from '../../app/utils/wiki-markdown'
import {
  buildImportExecutePayload,
  normalizeImportParseErrors,
} from '../../app/utils/import-wizard'
import { normMonth } from '../../app/utils/finance-charts'
import { APP_ROUTES, SIDEBAR_GROUPS } from '../../app/utils/navigation'

function makeMockEvent(opts: {
  method?: string
  url?: string
  headers?: Record<string, string>
  body?: Buffer | string
  remoteAddress?: string
}) {
  const socket = new Socket()
  Object.defineProperty(socket, 'remoteAddress', {
    value: opts.remoteAddress ?? '127.0.0.1',
    configurable: true,
  })
  const req = new IncomingMessage(socket)
  req.method = opts.method ?? 'GET'
  req.url = opts.url ?? '/api/test'
  req.headers = Object.fromEntries(
    Object.entries(opts.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
  )
  if (opts.body !== undefined) {
    const buf = Buffer.isBuffer(opts.body) ? opts.body : Buffer.from(opts.body, 'utf8')
    const stream = Readable.from([buf])
    req.push(buf)
    req.push(null)
    stream.destroy()
  } else {
    req.push(null)
  }
  const res = new ServerResponse(req)
  return createEvent(req, res)
}

import { afterAll } from 'bun:test'
import {
  createError as h3CreateError,
  getRequestHeader as h3GetRequestHeader,
  readRawBody as h3ReadRawBody,
} from 'h3'

const prevGetRequestHeader = (globalThis as Record<string, unknown>).getRequestHeader
const prevCreateError = (globalThis as Record<string, unknown>).createError
const prevReadRawBody = (globalThis as Record<string, unknown>).readRawBody
;(globalThis as Record<string, unknown>).getRequestHeader = h3GetRequestHeader
;(globalThis as Record<string, unknown>).createError = h3CreateError
;(globalThis as Record<string, unknown>).readRawBody = h3ReadRawBody

afterAll(() => {
  if (prevGetRequestHeader === undefined) {
    delete (globalThis as Record<string, unknown>).getRequestHeader
  } else {
    ;(globalThis as Record<string, unknown>).getRequestHeader = prevGetRequestHeader
  }
  if (prevCreateError === undefined) {
    delete (globalThis as Record<string, unknown>).createError
  } else {
    ;(globalThis as Record<string, unknown>).createError = prevCreateError
  }
  if (prevReadRawBody === undefined) {
    delete (globalThis as Record<string, unknown>).readRawBody
  } else {
    ;(globalThis as Record<string, unknown>).readRawBody = prevReadRawBody
  }
})

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
  resetExchangeRatesCache()
})

describe('v2027.6.0 server/utils/api.ts security & helpers', () => {
  test('sessionConfigFor & isShortSessionExpired enforce rememberMe and expiry bounds', () => {
    expect(sessionConfigFor(true).maxAge).toBe(60 * 60 * 24 * 30)
    expect(sessionConfigFor(false).maxAge).toBe(60 * 60 * 12)

    const now = Date.now()
    expect(
      isShortSessionExpired({
        rememberMe: true,
        loggedInAt: new Date(now - 100_000_000).toISOString(),
      }),
    ).toBe(false)
    expect(
      isShortSessionExpired({ rememberMe: false, loggedInAt: new Date(now - 1000).toISOString() }),
    ).toBe(false)
    expect(
      isShortSessionExpired({
        rememberMe: false,
        loggedInAt: new Date(now - (12 * 3600 + 60) * 1000).toISOString(),
      }),
    ).toBe(true)
    expect(isShortSessionExpired({ rememberMe: false })).toBe(false)
  })

  test('toHttpStatusMessage, safeFilename, getSafeFilesDir, queryStringParam & resolvePublicAppBaseUrl', () => {
    expect(toHttpStatusMessage('Öffentlichkeit\r\nBad')).not.toContain('\n')
    expect(toHttpStatusMessage('')).toBe('Request Error')
    expect(safeFilename('../../etc/passwd')).not.toContain('..')
    expect(safeFilename('')).toBe('file')
    expect(getSafeFilesDir().length).toBeGreaterThan(0)
    expect(queryStringParam('hello')).toBe('hello')
    expect(queryStringParam(['a', 'b'])).toBe('a')
    expect(queryStringParam(undefined)).toBeUndefined()
    const g = globalThis as Record<string, unknown>
    const prevUseRuntimeConfig = g.useRuntimeConfig
    const prevAppUrl = process.env.APP_URL
    const prevSiteDomain = process.env.SITE_DOMAIN
    try {
      delete process.env.APP_URL
      delete process.env.SITE_DOMAIN
      g.useRuntimeConfig = () => ({ public: { appUrl: 'https://cms.luminovia.org/' } })
      expect(resolvePublicAppBaseUrl()).toBe('https://cms.luminovia.org')

      process.env.SITE_DOMAIN = 'portal.luminovia.org, cms.luminovia.org'
      expect(resolvePublicAppBaseUrl()).toBe('https://portal.luminovia.org')

      process.env.APP_URL = 'https://custom.luminovia.org///'
      expect(resolvePublicAppBaseUrl()).toBe('https://custom.luminovia.org')
    } finally {
      if (prevUseRuntimeConfig === undefined) delete g.useRuntimeConfig
      else g.useRuntimeConfig = prevUseRuntimeConfig
      if (prevAppUrl === undefined) delete process.env.APP_URL
      else process.env.APP_URL = prevAppUrl
      if (prevSiteDomain === undefined) delete process.env.SITE_DOMAIN
      else process.env.SITE_DOMAIN = prevSiteDomain
    }
  })

  test('requireActor, requireManagementActor, requireAdminActor & resealSessionIfNeeded enforce auth/RBAC/sliding reseal', async () => {
    const g = globalThis as Record<string, unknown>
    const saved = {
      getCookie: g.getCookie,
      getUserSession: g.getUserSession,
      replaceUserSession: g.replaceUserSession,
      clearUserSession: g.clearUserSession,
    }
    try {
      let cleared = 0
      let replacedCalls: Array<{ maxAge: number; name: string }> = []
      let currentCookie: string | undefined = undefined
      let currentSession: Record<string, unknown> = {}

      g.getCookie = () => currentCookie
      g.getUserSession = async () => currentSession
      g.clearUserSession = async () => {
        cleared += 1
      }
      g.replaceUserSession = async (
        _ev: unknown,
        data: { user: { name: string } },
        cfg: { maxAge: number },
      ) => {
        replacedCalls.push({ maxAge: cfg.maxAge, name: data.user.name })
      }

      const verifiedAdmin = {
        id: 'u1',
        email: 'a@luminovia.org',
        name: 'Admin Updated',
        role: 'admin' as const,
        isActive: true,
        companyId: null,
        companyName: null,
        companyIsActive: true,
        isLecturer: false,
        canBookCourses: false,
        avatarFileId: null,
        sessionVersion: 1,
      }

      // 1. Missing cookie -> 401
      await expect(requireActor(makeMockEvent({ url: '/api/courses' }))).rejects.toMatchObject({
        statusCode: 401,
      })

      // 2. Expired short session -> clears session & throws 401
      currentCookie = 'sealed-cookie'
      currentSession = {
        user: { id: 'u1', sessionVersion: 1, name: 'Admin' },
        rememberMe: false,
        loggedInAt: new Date(Date.now() - 13 * 3600 * 1000).toISOString(),
      }
      await expect(requireActor(makeMockEvent({ url: '/api/courses' }))).rejects.toMatchObject({
        statusCode: 401,
      })
      expect(cleared).toBe(1)

      // 3. Stale refreshedAt triggers reseal (rememberMe: true and rememberMe: false branches)
      const shortResealed = await resealSessionIfNeeded(
        makeMockEvent({ url: '/api/courses' }),
        {
          user: { id: 'u1', sessionVersion: 1, name: 'Admin' },
          rememberMe: false,
          loggedInAt: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
          refreshedAt: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
        } as never,
        verifiedAdmin,
      )
      expect(shortResealed).toBe(true)
      expect(replacedCalls[0]?.maxAge).toBeLessThan(12 * 3600)

      // 4. Role checks: admin passes both; manager fails requireAdminActor; lecturer fails requireManagementActor
      replacedCalls = []
      const adminEv = makeMockEvent({ url: '/api/admin/settings' })
      adminEv.context._verifiedSessionUser = verifiedAdmin
      currentSession = {
        user: { id: 'u1', sessionVersion: 1, name: 'Old Name' },
        rememberMe: true,
        loggedInAt: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
        refreshedAt: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
      }
      const adminActor = await requireAdminActor(adminEv)
      expect(adminActor.role).toBe('admin')
      expect(replacedCalls.length).toBe(1)

      const mgrEv = makeMockEvent({ url: '/api/admin/settings' })
      mgrEv.context._verifiedSessionUser = { ...verifiedAdmin, role: 'manager' }
      await expect(requireAdminActor(mgrEv)).rejects.toMatchObject({ statusCode: 403 })
      expect((await requireManagementActor(mgrEv)).role).toBe('manager')

      const lecEv = makeMockEvent({ url: '/api/admin/logs' })
      lecEv.context._verifiedSessionUser = { ...verifiedAdmin, role: 'lecturer' }
      await expect(requireManagementActor(lecEv)).rejects.toMatchObject({ statusCode: 403 })
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete g[k]
        else g[k] = v
      }
    }
  })

  test('getRateLimitClientIp parses X-Forwarded-For right-to-left and rate limits enforce 429', () => {
    const ev1 = makeMockEvent({
      headers: { 'x-forwarded-for': '198.51.100.1, 203.0.113.5, 10.0.0.1' },
      remoteAddress: '127.0.0.1',
    })
    expect(getRateLimitClientIp(ev1)).toBe('203.0.113.5')

    const ev2 = makeMockEvent({ remoteAddress: '192.0.2.9' })
    expect(getRateLimitClientIp(ev2)).toBe('192.0.2.9')

    const key = 'test-rate-limit-v2027-6'
    clearRateLimit(key)
    expect(() => assertRateLimit(key, 2, 60_000)).not.toThrow()
    recordRateLimitFailure(key, 60_000)
    recordRateLimitFailure(key, 60_000)
    expect(() => assertRateLimit(key, 2, 60_000)).toThrow(/Zu viele/i)
    clearRateLimit(key)
    expect(() => assertRateLimit(key, 2, 60_000)).not.toThrow()
  })

  test('assertMaxContentLength & readBoundedRawBody enforce 413 PAYLOAD_TOO_LARGE', async () => {
    const okEvent = makeMockEvent({
      method: 'POST',
      headers: { 'content-length': '12' },
      body: '{"ok":true}\n',
    })
    expect(() => assertMaxContentLength(okEvent, 64)).not.toThrow()
    const buf = await readBoundedRawBody(okEvent, 64)
    expect(buf.toString('utf8').trim()).toBe('{"ok":true}')

    const bigHeaderEvent = makeMockEvent({
      method: 'POST',
      headers: { 'content-length': '99999' },
      body: '{}',
    })
    expect(() => assertMaxContentLength(bigHeaderEvent, 128)).toThrow()

    const bigStreamEvent = makeMockEvent({ method: 'POST' })
    Object.defineProperty(bigStreamEvent, 'web', {
      value: {
        request: new Request('https://cms.luminovia.org/api/import/execute', {
          method: 'POST',
          body: 'x'.repeat(256),
        }),
      },
      configurable: true,
    })
    await expect(readBoundedRawBody(bigStreamEvent, 64)).rejects.toThrow()
  })

  test('parseWithSchema & handleApiError map ZodError, DaoError, and generic errors cleanly', () => {
    expect(parseWithSchema(euroToCentsSchema, '1250,50')).toBe(125050)
    expect(() => parseWithSchema(euroToCentsSchema, 'not-a-number')).toThrow()

    expect(() => handleApiError(new DaoError(409, 'NON_BILLABLE_COURSE', 'Not billable'))).toThrow(
      /Not billable/,
    )
    expect(() => handleApiError(new Error('unexpected failure'))).toThrow()
  })
})

describe('v2027.6.0 CSRF middleware (server/middleware/01.csrf.ts)', () => {
  test('allows safe GET, non-API routes, and matching Origin while blocking cross-site mutating requests', () => {
    expect(() =>
      csrfMiddleware(
        makeMockEvent({
          method: 'GET',
          url: '/api/courses',
          headers: { origin: 'https://evil.example' },
        }),
      ),
    ).not.toThrow()

    expect(() =>
      csrfMiddleware(
        makeMockEvent({
          method: 'POST',
          url: '/login',
          headers: { origin: 'https://evil.example' },
        }),
      ),
    ).not.toThrow()

    // CLI/API client without Origin or Sec-Fetch-Site allowed
    expect(() =>
      csrfMiddleware(makeMockEvent({ method: 'POST', url: '/api/courses' })),
    ).not.toThrow()

    // Matching Origin allowed
    expect(() =>
      csrfMiddleware(
        makeMockEvent({
          method: 'POST',
          url: '/api/courses',
          headers: {
            host: 'cms.luminovia.org',
            origin: 'https://cms.luminovia.org',
            'sec-fetch-site': 'same-origin',
          },
        }),
      ),
    ).not.toThrow()

    // Cross-site Sec-Fetch-Site rejected
    expect(() =>
      csrfMiddleware(
        makeMockEvent({
          method: 'DELETE',
          url: '/api/courses/1',
          headers: { 'sec-fetch-site': 'cross-site' },
        }),
      ),
    ).toThrow(/Cross-site/i)

    // Null origin rejected
    expect(() =>
      csrfMiddleware(
        makeMockEvent({
          method: 'POST',
          url: '/api/courses',
          headers: { origin: 'null' },
        }),
      ),
    ).toThrow(/Invalid request origin/i)

    // Mismatched origin rejected
    expect(() =>
      csrfMiddleware(
        makeMockEvent({
          method: 'PATCH',
          url: '/api/courses/1',
          headers: { host: 'cms.luminovia.org', origin: 'https://attacker.example' },
        }),
      ),
    ).toThrow(/Cross-origin/i)
  })
})

describe('v2027.6.0 fx-rates.ts & mailer.ts', () => {
  test('fx-rates fetches live rates, caches them, and falls back gracefully on error or partial payload', async () => {
    resetExchangeRatesCache()
    let calls = 0
    globalThis.fetch = (async () => {
      calls++
      return new Response(JSON.stringify({ rates: { USD: 1.11, AUD: 1.66, CHF: 0.94 } }), {
        status: 200,
      })
    }) as unknown as typeof fetch

    const live = await getOrRefreshExchangeRates(true)
    expect(live.source).toBe('live')
    expect(live.rates.USD).toBe(1.11)
    expect(getCachedExchangeRates().CHF).toBe(0.94)

    // Cache hit avoids second fetch
    const cached = await getOrRefreshExchangeRates(false)
    expect(cached.rates.USD).toBe(1.11)
    expect(calls).toBe(1)

    // Partial payload yields fallback source
    resetExchangeRatesCache()
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ rates: { USD: 1.2 } }), {
        status: 200,
      })) as unknown as typeof fetch
    const partial = await getOrRefreshExchangeRates(true)
    expect(partial.source).toBe('fallback')
    expect(partial.rates.USD).toBe(1.2)

    // Network failure falls back to default EUR rates
    resetExchangeRatesCache()
    globalThis.fetch = (async () => {
      throw new Error('offline')
    }) as unknown as typeof fetch
    const fb = await getOrRefreshExchangeRates(true)
    expect(fb.source).toBe('fallback')
    expect(fb.rates.EUR).toBe(1)
  })

  test('mailer.ts scrubs raw, URL-encoded, and Base64 SMTP credentials and diagnoses connection errors', async () => {
    const pass = 'S3cr!t/Pass=99'
    const user = 'smtp@luminovia.org'
    const rawMsg = [
      pass,
      encodeURIComponent(pass),
      Buffer.from(pass, 'utf8').toString('base64'),
      Buffer.from(`\0${user}\0${pass}`, 'utf8').toString('base64'),
    ].join(' | ')
    const scrubbed = sanitizeSmtpError(new Error(rawMsg), { user, pass })
    expect(scrubbed).not.toContain(pass)
    expect(scrubbed).not.toContain(encodeURIComponent(pass))
    expect(scrubbed).not.toContain(Buffer.from(pass, 'utf8').toString('base64'))
    expect(scrubbed).toContain('***')

    // Unreachable localhost port triggers SMTP_SEND_FAILED diagnosis without leaking password
    await expect(
      verifyAndSendTestEmail(
        {
          host: '127.0.0.1',
          port: 1,
          secure: false,
          user,
          pass,
          from: 'noreply@luminovia.org',
        },
        'test@example.com',
      ),
    ).rejects.toMatchObject({ statusCode: 502, code: 'SMTP_SEND_FAILED' })
  })
})

describe('v2027.6.0 zip.ts & shared schemas', () => {
  test('extractJsonFilesFromZip rejects malformed buffers and > 65535 entry count claims', () => {
    expect(() => extractJsonFilesFromZip(Buffer.from('not a zip file'))).toThrow()

    // Minimal EOCD with claimed 65535 entries triggers guard
    const eocd = Buffer.alloc(22)
    eocd.writeUInt32LE(0x06054b50, 0)
    eocd.writeUInt16LE(0xffff, 10)
    eocd.writeUInt32LE(100, 12)
    eocd.writeUInt32LE(0, 16)
    expect(() => extractJsonFilesFromZip(eocd)).toThrow(/ZIP/i)
  })

  test('shared schema refinements and helper utilities validate cleanly', () => {
    expect(sanitizeHttpUrl('https://meet.luminovia.org/room')).toBe(
      'https://meet.luminovia.org/room',
    )
    expect(sanitizeHttpUrl('javascript:alert(1)')).toBeNull()
    expect(resolveLabelTone('Cloud')).toBeTruthy()
    expect(safeTone('invalid' as never, 'mint')).toBe('mint')
    expect(roleBadgeColor('admin')).toBeTruthy()
    expect(fileCategoryTone('invoice')).toBeTruthy()

    expect(
      createUserSchema.safeParse({
        email: 'new-lec@luminovia.org',
        name: 'New Lec',
        role: 'lecturer',
        password: 'Password123!',
      }).success,
    ).toBe(true)
    expect(
      createUserSchema.safeParse({
        email: 'co@luminovia.org',
        name: 'Company User',
        role: 'company',
        password: '123',
      }).success,
    ).toBe(false)
    expect(
      updateLecturerPayoutSchema.safeParse({ payoutMode: 'percent', payoutValue: 15000 }).success,
    ).toBe(false)
    expect(
      createCompanySchema.safeParse({
        code: 'ACME',
        name: 'ACME GmbH',
        contactPerson: 'Max',
        contactEmail: 'max@acme.test',
        phone: '+49 40 1234',
      }).success,
    ).toBe(true)
    expect(
      updateCompanySchema.safeParse({
        name: 'ACME',
        website: 'javascript:alert(1)',
      }).success,
    ).toBe(false)

    expect(
      createCourseSchema.safeParse({
        companyId: 'co-1',
        title: 'TypeScript Mastery',
        description: 'Full workshop',
        status: 'draft',
        sessions: [
          {
            startDate: '2027-06-01',
            endDate: '2027-06-02',
            startTime: '09:00',
            endTime: '17:00',
            label: 'Day 1-2',
          },
        ],
        companyPriceCents: 200000,
      }).success,
    ).toBe(true)
    expect(
      updateCourseSchema.safeParse({
        freeCancellationUntil: 'not-a-date',
      }).success,
    ).toBe(false)

    expect(
      updateSystemSettingsSchema.safeParse({
        smtpHost: 'smtp.hostinger.com',
        smtpPort: 587,
        smtpSecure: false,
      }).success,
    ).toBe(true)
    expect(
      updateFileMetadataSchema.safeParse({
        category: 'material',
        label: 'Slides Day 1',
      }).success,
    ).toBe(true)

    expect(
      updateTicketStatusSchema.safeParse({ status: 'resolved', assignedToUserId: null }).success,
    ).toBe(true)
    expect(
      wikiArticleSchema.safeParse({
        slug: 'test-article',
        category: 'workflow',
        titleDe: 'Titel',
        titleEn: 'Title',
        summaryDe: 'Kurz',
        summaryEn: 'Short',
        bodyDe: 'Inhalt',
        bodyEn: 'Body',
      }).success,
    ).toBe(true)
  })
})

describe('v2027.6.0 frontend utils (error, wiki-markdown, import-wizard, finance-charts, navigation)', () => {
  test('formatApiError covers new error codes, Zod issues, fieldErrors, SMTP detail, and HTTP fallbacks', () => {
    expect(extractApiErrorCode({ data: { code: 'CSRF_REJECTED' } })).toBe('CSRF_REJECTED')
    expect(formatApiError({ data: { code: 'CSRF_REJECTED' } }, 'de')).toContain(
      'Sicherheitsprüfung',
    )
    expect(formatApiError({ data: { code: 'PAYLOAD_TOO_LARGE' } }, 'en')).toContain('size')
    expect(formatApiError({ data: { code: 'NON_BILLABLE_COURSE' } }, 'de')).toContain('stornierte')
    expect(formatApiError({ data: { code: 'TEMPLATE_COMPANY_MISMATCH' } }, 'en')).toContain(
      'company',
    )
    expect(formatApiError({ data: { code: 'INVALID_FREE_CANCELLATION_DATE' } }, 'de')).toContain(
      'ungültig',
    )
    expect(
      formatApiError({ data: { code: 'CALENDAR_OVERLAP', message: 'KRS-2027-001' } }, 'de'),
    ).toContain('KRS-2027-001')
    expect(
      formatApiError({ data: { code: 'SMTP_SEND_FAILED', message: 'EAUTH 535 failed' } }, 'en'),
    ).toBe('EAUTH 535 failed')
    expect(
      formatApiError(
        {
          data: {
            code: 'VALIDATION_ERROR',
            issues: [{ path: ['email'], message: 'Invalid email' }],
          },
        },
        'en',
      ),
    ).toContain('Email: Invalid email')
    expect(
      formatApiError(
        {
          data: {
            code: 'VALIDATION_ERROR',
            formErrors: ['Form invalid'],
            fieldErrors: { title: ['Too short'] },
          },
        },
        'en',
      ),
    ).toContain('Title: Too short')
    expect(formatApiError({ statusCode: 401 }, 'de')).toContain('Sitzung')
    expect(formatApiError({ statusCode: 403 }, 'en')).toContain('permission')
    expect(formatApiError({ statusCode: 404 }, 'en')).toContain('not found')
    expect(formatApiError({ statusCode: 500 }, 'en')).toContain('server error')
  })

  test('renderWikiMarkdown renders headings, tables, code fences, lists, blockquotes & strips unsafe URLs', () => {
    const md = [
      '# Heading 1',
      '## Heading 2',
      '> Blockquote line',
      '- Bullet one',
      '- Bullet two',
      '1. First',
      '2. Second',
      '',
      '| Role | Access |',
      '| --- | --- |',
      '| Admin | Full |',
      '',
      '```ts',
      'const x = "<script>"',
      '```',
      '',
      '[Safe](https://luminovia.org) and [Evil](javascript:alert(1)) and **bold** and `code`',
    ].join('\n')
    const html = renderWikiMarkdown(md)
    expect(html).toContain('<h2')
    expect(html).toContain('<h3')
    expect(html).toContain('<blockquote')
    expect(html).toContain('<ul')
    expect(html).toContain('<ol')
    expect(html).toContain('table class="wiki-table"')
    expect(html).toContain('&lt;script&gt;')
    expect(html).toContain('href="https://luminovia.org/')
    expect(html).not.toContain('javascript:')
  })

  test('import-wizard payload builder, finance-charts normMonth & navigation constants', () => {
    const errs = normalizeImportParseErrors(
      [
        { file: 'a.json', title: 'Course A', message: 'bad date' },
        { index: 2, message: 'missing title' },
      ],
      'fallback.json',
    )
    expect(errs).toHaveLength(2)
    expect(errs[0]?.sourceFile).toBe('a.json')
    expect(errs[1]?.sourceFile).toBe('fallback.json')

    const baseRow = {
      title: 'Demo',
      description: '',
      sessions: [
        {
          startDate: '2027-07-01',
          endDate: '2027-07-01',
          startTime: '09:00',
          endTime: '17:00',
          label: '',
        },
      ],
      selected: true,
      clientKey: 'r1',
      companyName: 'ACME',
      companyCode: 'ACME',
      companyContactPerson: 'Max',
      companyContactEmail: 'max@acme.test',
      companyPhone: '+49 40 123',
      lecturerName: 'Dr. Test',
      lecturerEmail: 'lec@acme.test',
      lecturerRole: 'senior_lecturer' as const,
      overrideCompanyId: '__global__',
      overrideLecturerId: '__none__',
      overrideTargetMode: '__global__',
    }

    const payload = buildImportExecutePayload({
      rows: [baseRow],
      globalTargetMode: 'draft',
      globalCompanyId: '__none__',
      globalLecturerId: '__none__',
      autoCreateCompanies: true,
      autoCreateCompanyAccounts: true,
      autoCreateLecturers: false,
      skipDuplicates: true,
      initialErrors: errs,
      isCompany: false,
      isManagement: true,
      userCompanyId: null,
    })
    expect(payload.skipDuplicates).toBe(true)
    expect(payload.autoCreateLecturers).toBe(false)
    expect(payload.items[0]?.overrideLecturerId).toBeNull()
    expect(payload.items[0]?.lecturerRole).toBe('senior_lecturer')

    const explicitPayload = buildImportExecutePayload({
      isCompany: false,
      isManagement: true,
      userCompanyId: null,
      initialErrors: errs,
      rows: [
        {
          ...baseRow,
          overrideCompanyId: '__none__',
          overrideLecturerId: 'lec-explicit',
          overrideTargetMode: 'published',
        },
        {
          ...baseRow,
          clientKey: 'r2',
          overrideCompanyId: 'comp-explicit',
          overrideLecturerId: '__global__',
          overrideTargetMode: '__global__',
        },
      ],
      globalTargetMode: 'published',
      globalCompanyId: 'comp-1',
      globalLecturerId: 'lec-1',
      autoCreateCompanies: false,
      autoCreateCompanyAccounts: false,
      autoCreateLecturers: false,
      skipDuplicates: false,
    })
    expect(explicitPayload.globalCompanyId).toBe('comp-1')
    expect(explicitPayload.globalLecturerId).toBe('lec-1')
    expect(explicitPayload.items[0]?.overrideCompanyId).toBeNull()
    expect(explicitPayload.items[0]?.overrideLecturerId).toBe('lec-explicit')
    expect(explicitPayload.items[0]?.overrideTargetMode).toBe('published')
    expect(explicitPayload.items[1]?.overrideCompanyId).toBe('comp-explicit')

    const companyPayload = buildImportExecutePayload({
      isCompany: true,
      isManagement: false,
      userCompanyId: 'comp-own',
      initialErrors: [],
      rows: [baseRow],
      globalTargetMode: 'draft',
      globalCompanyId: 'other',
      globalLecturerId: 'lec-1',
      autoCreateCompanies: true,
      autoCreateCompanyAccounts: true,
      autoCreateLecturers: true,
      skipDuplicates: true,
    })
    expect(companyPayload.globalCompanyId).toBe('comp-own')
    expect(companyPayload.globalLecturerId).toBeUndefined()
    expect(companyPayload.autoCreateCompanies).toBe(false)

    expect(normMonth('2027-03')).toBe('03')
    expect(normMonth('7')).toBe('07')
    expect(APP_ROUTES.length).toBeGreaterThanOrEqual(8)
    expect(SIDEBAR_GROUPS.length).toBeGreaterThanOrEqual(2)
  })
})
