import { existsSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { eq } from 'drizzle-orm'
import { enqueueDueCourseReminders } from '../../dao/courses.dao'
import { claimDueJobs, markJobCompleted, markJobFailed } from '../../dao/jobs.dao'
import { getEffectiveSmtpConfig } from '../../dao/settings.dao'
import { getDb } from '../../db/client'
import { files } from '../../db/schema'
import { createSmtpTransport } from '../../utils/mailer'

interface EmailAttachmentRef {
  fileId: string
  filename?: string
}

interface EmailJobPayload {
  to: string
  subject: string
  text: string
  html?: string
  attachments?: EmailAttachmentRef[]
}

const LOCK_DURATION_MS = 60_000
const BASE_RETRY_MS = 30_000

function resolveFilesDir(): string {
  if (process.env.FILES_DIR) return resolve(process.env.FILES_DIR)
  if (process.env.DATA_DIR) return resolve(join(process.env.DATA_DIR, 'files'))
  return resolve('./.data/files')
}

function resolveSafeAttachmentPath(filesDir: string, storedName: string): string | null {
  const base = resolve(filesDir)
  const target = resolve(join(base, storedName))
  const prefix = base.endsWith(sep) ? base : `${base}${sep}`
  if (target === base || !target.startsWith(prefix)) return null
  return existsSync(target) ? target : null
}

function resolveEmailAttachments(
  db: ReturnType<typeof getDb>['db'],
  refs?: EmailAttachmentRef[],
): Array<{ filename: string; path: string; contentType: string }> {
  if (!refs || refs.length === 0) return []
  const filesDir = resolveFilesDir()
  const resolved: Array<{ filename: string; path: string; contentType: string }> = []

  for (const ref of refs) {
    const fileId = ref.fileId?.trim()
    if (!fileId) continue
    const row = db
      .select({
        storedName: files.storedName,
        originalName: files.originalName,
        mimeType: files.mimeType,
      })
      .from(files)
      .where(eq(files.id, fileId))
      .get()
    if (!row) continue
    const fullPath = resolveSafeAttachmentPath(filesDir, row.storedName)
    if (!fullPath) continue
    const safeName = (ref.filename?.trim() || row.originalName || 'attachment')
      .replaceAll('\\', '/')
      .split('/')
      .pop()
    resolved.push({
      filename: safeName || 'attachment',
      path: fullPath,
      contentType: row.mimeType || 'application/octet-stream',
    })
  }
  return resolved
}

export default defineTask({
  meta: {
    name: 'jobs:flush',
    description: 'Enqueue due course reminders and flush due outbox email jobs from SQLite',
  },
  async run() {
    const { db } = getDb()
    const now = new Date()
    const nowIso = now.toISOString()

    // Enqueue 7-day lecturer reminders before claiming due jobs.
    const reminders = enqueueDueCourseReminders(nowIso, db)

    const lockUntilIso = new Date(now.getTime() + LOCK_DURATION_MS).toISOString()
    // Claim batch synchronously inside an IMMEDIATE transaction.
    const dueJobs = claimDueJobs(db, { nowIso, lockUntilIso, limit: 25 })
    if (dueJobs.length === 0) {
      return {
        result: {
          remindersEnqueued: reminders.enqueued,
          claimed: 0,
          completed: 0,
          failed: 0,
        },
      }
    }

    const smtpConfig = getEffectiveSmtpConfig(db)
    const mailer = smtpConfig
      ? {
          from: smtpConfig.from,
          transport: createSmtpTransport(smtpConfig),
        }
      : null
    let completed = 0
    let failed = 0

    try {
      for (const job of dueJobs) {
        const doneAtIso = new Date().toISOString()
        try {
          if (job.type === 'email:send') {
            const payload = JSON.parse(job.payloadJson) as EmailJobPayload
            const attachments = resolveEmailAttachments(db, payload.attachments)
            if (!mailer) {
              // Simulate delivery cleanly in dev/test when SMTP host is unset.
              console.info(
                `[outbox-dev] email:send -> ${payload.to} | ${payload.subject}${attachments.length > 0 ? ` (${attachments.length} attachment(s))` : ''}`,
              )
            } else {
              await mailer.transport.sendMail({
                from: mailer.from,
                to: payload.to,
                subject: payload.subject,
                text: payload.text,
                html: payload.html,
                ...(attachments.length > 0 ? { attachments } : {}),
              })
            }
          } else {
            throw new Error(`Unsupported job type: ${job.type}`)
          }

          markJobCompleted(db, job.id, doneAtIso)
          completed += 1
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          const backoffMs = BASE_RETRY_MS * Math.pow(2, Math.max(0, job.attempts - 1))
          const nextRunAfterIso = new Date(Date.now() + backoffMs).toISOString()
          markJobFailed(db, job.id, message, nextRunAfterIso, doneAtIso)
          failed += 1
        }
      }
    } finally {
      mailer?.transport.close()
    }

    return {
      result: {
        remindersEnqueued: reminders.enqueued,
        claimed: dueJobs.length,
        completed,
        failed,
      },
    }
  },
})
