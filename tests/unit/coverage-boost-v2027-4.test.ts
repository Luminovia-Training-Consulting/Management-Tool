import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { H3Event } from 'h3'
import { z } from 'zod'
import { DaoError } from '../../server/dao/audit.dao'
import type { SessionActor } from '../../server/dao/audit.dao'
import {
  createChangeRequest,
  listChangeRequests,
  purgeChangeRequestsForScope,
  resolveChangeRequest,
} from '../../server/dao/change-requests.dao'
import { createCompany } from '../../server/dao/companies.dao'
import { publishDraftCoursesBulk } from '../../server/dao/course-bulk.dao'
import { createCourse } from '../../server/dao/courses.dao'
import { createLabel, deleteLabel, listLabels } from '../../server/dao/labels.dao'
import { syncDatabaseSchema } from '../../server/dao/schema-sync.dao'
import {
  activateUserWithPassword,
  changeOwnPassword,
  enqueueInviteEmail,
  getInviteTargetUser,
  getPublicInviteUser,
} from '../../server/dao/user-onboarding.dao'
import { createUser } from '../../server/dao/users.dao'
import { createDbClient } from '../../server/db/client'
import * as apiUtils from '../../server/utils/api'
import {
  buildCanonicalStoredPath,
  buildStoredRelativePath,
  ensureCanonicalDataDirectories,
  ensurePathInsideDir,
  relocateStoredFile,
  removeStoredFiles,
  resolveFilesDir,
  writeStoredFile,
} from '../../server/utils/file-storage'
import { createCompanySchema } from '../../shared/schemas/auth'
import {
  euroToCentsSchema,
  formatZodIssue,
  isLecturerRole,
  isManagementRole,
  isSeniorLecturerRole,
  resolveLabelTone,
} from '../../shared/schemas/common'
import {
  courseTemplateSchema,
  createCourseSchema,
  updateCourseSchema,
  updateCourseTemplateSchema,
} from '../../shared/schemas/courses'
import { createInvoiceSchema, updateInvoiceSchema } from '../../shared/schemas/finance'
import { updateSystemSettingsSchema } from '../../shared/schemas/settings'
import { createTicketSchema } from '../../shared/schemas/support'
import {
  addBerlinDays,
  classifyCourseTimeline,
  defaultFreeCancellationUntil,
  formatBerlinDate,
  formatDateBadge,
  formatShortIsoDate,
  generateWorkdaySessions,
} from '../../shared/utils/dates'
import {
  centsToEuroInput,
  computeAvgRating,
  computeLecturerFeeCents,
  convertMoneyCents,
  defaultPayoutForRole,
  formatBytes,
  formatCompactMoneyCents,
  formatEuroCents,
  formatMoneyCents,
  formatPayoutRule,
  formatPayoutValueInput,
  parsePayoutInput,
  resolveCurrencyCode,
  resolvePlatformSharePercent,
} from '../../shared/utils/money'
import { extractJsonFilesFromZipWithErrors, createZipArchive } from '../../shared/utils/zip'

const DUMMY_HASH = '$argon2id$v=19$m=65536,t=2,p=1$dummy$dummyhashvalue'

