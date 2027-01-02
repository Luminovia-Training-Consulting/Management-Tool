import { and, eq, ne, or } from 'drizzle-orm'
import { getDb, getDbSchemaSyncAdapter } from '../db/client'
import type { AppDatabase } from '../db/client'
import * as s from '../db/schema'
import type { ResetDatasetInput, UpdateSystemSettingsInput } from '../../shared/schemas/settings'
import { nowUtcIso } from '../../shared/utils/dates'
import type { EffectiveSmtpConfig } from '../utils/mailer'
import {
  DaoError,
  clearAuditLogsInTx,
  insertAuditLogInTx,
  requireAdmin,
  safeJsonParse,
} from './audit.dao'
import type { SessionActor } from './audit.dao'
import { ensureDefaultWikiArticlesInTx } from './schema-sync.dao'
import { clearAccessRemindersStore, clearChangeRequestsStore } from '../utils/audit-file'
import { clearAllInviteTokens } from '../utils/invite-tokens'

const SETTINGS_KEY = 'platform'
const DEFAULT_FROM = 'noreply@luminovia.org'

interface StoredPlatformSettings {
  smtpHost: string
  smtpPort: number
  smtpSecure: boolean
  smtpUser: string
  smtpPass: string
  smtpFrom: string
  defaultLocale: 'de' | 'en'
  defaultColorMode: 'light' | 'dark' | 'system'
  defaultOnboardingPassword: string
  defaultPlatformShareBps: number
}

export interface SystemSettingsDto {
  smtpHost: string
  smtpPort: number
  smtpSecure: boolean
  smtpUser: string
  smtpPassSet: boolean
  smtpFrom: string
  smtpConfigured: boolean
  defaultLocale: 'de' | 'en'
  defaultColorMode: 'light' | 'dark' | 'system'
  defaultOnboardingPassword: string
  defaultPlatformShareBps: number
  updatedAt: string | null
}

export interface PublicPlatformDefaultsDto {
  defaultLocale: 'de' | 'en'
  defaultColorMode: 'light' | 'dark' | 'system'
}

const DEFAULTS: StoredPlatformSettings = {
  smtpHost: '',
  smtpPort: 587,
  smtpSecure: false,
  smtpUser: '',
  smtpPass: '',
  smtpFrom: DEFAULT_FROM,
  defaultLocale: 'de',
  defaultColorMode: 'system',
  defaultOnboardingPassword: '',
  defaultPlatformShareBps: 5000,
}

function normalize(raw: Partial<StoredPlatformSettings>): StoredPlatformSettings {
  const port = Number(raw.smtpPort)
  const shareBps = Number(raw.defaultPlatformShareBps)
  return {
    smtpHost: typeof raw.smtpHost === 'string' ? raw.smtpHost.trim() : '',
    smtpPort: Number.isInteger(port) && port >= 1 && port <= 65535 ? port : 587,
    smtpSecure: Boolean(raw.smtpSecure),
    smtpUser: typeof raw.smtpUser === 'string' ? raw.smtpUser.trim() : '',
    smtpPass: typeof raw.smtpPass === 'string' ? raw.smtpPass : '',
    smtpFrom:
      typeof raw.smtpFrom === 'string' && raw.smtpFrom.trim() ? raw.smtpFrom.trim() : DEFAULT_FROM,
    defaultLocale: raw.defaultLocale === 'en' ? 'en' : 'de',
    defaultColorMode:
      raw.defaultColorMode === 'light' || raw.defaultColorMode === 'dark'
        ? raw.defaultColorMode
        : 'system',
    defaultOnboardingPassword:
      typeof raw.defaultOnboardingPassword === 'string' ? raw.defaultOnboardingPassword : '',
    defaultPlatformShareBps:
      Number.isInteger(shareBps) && shareBps >= 0 && shareBps <= 10000 ? shareBps : 5000,
  }
}

const settingsCache = new WeakMap<
  AppDatabase,
  { stored: StoredPlatformSettings; updatedAt: string | null }
>()

function readStored(db: AppDatabase): { stored: StoredPlatformSettings; updatedAt: string | null } {
  const cached = settingsCache.get(db)
  if (cached) return cached
  const row = db.select().from(s.systemSettings).where(eq(s.systemSettings.key, SETTINGS_KEY)).get()
  const entry = !row
    ? { stored: { ...DEFAULTS }, updatedAt: null }
    : {
        stored: normalize(safeJsonParse<Partial<StoredPlatformSettings>>(row.valueJson, {})),
        updatedAt: row.updatedAt,
      }
  settingsCache.set(db, entry)
  return entry
}

