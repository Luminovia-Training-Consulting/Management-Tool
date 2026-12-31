import { eq } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, users } from '../db/schema'
import type { UserRow } from '../db/schema'
import type { UserRole } from '../../shared/schemas/common'
import { nowUtcIso } from '../../shared/utils/dates'
import { DaoError, enqueueEmailInTx, insertAuditLogInTx, requireManagement } from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'
import type { VerifiedSessionUser } from './users.dao'

function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function isCompanyActiveLocal(dbOrTx: DbOrTx, companyId: string | null): boolean {
  if (!companyId) return true
  const company = dbOrTx
    .select({ isActive: companies.isActive })
    .from(companies)
    .where(eq(companies.id, companyId))
    .get()
  return company ? company.isActive : true
}

function mapSessionUserLocal(row: UserRow): VerifiedSessionUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    companyId: row.companyId,
    isLecturer: row.role === 'lecturer' || Boolean(row.isLecturer),
    canBookCourses: Boolean(row.canBookCourses),
    bio: row.bio ?? '',
    avatarFileId: row.avatarFileId ?? null,
    sessionVersion: row.sessionVersion,
  }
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
      isActive: users.isActive,
    })
    .from(users)
    .where(eq(users.id, userId))
    .get()
  if (!row) throw new DaoError(404, 'USER_NOT_FOUND', 'Benutzer wurde nicht gefunden.')
  if (actor.role !== 'admin' && row.role === 'admin')
    throw new DaoError(403, 'FORBIDDEN', 'Only admins can invite admin accounts')
  return row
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
        .select({ id: users.id, email: users.email, name: users.name, role: users.role })
        .from(users)
        .where(eq(users.id, userId))
        .get()
      if (!target) throw new DaoError(404, 'USER_NOT_FOUND', 'Benutzer wurde nicht gefunden.')
      if (actor.role !== 'admin' && target.role === 'admin')
        throw new DaoError(403, 'FORBIDDEN', 'Only admins can invite admin accounts')
      const nowIso = nowUtcIso()
      const note = hasDefaultPassword
        ? 'Hinweis: Alternativ wurde ein vorläufiges Startpasswort eingerichtet. Sie können Ihr Passwort jederzeit über den Link unten selbst festlegen.'
        : 'Bitte legen Sie über den folgenden Link Ihr persönliches Passwort fest, um Ihren Zugang zu aktivieren.'
      const text = `Hallo ${target.name},\n\nwillkommen im Luminovia Portal 2027! Ihr Konto wurde für Sie angelegt.\n${note}\n\nAktivierungslink (72 Stunden gültig): ${inviteUrl}\n\nViele Grüße\nIhr Luminovia Team`
      const safeUrl = escapeHtml(inviteUrl)
      const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#18181b;line-height:1.5;max-width:560px;"><h2 style="margin:0 0 12px;color:#0758ff;">Willkommen im Luminovia Portal 2027</h2><p>Hallo ${escapeHtml(target.name)},</p><p>Ihr Konto (${escapeHtml(target.email)}) wurde erfolgreich angelegt. ${note}</p><p style="margin:20px 0;"><a href="${safeUrl}" style="background:#0758ff;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;display:inline-block;">Konto aktivieren &amp; Passwort festlegen</a></p><p style="font-size:13px;color:#71717a;">Dieser Link ist 72 Stunden gültig. URL:<br>${safeUrl}</p></div>`
      enqueueEmailInTx(tx, {
        to: target.email,
        subject: 'Willkommen im Luminovia Portal – Konto aktivieren',
        text,
        html,
        nowIso,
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
): { id: string; email: string; name: string; role: UserRole } | null {
  const row = db.select().from(users).where(eq(users.id, userId)).get()
  if (!row || !row.isActive || !isCompanyActiveLocal(db, row.companyId)) return null
  return { id: row.id, email: row.email, name: row.name, role: row.role }
}

export function activateUserWithPassword(
  userId: string,
  passwordHash: string,
  name?: string,
  db: AppDatabase = getDb().db,
): VerifiedSessionUser {
  return db.transaction(
    (tx) => {
      const existing = tx.select().from(users).where(eq(users.id, userId)).get()
      if (!existing || !existing.isActive) {
        throw new DaoError(404, 'INVITE_USER_INVALID', 'Benutzerkonto ist nicht aktiv.')
      }
      if (!isCompanyActiveLocal(tx, existing.companyId)) {
        throw new DaoError(403, 'COMPANY_INACTIVE', 'Zugehöriges Unternehmen ist deaktiviert.')
      }
      const nowIso = nowUtcIso()
      const nextName = name && name.trim().length >= 2 ? name.trim() : existing.name
      const nextVersion = existing.sessionVersion + 1
      const updated = tx
        .update(users)
        .set({ passwordHash, name: nextName, sessionVersion: nextVersion, updatedAt: nowIso })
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
        details: { sessionVersion: nextVersion },
        nowIso,
      })
      return mapSessionUserLocal(updated)
    },
    { behavior: 'immediate' },
  )
}

export function changeOwnPassword(
  actor: SessionActor,
  newPasswordHash: string,
  db: AppDatabase = getDb().db,
): { sessionVersion: number } {
  return db.transaction(
    (tx) => {
      const existing = tx.select().from(users).where(eq(users.id, actor.id)).get()
      if (!existing) throw new DaoError(404, 'USER_NOT_FOUND', 'Benutzer wurde nicht gefunden.')
      const nowIso = nowUtcIso()
      const nextVersion = existing.sessionVersion + 1
      tx.update(users)
        .set({ passwordHash: newPasswordHash, sessionVersion: nextVersion, updatedAt: nowIso })
        .where(eq(users.id, actor.id))
        .run()
      insertAuditLogInTx(tx, {
        actor,
        action: 'user.password_changed',
        entityType: 'user',
        entityId: actor.id,
        summary: `Passwort für ${existing.email} geändert`,
        details: { sessionVersion: nextVersion },
        nowIso,
      })
      return { sessionVersion: nextVersion }
    },
    { behavior: 'immediate' },
  )
}