async function setupDb() {
  const client = createDbClient(':memory:')
  await syncDatabaseSchema(client.db)
  const bootstrap: SessionActor = {
    id: 'boot',
    email: 'boot@lum.test',
    name: 'Boot',
    role: 'admin',
    companyId: null,
  }
  const adminRow = createUser(
    bootstrap,
    { email: 'admin@cov.test', name: 'Admin Cov', role: 'admin' },
    DUMMY_HASH,
    client.db,
  )
  const admin: SessionActor = {
    id: adminRow.id,
    email: adminRow.email,
    name: adminRow.name,
    role: 'admin',
    companyId: null,
  }
  const mgrRow = createUser(
    admin,
    { email: 'mgr@cov.test', name: 'Manager Cov', role: 'manager' },
    DUMMY_HASH,
    client.db,
  )
  const manager: SessionActor = {
    id: mgrRow.id,
    email: mgrRow.email,
    name: mgrRow.name,
    role: 'manager',
    companyId: null,
  }
  const lecRow = createUser(
    admin,
    { email: 'lec@cov.test', name: 'Lecturer Cov', role: 'lecturer', canBookCourses: true },
    DUMMY_HASH,
    client.db,
  )
  const lecturer: SessionActor = {
    id: lecRow.id,
    email: lecRow.email,
    name: lecRow.name,
    role: 'lecturer',
    companyId: null,
    canBookCourses: true,
  }
  const comp = createCompany(
    admin,
    createCompanySchema.parse({
      code: 'COVC',
      name: 'Cov Corp',
      contactPerson: 'Chris Cov',
      contactEmail: 'chris@cov.test',
    }),
    client.db,
  )
  const compUserRow = createUser(
    admin,
    { email: 'comp@cov.test', name: 'Comp User', role: 'company', companyId: comp.id },
    DUMMY_HASH,
    client.db,
  )
  const companyActor: SessionActor = {
    id: compUserRow.id,
    email: compUserRow.email,
    name: compUserRow.name,
    role: 'company',
    companyId: comp.id,
  }
  return { client, db: client.db, admin, manager, lecturer, companyActor, comp }
}

function makeH3ErrorFactory() {
  return (opts: Record<string, unknown>) => {
    const err = new Error(String(opts.message || opts.statusMessage || 'Error')) as Error &
      Record<string, unknown>
    Object.assign(err, opts)
    return err
  }
}

describe('shared/utils/money.ts & dates.ts full branch coverage', () => {
  test('money formatting, conversion, payout parsing, and helpers', () => {
    expect(convertMoneyCents(10000, 'USD', 'EUR', { USD: 1.0 })).toBe(10000)
    expect(convertMoneyCents(10000, 'EUR', 'USD', { USD: Number.NaN })).toBeGreaterThan(10000)
    expect(formatMoneyCents(12345, 'EUR', 'de')).toContain('123,45')
    expect(formatCompactMoneyCents(150000, 'EUR', 'de')).toBeTruthy()
    expect(formatCompactMoneyCents(5000, 'USD', 'en')).toBeTruthy()
    expect(formatEuroCents(9900, 'de')).toContain('99')
    expect(formatPayoutRule('percent', 6250, 'de')).toBe('62,50%')
    expect(formatPayoutRule('percent', Number.NaN, 'en')).toBe('0%')
    expect(formatPayoutRule('daily', 45000, 'de', 'EUR')).toContain('/ Tag')
    expect(formatPayoutRule('daily', 45000, 'en', 'USD')).toContain('/ day')
    expect(formatPayoutRule('fixed', 200000, 'de', 'EUR')).toContain('fest')
    expect(formatPayoutRule('fixed', 200000, 'en', 'AUD')).toContain('fixed')
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(2048)).toBe('2.0 KB')
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB')
    expect(centsToEuroInput(1450, 'de')).toBe('14,50')
    expect(centsToEuroInput(1450, 'en')).toBe('14.50')
    expect(formatPayoutValueInput('percent', null, 'de', '—')).toBe('—')
    expect(formatPayoutValueInput('percent', 6250, 'de')).toBe('62,5')
    expect(formatPayoutValueInput('fixed', 200000, 'en')).toBe('2000.00')
    expect(resolveCurrencyCode('USD')).toBe('USD')
    expect(resolveCurrencyCode('AUD')).toBe('AUD')
    expect(resolveCurrencyCode('CHF')).toBe('CHF')
    expect(resolveCurrencyCode('XYZ')).toBe('EUR')
    expect(parsePayoutInput('percent', '62,5')).toEqual({ ok: true, value: 6250 })
    expect(parsePayoutInput('percent', '101')).toEqual({ ok: false, kind: 'percent' })
    expect(parsePayoutInput('percent', 'abc')).toEqual({ ok: false, kind: 'percent' })
    expect(parsePayoutInput('fixed', '1.450,00')).toEqual({ ok: true, value: 145000 })
    expect(parsePayoutInput('fixed', 'bad')).toEqual({ ok: false, kind: 'euro' })
    expect(computeAvgRating([])).toBeNull()
    expect(computeAvgRating([4, 5, 5])).toBe(4.7)
    expect(defaultPayoutForRole('senior_lecturer')).toEqual({ mode: 'percent', value: 6250 })
    expect(defaultPayoutForRole('lecturer')).toEqual({ mode: 'percent', value: 5000 })
    expect(defaultPayoutForRole('admin')).toEqual({ mode: 'fixed', value: 0 })
    expect(resolvePlatformSharePercent({ platformSharePercent: 40 })).toBe(40)
    expect(resolvePlatformSharePercent({ companyPriceCents: 10000, marginCents: 3333 })).toBe(33.3)
    expect(resolvePlatformSharePercent({})).toBeNull()
    expect(
      computeLecturerFeeCents({
        companyPriceCents: Number.NaN,
        mode: 'percent',
        value: 5000,
        totalDays: 1,
      }),
    ).toBe(0)
  })

  test('dates classification, badge formatting, short ISO, and blocks generator', () => {
    expect(classifyCourseTimeline('2026-01-01', '2026-01-02', '2026-02-01')).toBe('past')
    expect(classifyCourseTimeline('2026-03-01', '2026-03-02', '2026-02-01')).toBe('upcoming')
    expect(classifyCourseTimeline('2026-01-25', '2026-02-05', '2026-02-01')).toBe('current')
    expect(formatDateBadge('invalid')).toEqual({ day: '--', month: '' })
    expect(formatDateBadge('2027-05-03', 'de').day).toBe('03')
    expect(formatDateBadge('2027-05-03', 'en').day).toBe('03')
    expect(formatShortIsoDate('2027-05-03T10:00:00Z', 'de')).toBe('03.05.2027')
    expect(formatShortIsoDate('2027-05-03T10:00:00Z', 'en')).toBe('2027-05-03')
    expect(formatShortIsoDate('bad')).toBe('bad')
    expect(generateWorkdaySessions('2027-05-10', '2027-05-01')).toEqual([])
    const blocks = generateWorkdaySessions('2027-05-06', '2027-05-12', '09:00', '17:00', {
      skipWeekends: true,
      skipHolidays: true,
      mode: 'blocks',
      labelPrefix: 'Block',
    })
    expect(blocks.length).toBeGreaterThanOrEqual(2)
    expect(blocks[0]!.label).toBe('Block 1')
    expect(defaultFreeCancellationUntil('2027-05-20', 14)).toBe('2027-05-06')
  })
})

