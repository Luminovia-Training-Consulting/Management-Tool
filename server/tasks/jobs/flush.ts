import nodemailer from 'nodemailer'
import { enqueueDueCourseReminders } from '../../dao/courses.dao'
import { claimDueJobs, markJobCompleted, markJobFailed } from '../../dao/jobs.dao'
import { getDb } from '../../db/client'

interface EmailJobPayload {
  to: string
  subject: string
  text: string
  html?: string
}

const LOCK_DURATION_MS = 60_000
const BASE_RETRY_MS = 30_000

function createMailer() {
  const config = useRuntimeConfig()
  if (!config.smtpHost) {
    return null
  }

  return {
    from: config.smtpFrom,
    transport: nodemailer.createTransport({
      host: config.smtpHost,
      port: Number(config.smtpPort),
      secure: Boolean(config.smtpSecure),
      auth: config.smtpUser
        ? {
            user: config.smtpUser,
            pass: config.smtpPass,
          }
        : undefined,
    }),
  }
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

    const mailer = createMailer()
    let completed = 0
    let failed = 0

    for (const job of dueJobs) {
      const doneAtIso = new Date().toISOString()
      try {
        if (job.type === 'email:send') {
          const payload = JSON.parse(job.payloadJson) as EmailJobPayload
          if (!mailer) {
            // Simulate delivery cleanly in dev/test when SMTP_HOST is unset.
            console.info(`[outbox-dev] email:send -> ${payload.to} | ${payload.subject}`)
          } else {
            await mailer.transport.sendMail({
              from: mailer.from,
              to: payload.to,
              subject: payload.subject,
              text: payload.text,
              html: payload.html,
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