function resolveEffectiveSmtp(stored: StoredPlatformSettings): EffectiveSmtpConfig | null {
  const hasStoredHost = Boolean(stored.smtpHost.trim())
  const host = hasStoredHost ? stored.smtpHost.trim() : (process.env.SMTP_HOST || '').trim()
  if (!host) return null
  const envPort = Number(process.env.SMTP_PORT || 587)
  const port = hasStoredHost
    ? stored.smtpPort
    : Number.isInteger(envPort) && envPort >= 1 && envPort <= 65535
      ? envPort
      : 587
  const secure = hasStoredHost ? stored.smtpSecure : process.env.SMTP_SECURE === 'true'
  const user = hasStoredHost ? stored.smtpUser.trim() : (process.env.SMTP_USER || '').trim()
  const pass = hasStoredHost ? stored.smtpPass : process.env.SMTP_PASS || ''
  const from =
    (stored.smtpFrom && stored.smtpFrom !== DEFAULT_FROM
      ? stored.smtpFrom
      : (process.env.SMTP_FROM || '').trim() || stored.smtpFrom) || DEFAULT_FROM
  return { host, port, secure, user, pass, from }
}

function toDto(stored: StoredPlatformSettings, updatedAt: string | null): SystemSettingsDto {
  return {
    smtpHost: stored.smtpHost,
    smtpPort: stored.smtpPort,
    smtpSecure: stored.smtpSecure,
    smtpUser: stored.smtpUser,
    smtpPassSet: Boolean(stored.smtpPass),
    smtpFrom: stored.smtpFrom,
    smtpConfigured: resolveEffectiveSmtp(stored) !== null,
    defaultLocale: stored.defaultLocale,
    defaultColorMode: stored.defaultColorMode,
    defaultOnboardingPassword: stored.defaultOnboardingPassword,
    defaultPlatformShareBps: stored.defaultPlatformShareBps,
    updatedAt,
  }
}

export function getSystemSettings(
  actor: SessionActor,
  db: AppDatabase = getDb().db,
): SystemSettingsDto {
  requireAdmin(actor)
  const { stored, updatedAt } = readStored(db)
  return toDto(stored, updatedAt)
}

export function getPublicPlatformDefaults(db: AppDatabase = getDb().db): PublicPlatformDefaultsDto {
  const { stored } = readStored(db)
  return { defaultLocale: stored.defaultLocale, defaultColorMode: stored.defaultColorMode }
}

export function getEffectiveSmtpConfig(db: AppDatabase = getDb().db): EffectiveSmtpConfig | null {
  return resolveEffectiveSmtp(readStored(db).stored)
}

export function getDefaultOnboardingPassword(db: AppDatabase = getDb().db): string {
  return readStored(db).stored.defaultOnboardingPassword.trim()
}

export function getDefaultPlatformShareBps(db: AppDatabase = getDb().db): number {
  return readStored(db).stored.defaultPlatformShareBps
}

export function updateSystemSettings(
  actor: SessionActor,
  input: UpdateSystemSettingsInput,
  db: AppDatabase = getDb().db,
): SystemSettingsDto {
  requireAdmin(actor)
  const result = db.transaction(
    (tx) => {
      const existingRow = tx
        .select()
        .from(s.systemSettings)
        .where(eq(s.systemSettings.key, SETTINGS_KEY))
        .get()
      const existing = existingRow
        ? normalize(safeJsonParse<Partial<StoredPlatformSettings>>(existingRow.valueJson, {}))
        : { ...DEFAULTS }

      const nextHost = input.smtpHost !== undefined ? input.smtpHost.trim() : existing.smtpHost
      const hostChanged =
        input.smtpHost !== undefined && nextHost.toLowerCase() !== existing.smtpHost.toLowerCase()
      let nextPass = existing.smtpPass
      if (typeof input.smtpPass === 'string' && input.smtpPass.length > 0) nextPass = input.smtpPass
      else if (input.clearSmtpPass || !nextHost || hostChanged) nextPass = ''

      const next = normalize({
        smtpHost: input.smtpHost ?? existing.smtpHost,
        smtpPort: input.smtpPort ?? existing.smtpPort,
        smtpSecure: input.smtpSecure ?? existing.smtpSecure,
        smtpUser: input.smtpUser ?? existing.smtpUser,
        smtpPass: nextPass,
        smtpFrom: input.smtpFrom ?? existing.smtpFrom,
        defaultLocale: input.defaultLocale ?? existing.defaultLocale,
        defaultColorMode: input.defaultColorMode ?? existing.defaultColorMode,
        defaultOnboardingPassword:
          input.defaultOnboardingPassword ?? existing.defaultOnboardingPassword,
        defaultPlatformShareBps: input.defaultPlatformShareBps ?? existing.defaultPlatformShareBps,
      })

      const nowIso = nowUtcIso()
      const valueJson = JSON.stringify(next)
      if (existingRow) {
        tx.update(s.systemSettings)
          .set({ valueJson, updatedAt: nowIso })
          .where(eq(s.systemSettings.key, SETTINGS_KEY))
          .run()
      } else {
        tx.insert(s.systemSettings)
          .values({ key: SETTINGS_KEY, valueJson, updatedAt: nowIso })
          .run()
      }

      insertAuditLogInTx(tx, {
        actor,
        action: 'settings.updated',
        entityType: 'settings',
        entityId: SETTINGS_KEY,
        summary: 'Systemeinstellungen aktualisiert',
        details: {
          smtpHost: next.smtpHost,
          smtpPort: next.smtpPort,
          smtpSecure: next.smtpSecure,
          smtpUser: next.smtpUser,
          smtpPassChanged: Boolean(input.clearSmtpPass || input.smtpPass),
          smtpPassCleared: Boolean(input.clearSmtpPass),
          smtpFrom: next.smtpFrom,
          defaultLocale: next.defaultLocale,
          defaultColorMode: next.defaultColorMode,
          hasDefaultOnboardingPassword: Boolean(next.defaultOnboardingPassword.trim()),
          defaultPlatformShareBps: next.defaultPlatformShareBps,
        },
        nowIso,
      })
      return { stored: next, updatedAt: nowIso }
    },
    { behavior: 'immediate' },
  )
  settingsCache.set(db, result)
  return toDto(result.stored, result.updatedAt)
}

