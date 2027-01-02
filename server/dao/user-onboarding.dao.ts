import { eq } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { users } from '../db/schema'
import type { UserRole } from '../../shared/schemas/common'
import { nowUtcIso } from '../../shared/utils/dates'
import {
  DaoError,
  enqueueEmailInTx,
  escapeHtml,
  generateIcsToken,
  insertAuditLogInTx,
  requireManagement,
} from './audit.dao'
import type { SessionActor } from './audit.dao'
import { isCompanyActive, isUserAndCompanyActive, mapSessionUser } from './users.dao'
import type { VerifiedSessionUser } from './users.dao'
import { issueInviteToken, revokeInviteTokensForUsers } from '../utils/invite-tokens'

export function issueAndEnqueueUserInvite(
  actor: SessionActor,
  target: { id: string; email: string; name: string },
  baseUrl: string,
  hasDefaultPassword: boolean,
  db: AppDatabase = getDb().db,
): { inviteUrl: string; expiresAt: string } {
  const entry = issueInviteToken(target.id, target.email, target.name)
  const inviteUrl = `${baseUrl}/activate?token=${entry.token}`
  const expiresAt = new Date(entry.expiresAt).toISOString()
  try {
    enqueueInviteEmail(actor, target.id, inviteUrl, hasDefaultPassword, db)
  } catch (err) {
    revokeInviteTokensForUsers([target.id])
    throw err
  }
  return { inviteUrl, expiresAt }
}

export function getInviteTargetUser(
  actor: SessionActor,
  userId: string,
  db: AppDatabase = getDb().db,
): { id: string; email: string; name: string; role: UserRole; isActive: boolean } {
  requireManagement(actor)
  const row = db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      companyId: users.companyId,
      isActive: users.isActive,
    })
    .from(users)
    .where(eq(users.id, userId))
    .get()
  if (!row) throw new DaoError(404, 'USER_NOT_FOUND', 'Benutzer wurde nicht gefunden.')
  if (actor.role !== 'admin' && (row.role === 'admin' || row.role === 'manager'))
    throw new DaoError(403, 'FORBIDDEN', 'Only admins can invite admin or manager accounts')
  if (!row.isActive) throw new DaoError(409, 'USER_INACTIVE', 'Benutzerkonto ist deaktiviert.')
  if (!isUserAndCompanyActive(db, row))
    throw new DaoError(409, 'COMPANY_INACTIVE', 'Zugehöriges Unternehmen ist deaktiviert.')
  return { id: row.id, email: row.email, name: row.name, role: row.role, isActive: row.isActive }
}

export function enqueueInviteEmail(
  actor: SessionActor,
  userId: string,
  inviteUrl: string,
  hasDefaultPassword: boolean,
  db: AppDatabase = getDb().db,
): void {
  requireManagement(actor)
  db.transaction(
    (tx) => {
      const target = tx
        .select({
          id: users.id,
          email: users.email,
          name: users.name,
          role: users.role,
          companyId: users.companyId,
          isActive: users.isActive,
        })
        .from(users)
        .where(eq(users.id, userId))
        .get()
      if (!target) throw new DaoError(404, 'USER_NOT_FOUND', 'Benutzer wurde nicht gefunden.')
      if (actor.role !== 'admin' && (target.role === 'admin' || target.role === 'manager'))
        throw new DaoError(403, 'FORBIDDEN', 'Only admins can invite admin or manager accounts')
      if (!target.isActive)
        throw new DaoError(409, 'USER_INACTIVE', 'Benutzerkonto ist deaktiviert.')
      if (!isUserAndCompanyActive(tx, target))
        throw new DaoError(409, 'COMPANY_INACTIVE', 'Zugehöriges Unternehmen ist deaktiviert.')
      const nowIso = nowUtcIso()
      const note = hasDefaultPassword
        ? 'Hinweis: Alternativ wurde ein vorläufiges Startpasswort eingerichtet. Sie können Ihr Passwort jederzeit über den Link unten selbst festlegen.'
        : 'Bitte legen Sie über den folgenden Link Ihr persönliches Passwort fest, um Ihren Zugang zu aktivieren.'
      const text = `Hallo ${target.name},\n\nwillkommen im Luminovia CMS! Ihr Konto wurde für Sie angelegt.\n${note}\n\nAktivierungslink (72 Stunden gültig): ${inviteUrl}\n\nViele Grüße\nIhr Luminovia Team`
      const safeUrl = escapeHtml(inviteUrl)
      const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#18181b;line-height:1.5;max-width:560px;"><h2 style="margin:0 0 12px;color:#0758ff;">Willkommen im Luminovia CMS</h2><p>Hallo ${escapeHtml(target.name)},</p><p>Ihr Konto (${escapeHtml(target.email)}) wurde erfolgreich angelegt. ${note}</p><p style="margin:20px 0;"><a href="${safeUrl}" style="background:#0758ff;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;display:inline-block;">Konto aktivieren &amp; Passwort festlegen</a></p><p style="font-size:13px;color:#71717a;">Dieser Link ist 72 Stunden gültig. URL:<br>${safeUrl}</p></div>`
      enqueueEmailInTx(tx, {
        to: target.email,
        subject: 'Willkommen im Luminovia CMS – Konto aktivieren',
        text,
        html,
        nowIso,
        skipInApp: true,
      })
      insertAuditLogInTx(tx, {
        actor,
        action: 'user.invite_sent',
        entityType: 'user',
        entityId: target.id,
        summary: `Einladungs-E-Mail an ${target.email} eingereiht`,
        details: { role: target.role, hasDefaultPassword },
        nowIso,
      })
    },
    { behavior: 'immediate' },
  )
}

