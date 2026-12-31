import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { DaoError, listAuditLogs } from '../../server/dao/audit.dao'
import type { SessionActor } from '../../server/dao/audit.dao'
import { createCompany } from '../../server/dao/companies.dao'
import { createFileRecord, updateFileRecord } from '../../server/dao/files.dao'
import { createInvoice, updateInvoiceByAdmin } from '../../server/dao/finance.dao'
import { deleteJobByAdmin, enqueueJob, retryJobByAdmin } from '../../server/dao/jobs.dao'
import { createRating, listRatings, updateRating } from '../../server/dao/ratings.dao'
import { syncDatabaseSchema } from '../../server/dao/schema-sync.dao'
import { ensureDefaultAdminUser } from '../../server/dao/seed.dao'
import {
  getEffectiveSmtpConfig,
  getPublicPlatformDefaults,
  getSystemSettings,
  resetPlatformDataset,
  updateSystemSettings,
} from '../../server/dao/settings.dao'
import { createTicket, deleteTicketMessage, replyToTicket } from '../../server/dao/support.dao'
import { activateUserWithPassword, changeOwnPassword } from '../../server/dao/user-onboarding.dao'
import { createUser, findUserForLogin } from '../../server/dao/users.dao'
import { createDbClient } from '../../server/db/client'
import * as s from '../../server/db/schema'
import {
  clearAllInviteTokens,
  consumeInviteToken,
  issueInviteToken,
  peekInviteToken,
} from '../../server/utils/invite-tokens'

const tempDirs: string[] = []
const DUMMY_HASH = '$argon2id$v=19$m=65536,t=2,p=1$dummy$dummyhashvalue'

async function setupTempDb() {
  const dir = mkdtempSync(join(tmpdir(), 'luminovia-w2-test-'))
  tempDirs.push(dir)
  const dbPath = join(dir, 'test.db')
  const client = createDbClient(dbPath)
  await syncDatabaseSchema(client.db)
  return { client, dir, dbPath }
}