export function recordSmtpTestAudit(
  actor: SessionActor,
  toEmail: string,
  ok: boolean,
  detail: string,
  db: AppDatabase = getDb().db,
): void {
  requireAdmin(actor)
  db.transaction(
    (tx) => {
      insertAuditLogInTx(tx, {
        actor,
        action: 'settings.smtp_test',
        entityType: 'settings',
        entityId: SETTINGS_KEY,
        summary: ok
          ? `SMTP-Testmail erfolgreich an ${toEmail} gesendet`
          : `SMTP-Testmail an ${toEmail} fehlgeschlagen`,
        details: { to: toEmail, ok, detail: detail.slice(0, 500) },
      })
    },
    { behavior: 'immediate' },
  )
}

export function resetPlatformDataset(
  actor: SessionActor,
  input: ResetDatasetInput,
  db: AppDatabase = getDb().db,
): { reset: true; deletedFiles: string[] } {
  requireAdmin(actor)
  if (input.confirmation !== 'RESET LUMINOVIA') {
    throw new DaoError(
      400,
      'CONFIRMATION_MISMATCH',
      'Bitte geben Sie exakt "RESET LUMINOVIA" zur Bestätigung ein.',
    )
  }
  const protectedEmail = (process.env.DEFAULT_ADMIN_EMAIL || 'info@luminovia.org')
    .trim()
    .toLowerCase()

  const result = db.transaction(
    (tx) => {
      const nowIso = nowUtcIso()
      const deletedFiles = tx
        .select({ storedName: s.files.storedName })
        .from(s.files)
        .all()
        .map((r) => r.storedName)

      const clearOrder = [
        s.calendarEvents,
        s.notifications,
        s.supportMessages,
        s.supportTickets,
        s.ratings,
        s.invoices,
        s.files,
        s.courseSessions,
        s.courses,
        s.courseTemplates,
        s.courseLabels,
        s.companyLecturerBlocks,
        s.lecturerProfiles,
        s.companies,
        s.jobs,
      ] as const
      for (const table of clearOrder) tx.delete(table).run()
      clearAuditLogsInTx(tx)
      tx.delete(s.users)
        .where(and(ne(s.users.id, actor.id), ne(s.users.email, protectedEmail)))
        .run()
      tx.update(s.users)
        .set({ companyId: null, avatarFileId: null, updatedAt: nowIso })
        .where(or(eq(s.users.id, actor.id), eq(s.users.email, protectedEmail)))
        .run()
      tx.update(s.users)
        .set({ role: 'admin', isActive: true, updatedAt: nowIso })
        .where(eq(s.users.email, protectedEmail))
        .run()
      const survivingAdmins = tx
        .select({
          id: s.users.id,
          bio: s.users.bio,
          isLecturer: s.users.isLecturer,
        })
        .from(s.users)
        .where(or(eq(s.users.id, actor.id), eq(s.users.email, protectedEmail)))
        .all()
      for (const adminUser of survivingAdmins) {
        if (!adminUser.isLecturer) continue
        tx.insert(s.lecturerProfiles)
          .values({
            userId: adminUser.id,
            headline: '',
            bio: adminUser.bio,
            qualificationsText: '',
            skillsJson: '[]',
            phone: '',
            city: '',
            website: '',
            payoutMode: 'fixed',
            payoutValue: 0,
            createdAt: nowIso,
            updatedAt: nowIso,
          })
          .onConflictDoNothing()
          .run()
      }
      tx.delete(s.wikiArticles).run()
      if (input.keepWiki) ensureDefaultWikiArticlesInTx(tx, nowIso)
      if (!input.keepSettings) tx.delete(s.systemSettings).run()

      insertAuditLogInTx(tx, {
        actor,
        action: 'system.dataset_reset',
        entityType: 'system',
        entityId: SETTINGS_KEY,
        summary: 'Plattform-Datensatz zurückgesetzt',
        details: {
          keepWiki: input.keepWiki,
          keepSettings: input.keepSettings,
          deletedFilesCount: deletedFiles.length,
        },
        nowIso,
      })
      return { reset: true as const, deletedFiles }
    },
    { behavior: 'immediate' },
  )

  clearChangeRequestsStore(db)
  clearAccessRemindersStore(db)
  clearAllInviteTokens()
  if (!input.keepSettings) settingsCache.delete(db)
  getDbSchemaSyncAdapter(db)?.compactDatabase()
  return result
}