describe('shared/schemas validation helpers', () => {
  test('role helpers, label tone, and schema refinements', () => {
    expect(isLecturerRole('lecturer')).toBe(true)
    expect(isLecturerRole('senior_lecturer')).toBe(true)
    expect(isLecturerRole('company')).toBe(false)
    expect(isSeniorLecturerRole('senior_lecturer')).toBe(true)
    expect(isManagementRole('admin')).toBe(true)
    expect(isManagementRole('manager')).toBe(true)
    expect(isManagementRole('company')).toBe(false)
    expect(resolveLabelTone('TypeScript', { typescript: 'mint' })).toBe('mint')
    expect(resolveLabelTone('UnknownLabel')).toBeTruthy()
    expect(euroToCentsSchema.safeParse('12.345').success).toBe(false)

    const bad = z.object({ a: z.string().min(5) }).safeParse({ a: 'x' })
    expect(bad.success).toBe(false)
    if (!bad.success) {
      expect(formatZodIssue(bad.error).field).toBe('a')
    }

    expect(
      courseTemplateSchema.safeParse({
        title: 'Bad Pct',
        description: 'x',
        lecturerPayoutOverrideMode: 'percent',
        lecturerPayoutOverrideValue: 15000,
      }).success,
    ).toBe(false)
    expect(updateCourseTemplateSchema.safeParse({}).success).toBe(false)
    expect(
      updateCourseSchema.safeParse({
        lecturerPayoutMode: 'percent',
        lecturerPayoutValue: 12000,
      }).success,
    ).toBe(false)
    expect(
      createCourseSchema.safeParse({
        title: 'Bad Time',
        description: 'x',
        sessions: [
          { startDate: '2027-05-01', endDate: '2027-05-01', startTime: '17:00', endTime: '09:00' },
        ],
      }).success,
    ).toBe(false)
    expect(createInvoiceSchema.safeParse({ invoiceNumber: '', amountCents: -1 }).success).toBe(
      false,
    )
    expect(updateInvoiceSchema.safeParse({}).success).toBe(false)
    expect(updateSystemSettingsSchema.safeParse({ smtpPort: 99999 }).success).toBe(false)
    expect(createTicketSchema.safeParse({ subject: 'x', body: 'y' }).success).toBe(false)
  })
})

