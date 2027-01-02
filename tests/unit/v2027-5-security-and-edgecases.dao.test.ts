import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { H3Event } from 'h3'
import { renderWikiMarkdown } from '../../app/utils/wiki-markdown'
import {
  DaoError,
  enqueueEmailInTx,
  isDeliverableEmailAddress,
  redactSensitiveAuditData,
} from '../../server/dao/audit.dao'
import type { SessionActor } from '../../server/dao/audit.dao'
import { createCompany } from '../../server/dao/companies.dao'
import { enrichCoursesWithCompanionEntities } from '../../server/dao/course-import-helpers.dao'
import { createCourse } from '../../server/dao/courses.dao'
import { createFileRecord } from '../../server/dao/files.dao'
import {
  createInvoice,
  listInvoices,
  updateCourseBillingStatus,
  updateInvoiceStatus,
} from '../../server/dao/finance.dao'
import { listJobs, listNotifications } from '../../server/dao/jobs.dao'
import { syncDatabaseSchema } from '../../server/dao/schema-sync.dao'
import { importEntityEnvelope } from '../../server/dao/universal-import.dao'
import { createUser } from '../../server/dao/users.dao'
import { createDbClient } from '../../server/db/client'
import type { DbClient } from '../../server/db/client'
import { getRateLimitClientIp } from '../../server/utils/api'
import { sanitizeSmtpError } from '../../server/utils/mailer'
import type { ImportCourseItem } from '../../shared/schemas/import-export'

const openClients: DbClient[] = []
const tempDirs: string[] = []
const DUMMY_HASH = '$argon2id$v=19$m=65536,t=2,p=1$dummy$dummyhashvalue'

