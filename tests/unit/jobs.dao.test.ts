import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import ical from 'ical-generator'
import { getDatabaseHealth } from '../../server/dao/schema-sync.dao'
import {
  claimDueJobs,
  enqueueJob,
  markJobCompleted,
  markJobFailed,
} from '../../server/dao/jobs.dao'
import { syncDatabaseSchema } from '../../server/dao/schema-sync.dao'
import { ensureDefaultAdminUser, ensureDefaultWikiArticles } from '../../server/dao/seed.dao'
import { seedInitialDatabase } from '../fixtures/e2e-seed'
import { createDbClient } from '../../server/db/client'
import { courses, users, wikiArticles } from '../../server/db/schema'

const tempDirs: string[] = []
const DUMMY_HASH = '$argon2id$v=19$m=65536,t=2,p=1$dummy$dummyhashvalue'

async function setupTempDb() {
  const dir = mkdtempSync(join(tmpdir(), 'luminovia-dao-test-'))
  tempDirs.push(dir)
  const client = createDbClient(join(dir, 'test.db'))
  await syncDatabaseSchema(client.db)
  return client
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('SQLite WAL, declarative ORM schema sync, relations, default admin & jobs DAO', () => {
  test('database initializes in WAL mode with foreign_keys = ON and idempotent syncDatabaseSchema', async () => {
    const client = await setupTempDb()
    try {
      const health = getDatabaseHealth(client)
      expect(health.journalMode).toBe('wal')
      expect(health.foreignKeys).toBe(1)
      expect(health.sqliteVersion.length).toBeGreaterThan(0)

      const secondSync = await syncDatabaseSchema(client.db)
      expect(secondSync.appliedStatements).toBe(0)
    } finally {
      client.close()
    }
  })

  test('Eloquent-style Drizzle relational queries return nested company, lecturer, profile, and sessions', async () => {
    const client = await setupTempDb()
    try {
      seedInitialDatabase(
        {
          admin: DUMMY_HASH,
          lecturer: DUMMY_HASH,
          lecturer2: DUMMY_HASH,
          company: DUMMY_HASH,
          company2: DUMMY_HASH,
        },
        client.db,
      )

      const rows = client.db.query.courses
        .findMany({
          with: { company: true, lecturer: true, sessions: true },
        })
        .sync()
      expect(rows.length).toBe(7)
      const assigned = rows.find((c) => c.lecturerId !== null)
      expect(assigned?.company.name.length).toBeGreaterThan(0)
      expect(assigned?.lecturer?.email.length).toBeGreaterThan(0)
      expect(assigned?.sessions.length).toBeGreaterThan(0)

      const lecturer = client.db.query.users
        .findFirst({
          where: eq(users.email, 'dozent@luminovia.de'),
          with: { lecturerProfile: true, assignedCourses: true },
        })
        .sync()
      expect(lecturer?.lecturerProfile?.payoutMode).toBe('percent')
      expect(lecturer?.assignedCourses.length).toBeGreaterThan(0)

      const courseLookup = client.db.query.courses
        .findFirst({
          where: eq(courses.courseCode, 'KRS-2027-0001'),
          with: { ratings: true, invoices: true },
        })
        .sync()
      expect(courseLookup?.ratings.length).toBe(1)
      expect(courseLookup?.invoices.length).toBe(1)
    } finally {
      client.close()
    }
  })

  test('ensureDefaultAdminUser and ensureDefaultWikiArticles work on empty and seeded DBs idempotently', async () => {
    const client = await setupTempDb()
    try {
      const hash1 = await Bun.password.hash('FirstPass!2027', { algorithm: 'argon2id' })
      const hash2 = await Bun.password.hash('SecondPass!2027', { algorithm: 'argon2id' })

      const created = ensureDefaultAdminUser(
        { email: 'INFO@Luminovia.org', name: 'Luminovia Administration', passwordHash: hash1 },
        client.db,
      )
      expect(created.created).toBe(true)
      expect(created.updated).toBe(false)

      const stored = client.db.query.users
        .findFirst({ where: eq(users.email, 'info@luminovia.org') })
        .sync()
      expect(stored?.role).toBe('admin')
      expect(stored?.isActive).toBe(true)
      expect(await Bun.password.verify('FirstPass!2027', stored!.passwordHash)).toBe(true)

      const noop = ensureDefaultAdminUser(
        { email: 'info@luminovia.org', passwordHash: hash1 },
        client.db,
      )
      expect(noop.created).toBe(false)
      expect(noop.updated).toBe(false)

      const rotated = ensureDefaultAdminUser(
        {
          email: 'info@luminovia.org',
          passwordHash: hash2,
          updateExistingPassword: true,
        },
        client.db,
      )
      expect(rotated.updated).toBe(true)
      const afterRotate = client.db.query.users
        .findFirst({ where: eq(users.email, 'info@luminovia.org') })
        .sync()
      expect(afterRotate?.sessionVersion).toBe(2)
      expect(await Bun.password.verify('SecondPass!2027', afterRotate!.passwordHash)).toBe(true)

      const wiki1 = ensureDefaultWikiArticles(client.db)
      expect(wiki1.inserted).toBe(9)
      const wiki2 = ensureDefaultWikiArticles(client.db)
      expect(wiki2.inserted).toBe(0)
      expect(client.db.select().from(wikiArticles).all().length).toBe(9)
    } finally {
      client.close()
    }
  })

  test('jobs outbox supports enqueue, synchronous claim, crash recovery, retry, and completion', async () => {
    const client = await setupTempDb()
    try {
      const t0 = '2026-12-28T10:00:00.000Z'
      const t1 = '2026-12-28T10:01:00.000Z'
      const t2 = '2026-12-28T10:05:00.000Z'
      const t3 = '2026-12-28T10:10:00.000Z'

      const job = enqueueJob(client.db, {
        type: 'email:send',
        payload: { to: 'trainer@example.com', subject: 'Welcome', text: 'Hello' },
        runAfterIso: t0,
        nowIso: t0,
        maxAttempts: 3,
      })
      expect(job.status).toBe('pending')
      expect(job.attempts).toBe(0)

      const claimed1 = claimDueJobs(client.db, {
        nowIso: t0,
        lockUntilIso: t2,
        limit: 10,
      })
      expect(claimed1).toHaveLength(1)
      expect(claimed1[0]?.status).toBe('processing')
      expect(claimed1[0]?.attempts).toBe(1)

      // Locked job should not be claimed again before lockedUntil
      const claimedWhileLocked = claimDueJobs(client.db, {
        nowIso: t1,
        lockUntilIso: t3,
      })
      expect(claimedWhileLocked).toHaveLength(0)

      // Failed job transitions back to pending with backoff
      const retried = markJobFailed(client.db, job.id, 'SMTP timeout', t3, t1)
      expect(retried?.status).toBe('pending')
      expect(retried?.lastError).toBe('SMTP timeout')

      // Claim again after runAfter and complete
      const claimed2 = claimDueJobs(client.db, {
        nowIso: t3,
        lockUntilIso: '2026-12-28T10:15:00.000Z',
      })
      expect(claimed2).toHaveLength(1)
      expect(claimed2[0]?.attempts).toBe(2)

      const completed = markJobCompleted(client.db, job.id, t3)
      expect(completed?.status).toBe('completed')
      expect(completed?.lockedUntil).toBeNull()
    } finally {
      client.close()
    }
  })

  test('markJobFailed marks job failed once maxAttempts is exhausted', async () => {
    const client = await setupTempDb()
    try {
      const t0 = '2026-12-28T10:00:00.000Z'
      const job = enqueueJob(client.db, {
        type: 'email:send',
        payload: { to: 'fail@example.com', subject: 'Fail', text: 'Oops' },
        runAfterIso: t0,
        nowIso: t0,
        maxAttempts: 1,
      })

      claimDueJobs(client.db, { nowIso: t0, lockUntilIso: '2026-12-28T10:05:00.000Z' })
      const failed = markJobFailed(client.db, job.id, 'Hard bounce', '2026-12-28T10:10:00.000Z', t0)
      expect(failed?.status).toBe('failed')
      expect(failed?.attempts).toBe(1)
    } finally {
      client.close()
    }
  })

  test('Bun.password supports argon2id password hashing and verification', async () => {
    const argonHash = await Bun.password.hash('luminovia-pass', { algorithm: 'argon2id' })

    expect(await Bun.password.verify('luminovia-pass', argonHash)).toBe(true)
    expect(await Bun.password.verify('wrong', argonHash)).toBe(false)
  })

  test('ical-generator emits Europe/Berlin VCALENDAR output', () => {
    const calendar = ical({ name: 'Luminovia Schedule', timezone: 'Europe/Berlin' })
    calendar.createEvent({
      start: new Date('2026-12-28T08:00:00.000Z'),
      end: new Date('2026-12-28T16:00:00.000Z'),
      summary: 'TypeScript Workshop',
    })
    const output = calendar.toString()
    expect(output).toContain('BEGIN:VCALENDAR')
    expect(output).toContain('SUMMARY:TypeScript Workshop')
    expect(output).toContain('Europe/Berlin')
  })
})
