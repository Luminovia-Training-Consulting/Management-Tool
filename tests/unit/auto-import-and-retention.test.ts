import { describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { insertAuditLogInTx, listAuditLogs, pruneOldAuditLogs } from '../../server/dao/audit.dao'
import type { SessionActor } from '../../server/dao/audit.dao'
import { processAutoImportDirectory } from '../../server/dao/auto-import.dao'
import { enqueueJob, listJobs, pruneOldJobsAndNotifications } from '../../server/dao/jobs.dao'
import { syncDatabaseSchema } from '../../server/dao/schema-sync.dao'
import { ensureDefaultAdminUser } from '../../server/dao/seed.dao'
import { createDbClient } from '../../server/db/client'
import { courses, jobs } from '../../server/db/schema'
import { eq } from 'drizzle-orm'

const DUMMY_HASH = Bun.password.hashSync('TestPass-2027!', { algorithm: 'argon2id' })

async function setupIsolatedEnv() {
  const dir = mkdtempSync(join(tmpdir(), 'lum-auto-import-'))
  const dbPath = join(dir, 'luminovia.db')
  const importsDir = join(dir, 'imports')
  const prevImportDir = process.env.AUTO_IMPORT_DIR
  const prevAuditPath = process.env.AUDIT_LOG_PATH
  delete process.env.AUDIT_LOG_PATH
  process.env.AUTO_IMPORT_DIR = importsDir
  const client = createDbClient(dbPath)
  await syncDatabaseSchema(client.db)
  const admin = ensureDefaultAdminUser(
    { email: 'info@luminovia.org', passwordHash: DUMMY_HASH },
    client.db,
  )
  const actor: SessionActor = {
    id: admin.userId,
    email: 'info@luminovia.org',
    name: 'Admin',
    role: 'admin',
    companyId: null,
  }
  const cleanup = () => {
    if (prevImportDir === undefined) delete process.env.AUTO_IMPORT_DIR
    else process.env.AUTO_IMPORT_DIR = prevImportDir
    if (prevAuditPath === undefined) delete process.env.AUDIT_LOG_PATH
    else process.env.AUDIT_LOG_PATH = prevAuditPath
    client.sqlite.close()
    rmSync(dir, { recursive: true, force: true })
  }
  return { dir, importsDir, client, actor, cleanup }
}

describe('30-day retention & drop-in JSON auto-import', () => {
  test('prunes audit.jsonl entries and failed jobs older than 30 days', async () => {
    const { client, actor, cleanup } = await setupIsolatedEnv()
    try {
      const nowIso = '2026-12-31T12:00:00.000Z'
      const oldIso = '2026-11-15T12:00:00.000Z'
      const recentIso = '2026-12-20T12:00:00.000Z'

      insertAuditLogInTx(client.db, {
        actor,
        action: 'test.old',
        entityType: 'system',
        entityId: 'old-1',
        summary: 'Old audit entry',
        nowIso: oldIso,
      })
      insertAuditLogInTx(client.db, {
        actor,
        action: 'test.recent',
        entityType: 'system',
        entityId: 'recent-1',
        summary: 'Recent audit entry',
        nowIso: recentIso,
      })

      const removedLogs = pruneOldAuditLogs(nowIso, 30, client.db)
      expect(removedLogs).toBe(1)
      const remainingLogs = listAuditLogs(actor, 50, client.db)
      expect(remainingLogs.some((e) => e.entityId === 'old-1')).toBe(false)
      expect(remainingLogs.some((e) => e.entityId === 'recent-1')).toBe(true)

      const oldFailed = enqueueJob(client.db, {
        type: 'email:send',
        payload: { to: 'a@example.com', subject: 'old', text: 'old' },
        runAfterIso: oldIso,
        nowIso: oldIso,
      })
      const recentFailed = enqueueJob(client.db, {
        type: 'email:send',
        payload: { to: 'b@example.com', subject: 'recent', text: 'recent' },
        runAfterIso: recentIso,
        nowIso: recentIso,
      })
      client.db
        .update(jobs)
        .set({ status: 'failed', updatedAt: oldIso })
        .where(eq(jobs.id, oldFailed.id))
        .run()
      client.db
        .update(jobs)
        .set({ status: 'failed', updatedAt: recentIso })
        .where(eq(jobs.id, recentFailed.id))
        .run()

      const { prunedJobs } = pruneOldJobsAndNotifications(client.db, nowIso)
      expect(prunedJobs).toBe(1)
      const remainingJobs = listJobs(20, client.db)
      expect(remainingJobs.some((j) => j.id === oldFailed.id)).toBe(false)
      expect(remainingJobs.some((j) => j.id === recentFailed.id)).toBe(true)
    } finally {
      cleanup()
    }
  })

  test('auto-imports drop-in JSON courses, moves files to processed/, logs audit, and prunes old processed files', async () => {
    const { importsDir, client, actor, cleanup } = await setupIsolatedEnv()
    try {
      const nowIso = '2026-12-31T12:00:00.000Z'
      const processedDir = join(importsDir, 'processed')
      processAutoImportDirectory(nowIso, 30, client.db)

      const staleArchive = join(processedDir, 'stale-old-import.json')
      writeFileSync(staleArchive, '{}', 'utf8')
      const staleTime = new Date(new Date(nowIso).getTime() - 40 * 86_400_000)
      utimesSync(staleArchive, staleTime, staleTime)

      const validPayload = {
        title: 'Auto-Imported TypeScript Workshop',
        description: 'Imported from drop-in folder',
        companyCode: 'AUTO',
        companyName: 'Auto Partner GmbH',
        contactPerson: 'Erika Muster',
        contactEmail: 'erika@auto-partner.de',
        targetMode: 'draft',
        companyPriceCents: 240000,
        sessions: [
          {
            startDate: '2027-03-10',
            endDate: '2027-03-12',
            startTime: '09:00',
            endTime: '16:30',
            label: 'Block 1',
          },
        ],
      }
      writeFileSync(join(importsDir, '01-valid-course.json'), JSON.stringify(validPayload), 'utf8')
      writeFileSync(join(importsDir, '02-invalid.json'), '{not-valid-json', 'utf8')

      const result = processAutoImportDirectory(nowIso, 30, client.db)
      expect(result.processed).toBe(1)
      expect(result.failed).toBe(1)
      expect(result.prunedFiles).toBe(1)
      expect(existsSync(staleArchive)).toBe(false)

      const courseRows = client.db.select().from(courses).all()
      expect(courseRows.some((c) => c.title === 'Auto-Imported TypeScript Workshop')).toBe(true)

      const archived = readdirSync(processedDir)
      expect(
        archived.some((f) => f.includes('01-valid-course.json') && !f.endsWith('.failed')),
      ).toBe(true)
      expect(archived.some((f) => f.includes('02-invalid.json.failed'))).toBe(true)

      const logs = listAuditLogs(actor, 50, client.db)
      expect(logs.some((l) => l.action === 'auto_import.processed')).toBe(true)
      expect(logs.some((l) => l.action === 'auto_import.failed')).toBe(true)
    } finally {
      cleanup()
    }
  })
})
