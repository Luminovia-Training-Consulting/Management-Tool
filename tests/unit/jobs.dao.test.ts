import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ical from 'ical-generator'
import { getDatabaseHealth } from '../../server/dao/health.dao'
import {
  claimDueJobs,
  enqueueJob,
  markJobCompleted,
  markJobFailed,
} from '../../server/dao/jobs.dao'
import { runMigrations } from '../../server/dao/migrate.dao'
import { createDbClient } from '../../server/db/client'

const tempDirs: string[] = []

function setupTempDb() {
  const dir = mkdtempSync(join(tmpdir(), 'luminovia-dao-test-'))
  tempDirs.push(dir)
  const client = createDbClient(join(dir, 'test.db'))
  runMigrations(client.db, './drizzle')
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

describe('SQLite WAL, migrations, jobs DAO & runtime primitives', () => {
  test('database initializes in WAL mode with foreign_keys = ON', () => {
    const client = setupTempDb()
    try {
      const health = getDatabaseHealth(client)
      expect(health.journalMode).toBe('wal')
      expect(health.foreignKeys).toBe(1)
      expect(health.sqliteVersion.length).toBeGreaterThan(0)
    } finally {
      client.close()
    }
  })

  test('jobs outbox supports enqueue, synchronous claim, crash recovery, retry, and completion', () => {
    const client = setupTempDb()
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

      // Claim job and lock until t2
      const firstClaim = claimDueJobs(client.db, { nowIso: t0, lockUntilIso: t2 })
      expect(firstClaim).toHaveLength(1)
      expect(firstClaim[0]?.status).toBe('processing')
      expect(firstClaim[0]?.attempts).toBe(1)

      // Cannot re-claim before lock expires
      expect(claimDueJobs(client.db, { nowIso: t1, lockUntilIso: t2 })).toHaveLength(0)

      // Crash recovery: reclaim once lockedUntil has expired
      const reclaimed = claimDueJobs(client.db, { nowIso: t2, lockUntilIso: t3 })
      expect(reclaimed).toHaveLength(1)
      expect(reclaimed[0]?.attempts).toBe(2)

      // Failure schedules retry while attempts < maxAttempts
      const retried = markJobFailed(client.db, job.id, 'SMTP timeout', t3, t2)
      expect(retried?.status).toBe('pending')
      expect(retried?.lockedUntil).toBeNull()
      expect(retried?.lastError).toBe('SMTP timeout')

      // Claim again and complete
      const finalClaim = claimDueJobs(client.db, { nowIso: t3, lockUntilIso: t3 })
      expect(finalClaim).toHaveLength(1)
      expect(finalClaim[0]?.attempts).toBe(3)

      const completed = markJobCompleted(client.db, job.id, t3)
      expect(completed?.status).toBe('completed')
      expect(completed?.lockedUntil).toBeNull()
    } finally {
      client.close()
    }
  })

  test('markJobFailed marks job failed once maxAttempts is exhausted', () => {
    const client = setupTempDb()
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

  test('Bun.password supports argon2id and legacy bcrypt verification', async () => {
    const argonHash = await Bun.password.hash('luminovia-pass', { algorithm: 'argon2id' })
    const bcryptHash = await Bun.password.hash('luminovia-pass', { algorithm: 'bcrypt' })

    expect(await Bun.password.verify('luminovia-pass', argonHash)).toBe(true)
    expect(await Bun.password.verify('wrong', argonHash)).toBe(false)
    expect(await Bun.password.verify('luminovia-pass', bcryptHash)).toBe(true)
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
