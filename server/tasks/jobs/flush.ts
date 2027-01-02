import { pruneOldAuditLogs } from '../../dao/audit.dao'
import type { EmailAttachmentRef } from '../../dao/audit.dao'
import { processAutoImportDirectory } from '../../dao/auto-import.dao'
import { purgeStaleResolvedChangeRequests } from '../../dao/change-requests.dao'
import { enqueueDueAccessReminders, enqueueDueCourseReminders } from '../../dao/courses.dao'
import { getEmailAttachmentFilesByIds } from '../../dao/files.dao'
import {
  claimDueJobs,
  markJobCompleted,
  markJobFailed,
  pruneOldJobsAndNotifications,
  releaseUnattemptedJobs,
} from '../../dao/jobs.dao'
import { getEffectiveSmtpConfig } from '../../dao/settings.dao'
import { getDb, getDbSchemaSyncAdapter } from '../../db/client'
import { safeFilename } from '../../utils/api'
import { resolveFilesDir, resolveVerifiedExistingFilePath } from '../../utils/file-storage'
import { createSmtpTransport, sanitizeSmtpError } from '../../utils/mailer'

interface EmailJobPayload {
  to: string
  subject: string
  text: string
  html?: string
  attachments?: EmailAttachmentRef[]
}

const LOCK_DURATION_MS = 180_000
const LOCK_SAFETY_BUFFER_MS = 15_000
const BASE_RETRY_MS = 30_000
const PRUNE_INTERVAL_MS = 10 * 60_000

let flushInFlight: Promise<{ result: Record<string, unknown> }> | null = null
let lastPruneAtMs = 0

function resolveSafeAttachmentPath(filesDir: string, storedName: string): string | null {
  try {
    return resolveVerifiedExistingFilePath(filesDir, storedName)?.fullPath ?? null
  } catch {
    return null
  }
}

function isMissingAttachmentError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const code = 'code' in error ? String((error as { code?: unknown }).code ?? '') : ''
  return code === 'ENOENT' || code === 'EACCES'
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

  let remindersEnqueued = 0
  try {
    remindersEnqueued = enqueueDueCourseReminders(nowIso, db).enqueued
  } catch (error) {
    console.error('[jobs:flush] enqueueDueCourseReminders failed:', error)
  }

  let accessRemindersEnqueued = 0
  try {
    accessRemindersEnqueued = enqueueDueAccessReminders(nowIso, db).enqueued
  } catch (error) {
    console.error('[jobs:flush] enqueueDueAccessReminders failed:', error)
  }

  let prunedAuditLogs = 0
  if (nowMs - lastPruneAtMs >= PRUNE_INTERVAL_MS) {
    try {
      pruneOldJobsAndNotifications(db, nowIso)
      prunedAuditLogs = pruneOldAuditLogs(nowIso, 30, db)
      if (typeof purgeStaleResolvedChangeRequests === 'function') {
        purgeStaleResolvedChangeRequests(nowIso, 30, db)
      }
      getDbSchemaSyncAdapter(db)?.optimizeDatabase()
      lastPruneAtMs = nowMs
    } catch (error) {
      console.error('[jobs:flush] pruning phase failed:', error)
    }
  }

  let autoImported = 0
  try {
    autoImported = processAutoImportDirectory(nowIso, 30, db).processed
  } catch (error) {
    console.error('[jobs:flush] processAutoImportDirectory failed:', error)
  }

  const lockExpiryMs = nowMs + LOCK_DURATION_MS
  const lockUntilIso = new Date(lockExpiryMs).toISOString()
  const dueJobs = claimDueJobs(db, { nowIso, lockUntilIso, limit: 25 })
  if (dueJobs.length === 0) {
    return {
      result: {
        remindersEnqueued,
        accessRemindersEnqueued,
        prunedAuditLogs,
        autoImported,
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
    for (let i = 0; i < dueJobs.length; i += 1) {
      const job = dueJobs[i]!
      if (Date.now() >= lockExpiryMs - LOCK_SAFETY_BUFFER_MS) {
        const remainingIds = dueJobs.slice(i).map((j) => j.id)
        releaseUnattemptedJobs(db, remainingIds, new Date().toISOString())
        break
      }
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
            try {
              await mailer.transport.sendMail({
                from: mailer.from,
                to: payload.to,
                subject: payload.subject,
                text: payload.text,
                html: payload.html,
                ...(attachments.length > 0 ? { attachments } : {}),
              })
            } catch (sendError) {
              if (attachments.length > 0 && isMissingAttachmentError(sendError)) {
                console.warn(
                  `[jobs:flush] Retrying job ${job.id} without missing attachment(s):`,
                  sanitizeSmtpError(sendError, smtpConfig ?? undefined),
                )
                await mailer.transport.sendMail({
                  from: mailer.from,
                  to: payload.to,
                  subject: payload.subject,
                  text: payload.text,
                  html: payload.html,
                })
              } else {
                throw sendError
              }
            }
          }
        } else {
          throw new Error(`Unsupported job type: ${job.type}`)
        }
        markJobCompleted(db, job.id, new Date().toISOString())
        completed += 1
      } catch (error) {
        const message = sanitizeSmtpError(error, smtpConfig ?? undefined)
        const backoffMs = BASE_RETRY_MS * Math.pow(2, Math.max(0, job.attempts - 1))
        markJobFailed(
          db,
          job.id,
          message,
          new Date(Date.now() + backoffMs).toISOString(),
          new Date().toISOString(),
        )
        failed += 1
      }
    }
  } finally {
    mailer?.transport.close()
  }

  return {
    result: {
      remindersEnqueued,
      accessRemindersEnqueued,
      prunedAuditLogs,
      autoImported,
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