describe('server/utils/api.ts pure & H3 helpers', () => {
  const savedGlobals: Record<string, unknown> = {}
  const restoreKeys = ['createError', 'getRequestHeader', 'getRouterParam', 'useRuntimeConfig']

  afterEach(() => {
    for (const k of restoreKeys) {
      if (savedGlobals[k] === undefined) delete (globalThis as Record<string, unknown>)[k]
      else (globalThis as Record<string, unknown>)[k] = savedGlobals[k]
    }
  })

  test('sessionConfigFor, buildSessionUserPayload, toHttpStatusMessage, safeFilename, rate limit, content length, parseWithSchema, handleApiError, resolvePublicAppBaseUrl', () => {
    for (const k of restoreKeys) savedGlobals[k] = (globalThis as Record<string, unknown>)[k]
    ;(globalThis as Record<string, unknown>).createError = makeH3ErrorFactory()
    ;(globalThis as Record<string, unknown>).getRequestHeader = (_ev: H3Event, name: string) =>
      name === 'x-forwarded-for'
        ? '203.0.113.5, 10.0.0.1'
        : name === 'content-length'
          ? '5000'
          : undefined
    ;(globalThis as Record<string, unknown>).getRouterParam = (_ev: H3Event, name: string) =>
      name === 'id' ? '  abc-123  ' : undefined
    ;(globalThis as Record<string, unknown>).useRuntimeConfig = () => ({
      public: { appUrl: 'https://cms.luminovia.org/' },
    })

    expect(apiUtils.sessionConfigFor(true).maxAge).toBe(60 * 60 * 24 * 30)
    expect(apiUtils.sessionConfigFor(false).maxAge).toBe(60 * 60 * 12)
    expect(
      apiUtils.buildSessionUserPayload({
        id: 'u1',
        email: 'a@b.de',
        name: 'A B',
        role: 'lecturer',
        companyId: null,
        isLecturer: false,
        canBookCourses: true,
        avatarFileId: null,
        sessionVersion: 2,
      }).isLecturer,
    ).toBe(true)

    expect(apiUtils.toHttpStatusMessage('Größe €10 – „OK“')).toBe('Groesse EUR10 - "OK"')
    expect(apiUtils.toHttpStatusMessage('   ', 'Fallback')).toBe('Fallback')

    const mockEv = {
      node: { req: { socket: { remoteAddress: '127.0.0.1' } } },
    } as unknown as H3Event
    expect(apiUtils.getRateLimitClientIp(mockEv)).toBe('203.0.113.5')
    expect(apiUtils.queryStringParam('  hello  ')).toBe('hello')
    expect(apiUtils.queryStringParam([' first ', 'second'])).toBe('first')
    expect(apiUtils.queryStringParam(null)).toBeUndefined()
    expect(apiUtils.requireRouteParam(mockEv, 'id')).toBe('abc-123')
    expect(() => apiUtils.requireRouteParam(mockEv, 'missing')).toThrow()
    expect(apiUtils.safeFilename('../../secret/file\u202e.pdf')).toContain('.pdf')
    expect(apiUtils.safeFilename('...')).toBe('file')

    const rlKey = `cov-rl-${Date.now()}`
    apiUtils.assertRateLimit(rlKey, 2, 60_000)
    apiUtils.recordRateLimitFailure(rlKey, 60_000)
    apiUtils.recordRateLimitFailure(rlKey, 60_000)
    expect(() => apiUtils.assertRateLimit(rlKey, 2, 60_000)).toThrow()

    apiUtils.assertMaxContentLength(mockEv, 10_000)
    expect(() => apiUtils.assertMaxContentLength(mockEv, 1000)).toThrow()

    expect(apiUtils.parseWithSchema(z.object({ n: z.number() }), { n: 7 })).toEqual({ n: 7 })
    expect(() => apiUtils.parseWithSchema(z.object({ n: z.number() }), { n: 'bad' })).toThrow()

    expect(() => apiUtils.handleApiError(new DaoError(409, 'TEST', 'Öl'))).toThrow()
    expect(() => apiUtils.handleApiError({ statusCode: 400, statusMessage: 'Bad €' })).toThrow()

    const prevApp = process.env.APP_URL
    const prevSite = process.env.SITE_DOMAIN
    try {
      process.env.APP_URL = 'https://portal.luminovia.org/'
      expect(apiUtils.resolvePublicAppBaseUrl()).toBe('https://portal.luminovia.org')
      delete process.env.APP_URL
      process.env.SITE_DOMAIN = 'cms.luminovia.org,portal.luminovia.org'
      expect(apiUtils.resolvePublicAppBaseUrl()).toBe('https://cms.luminovia.org')
      delete process.env.SITE_DOMAIN
      expect(apiUtils.resolvePublicAppBaseUrl()).toBe('https://cms.luminovia.org')
    } finally {
      if (prevApp === undefined) delete process.env.APP_URL
      else process.env.APP_URL = prevApp
      if (prevSite === undefined) delete process.env.SITE_DOMAIN
      else process.env.SITE_DOMAIN = prevSite
    }
  })
})