export function getPublicInviteUser(
  userId: string,
  db: AppDatabase = getDb().db,
  options?: { expectedEmail?: string; isRevoked?: () => boolean },
): { id: string; email: string; name: string; role: UserRole } | null {
  if (options?.isRevoked?.()) return null
  const row = db.select().from(users).where(eq(users.id, userId)).get()
  if (!row || !isUserAndCompanyActive(db, row)) return null
  if (
    options?.expectedEmail &&
    row.email.trim().toLowerCase() !== options.expectedEmail.trim().toLowerCase()
  ) {
    return null
  }
  return { id: row.id, email: row.email, name: row.name, role: row.role }
}

export function activateUserWithPassword(
  userId: string,
  passwordHash: string,
  name?: string,
  db: AppDatabase = getDb().db,
  options?: { expectedEmail?: string; isRevoked?: () => boolean },
): VerifiedSessionUser {
  const verified = db.transaction(
    (tx) => {
      if (options?.isRevoked?.()) {
        throw new DaoError(410, 'INVITE_EXPIRED', 'Einladungslink ist abgelaufen oder ungültig.')
      }
      const existing = tx.select().from(users).where(eq(users.id, userId)).get()
      if (!existing || !existing.isActive) {
        throw new DaoError(404, 'INVITE_USER_INVALID', 'Benutzerkonto ist nicht aktiv.')
      }
      if (
        options?.expectedEmail &&
        existing.email.trim().toLowerCase() !== options.expectedEmail.trim().toLowerCase()
      ) {
        throw new DaoError(410, 'INVITE_EXPIRED', 'Einladungslink ist abgelaufen oder ungültig.')
      }
      if (
        (existing.role === 'company' && !existing.companyId) ||
        !isCompanyActive(tx, existing.companyId)
      ) {
        throw new DaoError(403, 'COMPANY_INACTIVE', 'Zugehöriges Unternehmen ist deaktiviert.')
      }
      const nowIso = nowUtcIso()
      const nextName = name && name.trim().length >= 2 ? name.trim() : existing.name
      const nextVersion = existing.sessionVersion + 1
      const nextIcsToken = generateIcsToken()
      const updated = tx
        .update(users)
        .set({
          passwordHash,
          name: nextName,
          sessionVersion: nextVersion,
          icsToken: nextIcsToken,
          updatedAt: nowIso,
        })
        .where(eq(users.id, userId))
        .returning()
        .get()
      if (!updated)
        throw new DaoError(500, 'USER_UPDATE_FAILED', 'Kontoaktivierung fehlgeschlagen.')
      insertAuditLogInTx(tx, {
        actor: { id: updated.id, email: updated.email, role: updated.role },
        action: 'user.activated_invite',
        entityType: 'user',
        entityId: updated.id,
        summary: `Konto ${updated.email} per Einladungslink aktiviert`,
        details: { sessionVersion: nextVersion, icsTokenRotated: true },
        nowIso,
      })
      return mapSessionUser(updated)
    },
    { behavior: 'immediate' },
  )
  revokeInviteTokensForUsers([userId])
  return verified
}

export function changeOwnPassword(
  actor: SessionActor,
  newPasswordHash: string,
  db: AppDatabase = getDb().db,
): { sessionVersion: number } {
  const result = db.transaction(
    (tx) => {
      const existing = tx.select().from(users).where(eq(users.id, actor.id)).get()
      if (!existing || !existing.isActive)
        throw new DaoError(403, 'ACCOUNT_LOCKED', 'Benutzerkonto ist nicht aktiv.')
      if (
        (existing.role === 'company' && !existing.companyId) ||
        !isCompanyActive(tx, existing.companyId)
      )
        throw new DaoError(403, 'COMPANY_INACTIVE', 'Zugehöriges Unternehmen ist deaktiviert.')
      const nowIso = nowUtcIso()
      const nextVersion = existing.sessionVersion + 1
      const nextIcsToken = generateIcsToken()
      tx.update(users)
        .set({
          passwordHash: newPasswordHash,
          sessionVersion: nextVersion,
          icsToken: nextIcsToken,
          updatedAt: nowIso,
        })
        .where(eq(users.id, actor.id))
        .run()
      insertAuditLogInTx(tx, {
        actor,
        action: 'user.password_changed',
        entityType: 'user',
        entityId: actor.id,
        summary: `Passwort für ${existing.email} geändert`,
        details: { sessionVersion: nextVersion, icsTokenRotated: true },
        nowIso,
      })
      return { sessionVersion: nextVersion }
    },
    { behavior: 'immediate' },
  )
  revokeInviteTokensForUsers([actor.id])
  return result
}
