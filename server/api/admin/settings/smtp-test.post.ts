import { smtpTestSchema } from '../../../../shared/schemas/settings'
import { DaoError } from '../../../dao/audit.dao'
import { getEffectiveSmtpConfig, recordSmtpTestAudit } from '../../../dao/settings.dao'
import { handleApiError, parseWithSchema, requireAdminActor } from '../../../utils/api'
import { verifyAndSendTestEmail } from '../../../utils/mailer'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireAdminActor(event)
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(smtpTestSchema, rawBody)
    const cfg = getEffectiveSmtpConfig()
    if (!cfg) {
      throw new DaoError(
        400,
        'SMTP_NOT_CONFIGURED',
        'Kein SMTP-Server konfiguriert. Bitte tragen Sie zuerst mindestens einen SMTP-Host ein.',
      )
    }

    try {
      const result = await verifyAndSendTestEmail(cfg, input.to)
      recordSmtpTestAudit(
        actor,
        input.to,
        true,
        result.messageId ? `messageId=${result.messageId}` : 'sent',
      )
      return {
        ok: true,
        to: input.to,
        message: `Test-E-Mail erfolgreich an ${input.to} gesendet.`,
      }
    } catch (smtpError) {
      const detail = smtpError instanceof Error ? smtpError.message : String(smtpError)
      try {
        recordSmtpTestAudit(actor, input.to, false, detail)
      } catch {
        // Do not mask the primary SMTP error if audit logging fails.
      }
      throw smtpError
    }
  } catch (error) {
    handleApiError(error)
  }
})