afterEach(() => {
  while (openClients.length > 0) {
    openClients.pop()?.close()
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

async function createIsolatedDb() {
  const client = createDbClient(':memory:')
  openClients.push(client)
  await syncDatabaseSchema(client.db)

  const bootstrapAdmin: SessionActor = {
    id: 'bootstrap-admin',
    email: 'bootstrap@luminovia.test',
    name: 'Bootstrap Admin',
    role: 'admin',
    companyId: null,
  }

  const adminRow = createUser(
    bootstrapAdmin,
    {
      email: 'admin@luminovia.test',
      name: 'Alice Admin',
      role: 'admin',
      password: 'Password123!',
    },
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
  return { client, db: client.db, admin }
}

describe('v2027.5.0 security & edge-case regressions', () => {
  test('getRateLimitClientIp parses X-Forwarded-For right-to-left and resists spoofed prefixes', () => {
    const saved = (globalThis as Record<string, unknown>).getRequestHeader
    try {
      const makeEvent = (remoteAddress: string, headers: Record<string, string>) => {
        ;(globalThis as Record<string, unknown>).getRequestHeader = (_ev: H3Event, name: string) =>
          headers[name.toLowerCase()]
        return { node: { req: { socket: { remoteAddress } } } } as unknown as H3Event
      }

      // Spoofed leftmost IP ignored; right-most non-private hop selected
      expect(
        getRateLimitClientIp(
          makeEvent('127.0.0.1', {
            'x-forwarded-for': '1.2.3.4, 198.51.100.42, 10.0.0.5',
          }),
        ),
      ).toBe('198.51.100.42')

      // x-real-ip trusted when behind loopback/private proxy
      expect(
        getRateLimitClientIp(
          makeEvent('172.18.0.2', {
            'x-real-ip': '203.0.113.19',
            'x-forwarded-for': '1.1.1.1, 198.51.100.42',
          }),
        ),
      ).toBe('203.0.113.19')

      // Spoofed headers ignored when socket is public
      expect(
        getRateLimitClientIp(
          makeEvent('203.0.113.99', {
            'x-real-ip': '198.51.100.1',
            'x-forwarded-for': '198.51.100.2',
          }),
        ),
      ).toBe('203.0.113.99')
    } finally {
      if (saved === undefined) delete (globalThis as Record<string, unknown>).getRequestHeader
      else (globalThis as Record<string, unknown>).getRequestHeader = saved
    }
  })

  test('sanitizeSmtpError scrubs plain, URL-encoded, Base64, and SASL PLAIN credentials', () => {
    const pass = 'S3cr3t+Pass/word=!'
    const user = 'mailer@luminovia.test'
    const encoded = encodeURIComponent(pass)
    const b64 = Buffer.from(pass, 'utf8').toString('base64')
    const saslPlain = Buffer.from(`\0${user}\0${pass}`, 'utf8').toString('base64')

    const rawError = new Error(
      `AUTH failed: plain=${pass} url=${encoded} b64=${b64} sasl=${saslPlain}`,
    )
    const scrubbed = sanitizeSmtpError(rawError, { user, pass })

    expect(scrubbed).not.toContain(pass)
    expect(scrubbed).not.toContain(encoded)
    expect(scrubbed).not.toContain(b64)
    expect(scrubbed).not.toContain(saslPlain)
    expect(scrubbed).toContain('***')
  })

  test('audit redaction strips secrets and .example recipients skip email jobs while mirroring in-app notifications', async () => {
    const { db, admin } = await createIsolatedDb()
    const redacted = redactSensitiveAuditData({
      smtpPass: 'topsecret',
      token: 'abc',
      nested: { passwordHash: 'argon', visible: 'ok' },
    }) as Record<string, unknown>
    expect(redacted.smtpPass).toBe('[REDACTED]')
    expect(redacted.token).toBe('[REDACTED]')
    expect((redacted.nested as Record<string, unknown>).passwordHash).toBe('[REDACTED]')
    expect((redacted.nested as Record<string, unknown>).visible).toBe('ok')

    expect(isDeliverableEmailAddress('user@example.org')).toBe(true)
    expect(isDeliverableEmailAddress('synthetic@dozent.luminovia.example')).toBe(false)

    const synthUser = createUser(
      admin,
      {
        email: 'synth@dozent.luminovia.example',
        name: 'Synthetic Lecturer',
        role: 'lecturer',
        password: 'Password123!',
      },
      DUMMY_HASH,
      db,
    )

    const beforeJobs = listJobs(admin, undefined, db).length
    const job = db.transaction(
      (tx) =>
        enqueueEmailInTx(tx, {
          to: synthUser.email,
          subject: '[Luminovia] Kurs-Hinweis',
          text: 'Test body',
          category: 'course',
          link: '/courses',
        }),
      { behavior: 'immediate' },
    )
    expect(job).toBeNull()
    expect(listJobs(admin, undefined, db).length).toBe(beforeJobs)

    const notifs = listNotifications(
      {
        id: synthUser.id,
        email: synthUser.email,
        name: synthUser.name,
        role: 'lecturer',
        companyId: null,
      },
      { limit: 10 },
      db,
    )
    expect(notifs.items.length).toBe(1)
    expect(notifs.items[0]?.title).toContain('Kurs-Hinweis')
  })

  test('finance guards block non-billable cancelled billing, duplicate reopen numbers, and flag cross-currency mismatch', async () => {
    const { db, admin } = await createIsolatedDb()
    const company = createCompany(
      admin,
      {
        code: 'TST-ACAD',
        name: 'Test Academy GmbH',
        contactPerson: 'Lea',
        contactEmail: 'lea@test.de',
        phone: '+49 40 123456',
        website: '',
        address: '',
        description: '',
        defaultHasCredentials: false,
        defaultLecturerPayoutMode: 'auto',
        defaultLecturerPayoutValue: null,
        defaultSeniorPayoutValue: null,
      },
      db,
    )
    const lecturerRow = createUser(
      admin,
      {
        email: 'lec@test.de',
        name: 'Lukas Dozent',
        role: 'lecturer',
        password: 'Password123!',
        canBookCourses: true,
      },
      DUMMY_HASH,
      db,
    )
    const lecturer: SessionActor = {
      id: lecturerRow.id,
      email: lecturerRow.email,
      name: lecturerRow.name,
      role: 'lecturer',
      companyId: null,
      isLecturer: true,
      canBookCourses: true,
    }

    const course = createCourse(
      admin,
      {
        companyId: company.id,
        lecturerId: lecturer.id,
        title: 'FX Course',
        description: 'Multi-currency test',
        status: 'assigned',
        companyPriceCents: 200_000,
        lecturerPayoutMode: 'fixed',
        lecturerPayoutValue: 100_000,
        currency: 'EUR',
        sessions: [{ startDate: '2027-06-01', endDate: '2027-06-02', label: 'Tag 1-2' }],
      },
      db,
    )

    // Cross-currency invoice (USD 1,000 against EUR 1,000 expected fee -> mismatch!)
    const fileUsd = createFileRecord(
      lecturer,
      {
        category: 'invoice',
        originalName: 'inv-usd.pdf',
        storedName: `inv-usd-${Date.now()}.pdf`,
        mimeType: 'application/pdf',
        sizeBytes: 1024,
        courseId: course.id,
      },
      db,
    )
    const usdInv = createInvoice(
      lecturer,
      {
        courseId: course.id,
        fileId: fileUsd.id,
        invoiceNumber: 'INV-FX-001',
        amountCents: 100_000,
        currency: 'USD',
      },
      undefined,
      db,
    )
    const listedUsd = listInvoices(admin, db).find((i) => i.id === usdInv.id)
    expect(listedUsd?.amountMismatch).toBe(true)

    // Case-insensitive duplicate invoice number guard when reopening a rejected non-course invoice
    const fileA = createFileRecord(
      lecturer,
      {
        category: 'invoice',
        originalName: 'a.pdf',
        storedName: `a-${Date.now()}.pdf`,
        mimeType: 'application/pdf',
        sizeBytes: 512,
      },
      db,
    )
    const fileB = createFileRecord(
      lecturer,
      {
        category: 'invoice',
        originalName: 'b.pdf',
        storedName: `b-${Date.now()}.pdf`,
        mimeType: 'application/pdf',
        sizeBytes: 512,
      },
      db,
    )
    const invA = createInvoice(
      lecturer,
      { fileId: fileA.id, invoiceNumber: 'RE-DUP-10', amountCents: 50_000 },
      undefined,
      db,
    )
    updateInvoiceStatus(admin, invA.id, { status: 'rejected', notes: 'Wait' }, db)
    createInvoice(
      lecturer,
      { fileId: fileB.id, invoiceNumber: 're-dup-10', amountCents: 50_000 },
      undefined,
      db,
    )
    let caughtDup: DaoError | null = null
    try {
      updateInvoiceStatus(admin, invA.id, { status: 'open' }, db)
    } catch (err) {
      caughtDup = err as DaoError
    }
    expect(caughtDup?.statusCode).toBe(409)
    expect(caughtDup?.code).toBe('DUPLICATE_INVOICE_NUMBER')

    // Non-billable cancelled course billing guard
    const cancelledCourse = createCourse(
      admin,
      {
        companyId: company.id,
        title: 'Cancelled Course',
        description: 'No fee',
        status: 'cancelled',
        companyPriceCents: 150_000,
        sessions: [{ startDate: '2027-07-01', endDate: '2027-07-01', label: 'Tag 1' }],
      },
      db,
    )
    let caughtBilling: DaoError | null = null
    try {
      updateCourseBillingStatus(admin, cancelledCourse.id, 'invoiced', db)
    } catch (err) {
      caughtBilling = err as DaoError
    }
    expect(caughtBilling?.statusCode).toBe(409)
    expect(caughtBilling?.code).toBe('NON_BILLABLE_COURSE')

    // Single-course top-level envelope (`entity: "course"`) normalizes automatically
    const singleCourseRes = importEntityEnvelope(
      admin,
      {
        schemaVersion: 'luminovia.v1',
        entity: 'course',
        companyId: company.id,
        title: 'Single Course JSON',
        description: 'Top-level single course',
        sessions: [{ startDate: '2027-09-01', endDate: '2027-09-01', label: 'Tag 1' }],
      },
      db,
    )
    expect(singleCourseRes.details.courses).toBe(1)
  })

  test('enrichCoursesWithCompanionEntities enriches company & lecturer payout defaults', () => {
    const items: ImportCourseItem[] = [
      {
        title: 'Enriched Course',
        description: 'Tests companion enrichment',
        companyCode: 'CMP-1',
        lecturerEmail: 'pro@luminovia.test',
        sessions: [
          {
            startDate: '2027-08-01',
            endDate: '2027-08-02',
            startTime: '09:00',
            endTime: '17:00',
            label: 'T1',
          },
        ],
        requiresExam: false,
        requiresCertification: false,
        accessType: 'company_credentials',
        credentialsProvided: false,
        currency: 'EUR',
        claimMode: 'instant',
        skills: [],
        labels: [],
      },
    ]
    enrichCoursesWithCompanionEntities(
      [
        {
          sourceFile: 'bundle.json',
          parsed: {
            entity: 'bundle',
            data: {
              companies: [
                {
                  code: 'CMP-1',
                  name: 'Companion GmbH',
                  defaultHasCredentials: true,
                  defaultLecturerPayoutMode: 'fixed',
                  defaultLecturerPayoutValue: 200_000,
                  defaultSeniorPayoutValue: 250_000,
                },
              ],
              lecturers: [
                {
                  email: 'pro@luminovia.test',
                  name: 'Pro Lecturer',
                  role: 'senior_lecturer',
                  payoutMode: 'daily',
                  payoutValue: 75_000,
                },
              ],
            },
          },
        },
      ],
      items,
    )
    expect(items[0]?.companyDefaultHasCredentials).toBe(true)
    expect(items[0]?.companyDefaultPayoutMode).toBe('fixed')
    expect(items[0]?.companyDefaultPayoutValue).toBe(200_000)
    expect(items[0]?.companyDefaultSeniorPayoutValue).toBe(250_000)
    expect(items[0]?.lecturerRole).toBe('senior_lecturer')
    expect(items[0]?.lecturerProfilePayoutMode).toBe('daily')
    expect(items[0]?.lecturerProfilePayoutValue).toBe(75_000)
  })

  test('renderWikiMarkdown renders GFM tables, preserves inline code and query links, and neutralizes XSS/javascript URLs', () => {
    const html = renderWikiMarkdown(
      [
        '## Matrix',
        '',
        '| Feld | Sichtbar |',
        '| :--- | :---: |',
        '| Preis | Ja |',
        '',
        '`*[not-italic]*` [Tickets](/support?tab=tickets&view=1) [Bad](javascript:alert(1)) [Safe](https://luminovia.org) <script>alert(1)</script>',
      ].join('\n'),
    )
    expect(html).toContain('<table class="wiki-table">')
    expect(html).toContain('<th scope="col">Feld</th>')
    expect(html).toContain('<td>Ja</td>')
    expect(html).toContain('<code class="wiki-inline-code">*[not-italic]*</code>')
    expect(html).toContain('href="/support?tab=tickets&amp;view=1"')
    expect(html).toContain('href="https://luminovia.org/"')
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  })

  test('scripts/cms.ts handles boolean --json flag before subcommand', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lum-cli-'))
    tempDirs.push(dir)
    const dbPath = join(dir, 'cli-test.db')
    const proc = Bun.spawnSync(['bun', 'scripts/cms.ts', '--json', 'health'], {
      env: { ...process.env, DATABASE_PATH: dbPath, FILES_DIR: join(dir, 'files') },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    expect(proc.exitCode).toBe(0)
    const parsed = JSON.parse(new TextDecoder().decode(proc.stdout)) as {
      ok: boolean
      version: string
      timezone: string
    }
    expect(parsed.ok).toBe(true)
    expect(parsed.timezone).toBe('Europe/Berlin')
    expect(parsed.version).toMatch(/^[a-z0-9_-]{1,6}$/)
  })
})