afterEach(() => {
  clearAllInviteTokens()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('settings.dao.ts', () => {
  test('masks smtpPass, preserves/replaces/clears it, and resolves effective SMTP config', async () => {
    const { client } = await setupTempDb()
    try {
      const admin = ensureDefaultAdminUser(
        { email: 'info@luminovia.org', passwordHash: DUMMY_HASH },
        client.db,
      )
      const adminActor: SessionActor = {
        id: admin.userId,
        email: 'info@luminovia.org',
        name: 'Admin',
        role: 'admin',
        companyId: null,
      }

      const pub = getPublicPlatformDefaults(client.db)
      expect(pub).toEqual({ defaultLocale: 'de', defaultColorMode: 'system' })

      const initial = getSystemSettings(adminActor, client.db)
      expect(initial.smtpPassSet).toBe(false)
      expect('smtpPass' in initial).toBe(false)

      const saved = updateSystemSettings(
        adminActor,
        {
          smtpHost: 'smtp.example.org',
          smtpPort: 465,
          smtpSecure: true,
          smtpUser: 'mailer',
          smtpPass: 'top-secret-smtp-pw',
          smtpFrom: 'portal@example.org',
          defaultLocale: 'en',
          defaultColorMode: 'dark',
          defaultOnboardingPassword: 'Start-Password-2027',
        },
        client.db,
      )
      expect(saved.smtpPassSet).toBe(true)
      expect(saved.smtpConfigured).toBe(true)
      expect(JSON.stringify(saved)).not.toContain('top-secret-smtp-pw')
      expect(getPublicPlatformDefaults(client.db)).toEqual({
        defaultLocale: 'en',
        defaultColorMode: 'dark',
      })
      expect(getEffectiveSmtpConfig(client.db)?.pass).toBe('top-secret-smtp-pw')

      // Preserves password when omitted
      const preserved = updateSystemSettings(
        adminActor,
        {
          smtpHost: 'smtp.example.org',
          smtpPort: 587,
          smtpSecure: false,
          smtpUser: 'mailer',
          smtpFrom: 'portal@example.org',
          defaultLocale: 'de',
          defaultColorMode: 'light',
          defaultOnboardingPassword: '',
        },
        client.db,
      )
      expect(preserved.smtpPassSet).toBe(true)
      expect(getEffectiveSmtpConfig(client.db)?.pass).toBe('top-secret-smtp-pw')

      // Replaces password when provided
      updateSystemSettings(
        adminActor,
        {
          smtpHost: 'smtp.example.org',
          smtpPort: 587,
          smtpSecure: false,
          smtpUser: 'mailer',
          smtpPass: 'replaced-pw',
          smtpFrom: 'portal@example.org',
          defaultLocale: 'de',
          defaultColorMode: 'light',
          defaultOnboardingPassword: '',
        },
        client.db,
      )
      expect(getEffectiveSmtpConfig(client.db)?.pass).toBe('replaced-pw')

      // Clears password explicitly
      const cleared = updateSystemSettings(
        adminActor,
        {
          smtpHost: 'smtp.example.org',
          smtpPort: 587,
          smtpSecure: false,
          smtpUser: 'mailer',
          clearSmtpPass: true,
          smtpFrom: 'portal@example.org',
          defaultLocale: 'de',
          defaultColorMode: 'light',
          defaultOnboardingPassword: '',
        },
        client.db,
      )
      expect(cleared.smtpPassSet).toBe(false)
      expect(getEffectiveSmtpConfig(client.db)?.pass).toBe('')
    } finally {
      client.close()
    }
  })

  test('resetPlatformDataset guards confirmation and resets data while keeping admin, wiki, and settings options', async () => {
    const { client } = await setupTempDb()
    try {
      const admin = ensureDefaultAdminUser(
        { email: 'info@luminovia.org', passwordHash: DUMMY_HASH },
        client.db,
      )
      const adminActor: SessionActor = {
        id: admin.userId,
        email: 'info@luminovia.org',
        name: 'Admin',
        role: 'admin',
        companyId: null,
      }

      expect(() =>
        resetPlatformDataset(
          adminActor,
          { confirmation: 'WRONG', keepWiki: true, keepSettings: true },
          client.db,
        ),
      ).toThrow(DaoError)

      try {
        resetPlatformDataset(
          adminActor,
          { confirmation: 'WRONG', keepWiki: true, keepSettings: true },
          client.db,
        )
      } catch (err) {
        expect((err as DaoError).statusCode).toBe(400)
        expect((err as DaoError).code).toBe('CONFIRMATION_MISMATCH')
      }

      const comp = createCompany(
        adminActor,
        {
          code: 'ACME',
          name: 'ACME GmbH',
          labelTone: 'blue',
          contactPerson: 'Jane',
          contactEmail: 'jane@acme.test',
          phone: '',
          description: '',
          defaultHasCredentials: false,
        },
        client.db,
      )
      createUser(
        adminActor,
        { email: 'lec@test.de', name: 'Lec', role: 'lecturer', companyId: null },
        DUMMY_HASH,
        client.db,
      )
      createFileRecord(
        adminActor,
        {
          category: 'material',
          originalName: 'doc.pdf',
          storedName: 'stored-doc.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 128,
          companyId: comp.id,
        },
        client.db,
      )
      updateSystemSettings(
        adminActor,
        {
          smtpHost: 'smtp.keep.test',
          smtpPort: 587,
          smtpSecure: false,
          smtpUser: '',
          smtpFrom: 'noreply@luminovia.org',
          defaultLocale: 'en',
          defaultColorMode: 'light',
          defaultOnboardingPassword: '',
        },
        client.db,
      )

      const res1 = resetPlatformDataset(
        adminActor,
        { confirmation: 'RESET LUMINOVIA', keepWiki: true, keepSettings: true },
        client.db,
      )
      expect(res1.reset).toBe(true)
      expect(res1.deletedFiles).toEqual(['stored-doc.pdf'])
      expect(client.db.select().from(s.users).all().length).toBe(1)
      expect(client.db.select().from(s.companies).all().length).toBe(0)
      expect(client.db.select().from(s.wikiArticles).all().length).toBeGreaterThan(0)
      expect(getSystemSettings(adminActor, client.db).smtpHost).toBe('smtp.keep.test')
      const logs = listAuditLogs(adminActor, 100, client.db)
      expect(logs.some((l) => l.action === 'system.dataset_reset')).toBe(true)

      const res2 = resetPlatformDataset(
        adminActor,
        { confirmation: 'RESET LUMINOVIA', keepWiki: false, keepSettings: false },
        client.db,
      )
      expect(res2.reset).toBe(true)
      expect(client.db.select().from(s.wikiArticles).all().length).toBe(0)
      expect(getSystemSettings(adminActor, client.db).smtpHost).toBe('')
    } finally {
      client.close()
    }
  })
})

describe('invite tokens, activation, and password change', () => {
  test('issueInviteToken, peek, single-use consume, clearAll, activateUserWithPassword, changeOwnPassword', async () => {
    const { client } = await setupTempDb()
    try {
      const admin = ensureDefaultAdminUser(
        { email: 'info@luminovia.org', passwordHash: DUMMY_HASH },
        client.db,
      )
      const adminActor: SessionActor = {
        id: admin.userId,
        email: 'info@luminovia.org',
        name: 'Admin',
        role: 'admin',
        companyId: null,
      }
      const created = createUser(
        adminActor,
        { email: 'new@luminovia.test', name: 'New Lecturer', role: 'lecturer' },
        DUMMY_HASH,
        client.db,
      )

      const entry = issueInviteToken(created.id, created.email, created.name)
      expect(peekInviteToken(entry.token)?.userId).toBe(created.id)
      const consumed = consumeInviteToken(entry.token)
      expect(consumed?.userId).toBe(created.id)
      expect(consumeInviteToken(entry.token)).toBeNull()

      const entry2 = issueInviteToken(created.id, created.email, created.name)
      clearAllInviteTokens()
      expect(peekInviteToken(entry2.token)).toBeNull()

      const activated = activateUserWithPassword(
        created.id,
        '$argon2id$v=19$m=65536,t=2,p=1$new$hash1',
        'Activated Lecturer',
        client.db,
      )
      expect(activated.name).toBe('Activated Lecturer')
      expect(activated.sessionVersion).toBe(2)

      const changed = changeOwnPassword(
        { ...activated },
        '$argon2id$v=19$m=65536,t=2,p=1$new$hash2',
        client.db,
      )
      expect(changed.sessionVersion).toBe(3)
      expect(findUserForLogin('new@luminovia.test', client.db)?.passwordHash).toBe(
        '$argon2id$v=19$m=65536,t=2,p=1$new$hash2',
      )
    } finally {
      client.close()
    }
  })
})

describe('Wave 2 CRUD & admin job operations', () => {
  test('updateInvoiceByAdmin, updateRating + redaction, updateFileRecord, deleteTicketMessage, retry/delete job', async () => {
    const { client } = await setupTempDb()
    try {
      const admin = ensureDefaultAdminUser(
        { email: 'info@luminovia.org', passwordHash: DUMMY_HASH },
        client.db,
      )
      const adminActor: SessionActor = {
        id: admin.userId,
        email: 'info@luminovia.org',
        name: 'Admin',
        role: 'admin',
        companyId: null,
      }
      const compA = createCompany(
        adminActor,
        {
          code: 'CMPA',
          name: 'Company A',
          labelTone: 'blue',
          contactPerson: 'A',
          contactEmail: 'a@comp.test',
          phone: '',
          description: '',
          defaultHasCredentials: false,
        },
        client.db,
      )
      const compB = createCompany(
        adminActor,
        {
          code: 'CMPB',
          name: 'Company B',
          labelTone: 'green',
          contactPerson: 'B',
          contactEmail: 'b@comp.test',
          phone: '',
          description: '',
          defaultHasCredentials: false,
        },
        client.db,
      )
      const userA = createUser(
        adminActor,
        { email: 'a@comp.test', name: 'User A', role: 'company', companyId: compA.id },
        DUMMY_HASH,
        client.db,
      )
      const userB = createUser(
        adminActor,
        { email: 'b@comp.test', name: 'User B', role: 'company', companyId: compB.id },
        DUMMY_HASH,
        client.db,
      )
      const lec = createUser(
        adminActor,
        { email: 'lec@comp.test', name: 'Lecturer', role: 'lecturer' },
        DUMMY_HASH,
        client.db,
      )
      const actorA: SessionActor = {
        id: userA.id,
        email: userA.email,
        name: userA.name,
        role: 'company',
        companyId: compA.id,
      }
      const actorB: SessionActor = {
        id: userB.id,
        email: userB.email,
        name: userB.name,
        role: 'company',
        companyId: compB.id,
      }
      const lecActor: SessionActor = {
        id: lec.id,
        email: lec.email,
        name: lec.name,
        role: 'lecturer',
        companyId: null,
      }

      // Invoice update by admin
      const inv = createInvoice(
        lecActor,
        { invoiceNumber: 'INV-1', amountCents: 100000, notes: 'initial' },
        undefined,
        client.db,
      )
      const updatedInv = updateInvoiceByAdmin(
        adminActor,
        inv.id,
        { invoiceNumber: 'INV-1B', amountCents: 125000, status: 'paid', notes: 'settled' },
        client.db,
      )
      expect(updatedInv.invoiceNumber).toBe('INV-1B')
      expect(updatedInv.amountCents).toBe(125000)
      expect(updatedInv.status).toBe('paid')

      // Avatar upload + rating redaction strips authorAvatarFileId for other company
      const avatar = createFileRecord(
        actorA,
        {
          category: 'avatar',
          originalName: 'avatar.png',
          storedName: 'avatar-a.png',
          mimeType: 'image/png',
          sizeBytes: 256,
        },
        client.db,
      )
      expect(() =>
        updateFileRecord(actorA, avatar.id, { category: 'material' }, client.db),
      ).toThrow(DaoError)

      const rating = createRating(
        actorA,
        { lecturerId: lec.id, stars: 4, comment: 'Good' },
        client.db,
      )
      const editedRating = updateRating(
        actorA,
        rating.id,
        { stars: 5, comment: 'Excellent' },
        client.db,
      )
      expect(editedRating.stars).toBe(5)
      expect(() =>
        updateRating(actorB, rating.id, { stars: 1, comment: 'Hack' }, client.db),
      ).toThrow(DaoError)

      const ownList = listRatings(actorA, lec.id, client.db)
      expect(ownList[0]?.authorAvatarFileId).toBe(avatar.id)
      const redactedList = listRatings(actorB, lec.id, client.db)
      expect(redactedList[0]?.authorAvatarFileId).toBeNull()
      expect(redactedList[0]?.authorName).toBe('Verifiziertes Unternehmen')

      // Ticket message delete (admin only)
      const ticket = createTicket(
        lecActor,
        { subject: 'Help', category: 'technical', priority: 'normal', body: 'First message' },
        client.db,
      )
      const replied = replyToTicket(adminActor, ticket.id, { body: 'Reply message' }, client.db)
      const msgToDelete = replied.messages?.[1]?.id
      expect(msgToDelete).toBeTruthy()
      expect(() => deleteTicketMessage(lecActor, ticket.id, msgToDelete!, client.db)).toThrow(
        DaoError,
      )
      const afterDelete = deleteTicketMessage(adminActor, ticket.id, msgToDelete!, client.db)
      expect(afterDelete.messages?.length).toBe(1)

      // Retry & delete job
      const job = enqueueJob(client.db, {
        type: 'email:send',
        payload: { to: 'x@test.de', subject: 'Hi', text: 'Test' },
        runAfterIso: '2027-01-01T00:00:00.000Z',
        nowIso: '2027-01-01T00:00:00.000Z',
      })
      client.db
        .update(s.jobs)
        .set({ status: 'failed', attempts: 5, lastError: 'timeout' })
        .where(eq(s.jobs.id, job.id))
        .run()
      const retried = retryJobByAdmin(adminActor, job.id, client.db)
      expect(retried.status).toBe('pending')
      expect(retried.attempts).toBe(0)
      expect(retried.lastError).toBeNull()

      const deleted = deleteJobByAdmin(adminActor, job.id, client.db)
      expect(deleted).toEqual({ deleted: true, id: job.id })
    } finally {
      client.close()
    }
  })
})

describe('scripts/cms.ts CLI', () => {
  test('health --json and stats --json work against a temp SQLite DB', async () => {
    const { dbPath, client } = await setupTempDb()
    client.close()

    const env = { ...process.env, DATABASE_PATH: dbPath, FILES_DIR: join(tmpdir(), 'lum-cli-f') }
    const healthProc = Bun.spawn(['bun', 'scripts/cms.ts', 'health', '--json'], { env })
    const healthOut = await new Response(healthProc.stdout).text()
    expect(await healthProc.exited).toBe(0)
    const healthJson = JSON.parse(healthOut)
    expect(healthJson.ok).toBe(true)
    expect(healthJson.database.journalMode).toBe('wal')

    const statsProc = Bun.spawn(['bun', 'scripts/cms.ts', 'stats', '--json'], { env })
    const statsOut = await new Response(statsProc.stdout).text()
    expect(await statsProc.exited).toBe(0)
    const statsJson = JSON.parse(statsOut)
    expect(typeof statsJson.users).toBe('number')
    expect(statsJson.jobCounts).toBeDefined()
  })
})
