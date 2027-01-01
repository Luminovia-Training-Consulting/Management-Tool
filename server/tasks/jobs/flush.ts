import { existsSync } from 'node:fs'
import { pruneOldAuditLogs } from '../../dao/audit.dao'
import type { EmailAttachmentRef } from '../../dao/audit.dao'
import { processAutoImportDirectory } from '../../dao/auto-import.dao'
import { enqueueDueAccessReminders, enqueueDueCourseReminders } from '../../dao/courses.dao'
import { getEmailAttachmentFilesByIds } from '../../dao/files.dao'
import {
  claimDueJobs,
  markJobCompleted,
  markJobFailed,
  pruneOldJobsAndNotifications,
} from '../../dao/jobs.dao'
import { getEffectiveSmtpConfig } from '../../dao/settings.dao'
import { getDb, getDbSchemaSyncAdapter } from '../../db/client'
import { safeFilename } from '../../utils/api'
import { resolveFilesDir, resolveSafeStoredFilePath } from '../../utils/file-storage'
import { createSmtpTransport, sanitizeSmtpError } from '../../utils/mailer'

interface EmailJobPayload {
  to: string
  subject: string
  text: string
  html?: string
  attachments?: EmailAttachmentRef[]
}

const LOCK_DURATION_MS = 180_000
const BASE_RETRY_MS = 30_000
const PRUNE_INTERVAL_MS = 10 * 60_000

let flushInFlight: Promise<{ result: Record<string, unknown> }> | null = null
let lastPruneAtMs = 0

function resolveSafeAttachmentPath(filesDir: string, storedName: string): string | null {
  try {
    const target = resolveSafeStoredFilePath(filesDir, storedName)
    return existsSync(target) ? target : null
  } catch {
    return null
  }
}

function resolveEmailAttachments(
  filesDir: string,
  fileMap: ReturnType<typeof getEmailAttachmentFilesByIds>,
  refs?: EmailAttachmentRef[],
): Array<{ filename: string; path: string; contentType: string }> {
  if (!refs || refs.length === 0) return []
  const resolved: Array<{ filename: string; path: string; contentType: string }> = []
  for (const ref of refs) {
    const fileId = ref.fileId?.trim()
    if (!fileId) continue
    const row = fileMap.get(fileId)
    if (!row) continue
    const fullPath = resolveSafeAttachmentPath(filesDir, row.storedName)
    if (!fullPath) continue
    const safeName = safeFilename(ref.filename?.trim() || row.originalName || 'attachment')
    resolved.push({
      filename: safeName || 'attachment',
      path: fullPath,
      contentType: row.mimeType || 'application/octet-stream',
    })
  }
  return resolved
}

async function runFlushOnce(): Promise<{ result: Record<string, unknown> }> {
  const { db } = getDb()
  const now = new Date()
  const nowMs = now.getTime()
  const nowIso = now.toISOString()

  const reminders = enqueueDueCourseReminders(nowIso, db)
  const accessReminders = enqueueDueAccessReminders(nowIso, db)
  let prunedAuditLogs = 0
  if (nowMs - lastPruneAtMs >= PRUNE_INTERVAL_MS) {
    pruneOldJobsAndNotifications(db, nowIso)
    prunedAuditLogs = pruneOldAuditLogs(nowIso, 30, db)
    getDbSchemaSyncAdapter(db)?.optimizeDatabase()
    lastPruneAtMs = nowMs
  }
  const autoImport = processAutoImportDirectory(nowIso, 30, db)

  const lockUntilIso = new Date(nowMs + LOCK_DURATION_MS).toISOString()
  const dueJobs = claimDueJobs(db, { nowIso, lockUntilIso, limit: 25 })
  if (dueJobs.length === 0) {
    return {
      result: {
        remindersEnqueued: reminders.enqueued,
        accessRemindersEnqueued: accessReminders.enqueued,
        prunedAuditLogs,
        autoImported: autoImport.processed,
        claimed: 0,
        completed: 0,
        failed: 0,
      },
    }
  }

  const parsedByJobId = new Map<string, EmailJobPayload>()
  const neededFileIds: string[] = []
  for (const job of dueJobs) {
    if (job.type !== 'email:send') continue
    try {
      const payload = JSON.parse(job.payloadJson) as EmailJobPayload
      parsedByJobId.set(job.id, payload)
      if (payload.attachments) {
        for (const ref of payload.attachments) {
          const fid = ref.fileId?.trim()
          if (fid) neededFileIds.push(fid)
        }
      }
    } catch {
      // Malformed JSON handled per-job inside loop below.
    }
  }
  const filesDir = resolveFilesDir()
  const attachmentFileMap =
    neededFileIds.length > 0 ? getEmailAttachmentFilesByIds(neededFileIds, db) : new Map()

  const smtpConfig = getEffectiveSmtpConfig(db)
  const mailer = smtpConfig
    ? { from: smtpConfig.from, transport: createSmtpTransport(smtpConfig, { pool: true }) }
    : null
  let completed = 0
  let failed = 0

  try {
    for (const job of dueJobs) {
      const doneAtIso = new Date().toISOString()
      try {
        if (job.type === 'email:send') {
          const payload =
            parsedByJobId.get(job.id) ?? (JSON.parse(job.payloadJson) as EmailJobPayload)
          const attachments = resolveEmailAttachments(
            filesDir,
            attachmentFileMap,
            payload.attachments,
          )
          if (!mailer) {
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
        const message = sanitizeSmtpError(error, smtpConfig ?? undefined)
        const backoffMs = BASE_RETRY_MS * Math.pow(2, Math.max(0, job.attempts - 1))
        markJobFailed(
          db,
          job.id,
          message,
          new Date(Date.now() + backoffMs).toISOString(),
          doneAtIso,
        )
        failed += 1
      }
    }
  } finally {
    mailer?.transport.close()
  }

  return {
    result: {
      remindersEnqueued: reminders.enqueued,
      accessRemindersEnqueued: accessReminders.enqueued,
      prunedAuditLogs,
      autoImported: autoImport.processed,
      claimed: dueJobs.length,
      completed,
      failed,
    },
  }
}

export async function waitForInFlightFlush(): Promise<void> {
  if (flushInFlight) {
    await flushInFlight.catch(() => {})
  }
}

export default defineTask({
  meta: {
    name: 'jobs:flush',
    description:
      'Enqueue due course & access reminders, prune old rows, and flush due outbox email jobs',
  },
  run() {
    if (flushInFlight) return flushInFlight
    flushInFlight = runFlushOnce().finally(() => {
      flushInFlight = null
    })
    return flushInFlight
  },
})
