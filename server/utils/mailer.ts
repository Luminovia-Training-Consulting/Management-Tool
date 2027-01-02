import nodemailer from 'nodemailer'
import type { Transporter } from 'nodemailer'
import { DaoError, escapeHtml } from '../dao/audit.dao'

export interface EffectiveSmtpConfig {
  host: string
  port: number
  secure: boolean
  user: string
  pass: string
  from: string
}

export function createSmtpTransport(
  cfg: EffectiveSmtpConfig,
  options?: { pool?: boolean },
): Transporter {
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    ...(options?.pool ? { pool: true, maxConnections: 2, maxMessages: 50 } : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
    auth: cfg.user
      ? {
          user: cfg.user,
          pass: cfg.pass,
        }
      : undefined,
  })
}

export function sanitizeSmtpError(
  error: unknown,
  cfg?: Pick<EffectiveSmtpConfig, 'pass'> & Partial<Pick<EffectiveSmtpConfig, 'user'>>,
): string {
  let msg = error instanceof Error ? error.message : String(error)
  if (cfg?.pass) {
    const secrets = new Set<string>([
      cfg.pass,
      encodeURIComponent(cfg.pass),
      Buffer.from(cfg.pass, 'utf8').toString('base64'),
    ])
    if (cfg.user) {
      secrets.add(Buffer.from(`\0${cfg.user}\0${cfg.pass}`, 'utf8').toString('base64'))
      secrets.add(Buffer.from(`${cfg.user}\0${cfg.user}\0${cfg.pass}`, 'utf8').toString('base64'))
    }
    for (const secret of secrets) {
      if (secret) msg = msg.replaceAll(secret, '***')
    }
  }
  return msg.slice(0, 300)
}

function diagnoseSmtpError(error: unknown, cfg: EffectiveSmtpConfig): string {
  const rawMessage = error instanceof Error ? error.message : String(error)
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : ''
  const responseCode =
    error && typeof error === 'object' && 'responseCode' in error
      ? Number((error as { responseCode?: unknown }).responseCode ?? 0)
      : 0

  const sanitizedReason = sanitizeSmtpError(error, cfg)
  const lower = rawMessage.toLowerCase()

  if (
    code === 'EAUTH' ||
    responseCode === 535 ||
    responseCode === 534 ||
    lower.includes('invalid login') ||
    lower.includes('authentication failed')
  ) {
    return `SMTP-Authentifizierung fehlgeschlagen (Benutzername oder Passwort prüfen): ${sanitizedReason}`
  }

  if (
    lower.includes('wrong version number') ||
    lower.includes('ssl') ||
    lower.includes('tls') ||
    lower.includes('certificate') ||
    lower.includes('handshake') ||
    lower.includes('greeting never received') ||
    lower.includes('socket close')
  ) {
    return `TLS/Port-Konflikt (${cfg.port} mit secure=${String(cfg.secure)} — Port 465 erfordert SSL/TLS aktiv, Port 587 erfordert STARTTLS mit secure=false): ${sanitizedReason}`
  }

  if (
    code === 'ECONNREFUSED' ||
    code === 'ENOTFOUND' ||
    code === 'EHOSTUNREACH' ||
    code === 'ETIMEDOUT' ||
    code === 'ESOCKET' ||
    lower.includes('connection refused') ||
    lower.includes('timed out')
  ) {
    return `Verbindung zum SMTP-Server ${cfg.host}:${cfg.port} verweigert oder fehlgeschlagen (Host, Port und Firewall prüfen): ${sanitizedReason}`
  }

  if (lower.includes('auth')) {
    return `SMTP-Authentifizierung fehlgeschlagen (Benutzername oder Passwort prüfen): ${sanitizedReason}`
  }

  return `SMTP-Versand fehlgeschlagen: ${sanitizedReason}`
}

export async function verifyAndSendTestEmail(
  cfg: EffectiveSmtpConfig,
  toEmail: string,
): Promise<{ messageId?: string }> {
  let transport: Transporter | null = null
  try {
    transport = createSmtpTransport(cfg)
    await transport.verify()
    const sentAt = new Date().toISOString()
    const info = await transport.sendMail({
      from: cfg.from,
      to: toEmail,
      subject: 'Luminovia CMS – SMTP-Testnachricht / SMTP Test Message',
      text: [
        'Hallo,',
        '',
        'dies ist eine Test-E-Mail aus dem Luminovia CMS.',
        'Ihre SMTP-Konfiguration funktioniert einwandfrei.',
        '',
        `Server: ${cfg.host}:${cfg.port} (SSL/TLS: ${cfg.secure ? 'aktiv' : 'STARTTLS/aus'})`,
        `Zeitstempel (UTC): ${sentAt}`,
        '',
        '---',
        'Hello,',
        'this is a test email from Luminovia CMS. Your SMTP configuration is working properly.',
      ].join('\n'),
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #18181b; line-height: 1.5; max-width: 560px;">
          <h2 style="margin: 0 0 12px; color: #0758ff;">Luminovia CMS – SMTP-Test erfolgreich</h2>
          <p>Diese Testnachricht bestätigt, dass Ihre SMTP-Einstellungen korrekt konfiguriert sind.</p>
          <p style="font-size: 13px; color: #52525b;">
            <strong>Server:</strong> ${escapeHtml(cfg.host)}:${cfg.port}<br>
            <strong>SSL/TLS:</strong> ${cfg.secure ? 'aktiv (465)' : 'STARTTLS / inaktiv (587)'}<br>
            <strong>Zeitstempel (UTC):</strong> ${escapeHtml(sentAt)}
          </p>
          <hr style="border: none; border-top: 1px solid #e4e4e7; margin: 16px 0;">
          <p style="font-size: 13px; color: #71717a;">
            <em>English:</em> This test message confirms that your SMTP configuration in Luminovia CMS is working properly.
          </p>
        </div>
      `,
    })
    return { messageId: info.messageId }
  } catch (error) {
    throw new DaoError(502, 'SMTP_SEND_FAILED', diagnoseSmtpError(error, cfg))
  } finally {
    transport?.close()
  }
}