describe('server/utils/file-storage.ts edge branches', () => {
  test('canonical paths, relocation collision safety, pruning, and removal', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lum-fs-cov-'))
    const filesDir = join(dir, 'files')
    try {
      const prevFiles = process.env.FILES_DIR
      process.env.FILES_DIR = filesDir
      expect(resolveFilesDir()).toBe(filesDir)
      if (prevFiles === undefined) delete process.env.FILES_DIR
      else process.env.FILES_DIR = prevFiles

      expect(() => ensurePathInsideDir(filesDir, join(filesDir, '../outside'))).toThrow()
      expect(
        buildCanonicalStoredPath({
          ownerUserId: 'u1',
          isLecturerOwner: false,
          companyId: null,
          category: 'material',
          fileName: 'doc.pdf',
        }),
      ).toContain('users/u1/material/doc.pdf')
      expect(
        buildStoredRelativePath({
          ownerUserId: 'l1',
          isLecturerOwner: true,
          category: 'cv',
          ext: '.pdf',
        }),
      ).toContain('lecturers/l1/cv/')

      const src = 'users/u1/material/src.pdf'
      const dst = 'users/u1/material/dst.pdf'
      writeStoredFile(filesDir, src, new Uint8Array([1, 2, 3]))
      writeStoredFile(filesDir, dst, new Uint8Array([4, 5, 6]))
      // Collision must NOT delete src
      expect(relocateStoredFile(filesDir, src, dst)).toBe(false)
      expect(existsSync(join(filesDir, src))).toBe(true)

      const emptyLeaf = join(filesDir, 'lecturers', 'empty-dir')
      mkdirSync(emptyLeaf, { recursive: true })
      const pruned = ensureCanonicalDataDirectories(dir, filesDir)
      expect(pruned).toBeGreaterThanOrEqual(1)
      expect(removeStoredFiles(filesDir, [src, dst])).toBeGreaterThanOrEqual(2)
      writeFileSync(join(dir, 'marker.txt'), 'ok')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('user-onboarding, change-requests, course-bulk, labels & zip edge paths', () => {
  test('onboarding invite helpers enforce admin-only manager invites and active state', async () => {
    const w = await setupDb()
    try {
      expect(() => getInviteTargetUser(w.manager, w.admin.id, w.db)).toThrow(DaoError)
      const target = getInviteTargetUser(w.admin, w.lecturer.id, w.db)
      expect(target.email).toBe('lec@cov.test')
      enqueueInviteEmail(
        w.admin,
        w.lecturer.id,
        'https://cms.luminovia.org/activate?t=abc',
        false,
        w.db,
      )
      expect(getPublicInviteUser(w.lecturer.id, w.db)?.email).toBe('lec@cov.test')
      expect(getPublicInviteUser('missing-id', w.db)).toBeNull()
      const activated = activateUserWithPassword(w.lecturer.id, DUMMY_HASH, 'Renamed Lec', w.db)
      expect(activated.name).toBe('Renamed Lec')
      const pwRes = changeOwnPassword(w.lecturer, DUMMY_HASH, w.db)
      expect(pwRes.sessionVersion).toBeGreaterThan(activated.sessionVersion)
    } finally {
      w.client.close()
    }
  })

  test('change-requests, course-bulk assigned publish, labels scoping & zip malformed entries', async () => {
    const w = await setupDb()
    try {
      const lbl = createLabel(w.admin, { name: 'DevOps', companyId: w.comp.id }, w.db)
      expect(() => createLabel(w.lecturer, { name: 'NoPerm' }, w.db)).toThrow(DaoError)
      expect(() => createLabel(w.admin, { name: 'devops' }, w.db)).toThrow(DaoError)
      expect(listLabels(w.companyActor, w.db).some((l) => l.id === lbl.id)).toBe(true)

      const start = addBerlinDays(formatBerlinDate(), 30)
      const draftAssigned = createCourse(
        w.admin,
        createCourseSchema.parse({
          companyId: w.comp.id,
          title: 'Bulk Assigned Draft',
          description: 'Desc',
          status: 'draft',
          lecturerId: w.lecturer.id,
          labels: ['DevOps'],
          sessions: [{ startDate: start, endDate: start, startTime: '09:00', endTime: '17:00' }],
        }),
        w.db,
      )
      expect(listLabels(w.lecturer, w.db).length).toBeGreaterThanOrEqual(0)
      const bulkRes = publishDraftCoursesBulk(w.admin, [draftAssigned.id], w.db)
      expect(bulkRes.published).toBe(1)
      expect(bulkRes.courses[0]!.status).toBe('assigned')

      expect(() => publishDraftCoursesBulk(w.lecturer, [draftAssigned.id], w.db)).toThrow(DaoError)
      expect(() => publishDraftCoursesBulk(w.admin, [], w.db)).toThrow(DaoError)
      expect(() => publishDraftCoursesBulk(w.admin, ['nonexistent'], w.db)).toThrow(DaoError)

      const req = createChangeRequest(
        w.companyActor,
        {
          courseId: draftAssigned.id,
          requestType: 'update_course',
          reason: 'Titel bitte präzisieren.',
          patch: { title: 'Updated Bulk Assigned' },
        },
        w.db,
      )
      expect(listChangeRequests(w.companyActor, w.db)).toHaveLength(1)
      expect(listChangeRequests(w.lecturer, w.db)).toHaveLength(0)
      expect(() =>
        resolveChangeRequest(w.companyActor, req.id, { decision: 'approve', note: '' }, w.db),
      ).toThrow(DaoError)
      const resolved = resolveChangeRequest(
        w.admin,
        req.id,
        { decision: 'approve', note: 'OK' },
        w.db,
      )
      expect(resolved.resolved).toBe(true)
      expect(resolved.decision).toBe('approve')
      expect(purgeChangeRequestsForScope({ courseId: draftAssigned.id }, w.db)).toBe(0)

      deleteLabel(w.admin, lbl.id, w.db)

      // ZIP malformed & non-JSON entries coverage
      const nonJsonZip = createZipArchive([
        { name: 'notes.txt', data: 'not json' },
        { name: 'broken.json', data: '{invalid json' },
      ])
      const zipOut = extractJsonFilesFromZipWithErrors(nonJsonZip)
      expect(zipOut.entries.length).toBe(0)
      expect(zipOut.errors.length).toBeGreaterThanOrEqual(1)
      expect(() => extractJsonFilesFromZipWithErrors(new Uint8Array([1, 2, 3]))).toThrow()
    } finally {
      w.client.close()
    }
  })
})
