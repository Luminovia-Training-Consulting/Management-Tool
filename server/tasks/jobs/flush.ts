import { existsSync } from 'node:fs'
import { eq } from 'drizzle-orm'
import { pruneOldAuditLogs } from '../../dao/audit.dao'
import type { EmailAttachmentRef } from '../../dao/audit.dao'
import { processAutoImportDirectory } from '../../dao/auto-import.dao'
import { enqueueDueCourseReminders } from '../../dao/courses.dao'
import {
  claimDueJobs,
  markJobCompleted,
  markJobFailed,
  pruneOldJobsAndNotifications,
} from '../../dao/jobs.dao'
import { getEffectiveSmtpConfig } from '../../dao/settings.dao'
import { getDb } from '../../db/client'
import { files } from '../../db/schema'
import { resolveFilesDir, resolveSafeStoredFilePath } from '../../utils/file-storage'
import { createSmtpTransport } from '../../utils/mailer'

interface EmailJobPayload {
  to: string
  subject: string
  text: string
  html?: string
  attachments?: EmailAttachmentRef[]
}

const LOCK_DURATION_MS = 60_000
const BASE_RETRY_MS = 30_000

function resolveSafeAttachmentPath(filesDir: string, storedName: string): string | null {
  try {
    const target = resolveSafeStoredFilePath(filesDir, storedName)
    return existsSync(target) ? target : null
  } catch {
    return null
  }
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
    description:
      'Enqueue due course reminders, prune old completed rows, and flush due outbox email jobs',
  },
  async run() {
    const { db } = getDb()
    const now = new Date()
    const nowIso = now.toISOString()

    // Enqueue 7-day lecturer reminders, enforce 30-day retention, and ingest drop-in JSON files.
    const reminders = enqueueDueCourseReminders(nowIso, db)
    pruneOldJobsAndNotifications(db, nowIso)
    const prunedAuditLogs = pruneOldAuditLogs(nowIso, 30, db)
    const autoImport = processAutoImportDirectory(nowIso, 30, db)

    const lockUntilIso = new Date(now.getTime() + LOCK_DURATION_MS).toISOString()
    // Claim batch synchronously inside an IMMEDIATE transaction.
    const dueJobs = claimDueJobs(db, { nowIso, lockUntilIso, limit: 25 })
    if (dueJobs.length === 0) {
      return {
        result: {
          remindersEnqueued: reminders.enqueued,
          prunedAuditLogs,
          autoImported: autoImport.processed,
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
        prunedAuditLogs,
        autoImported: autoImport.processed,
        claimed: dueJobs.length,
        completed,
        failed,
      },
    }
  },
})
