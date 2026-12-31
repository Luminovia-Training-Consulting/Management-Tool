import { randomUUID } from 'node:crypto'
import { count, eq } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { auditLogs, users, wikiArticles } from '../db/schema'
import { nowUtcIso } from '../../shared/utils/dates'
import type { DbOrTx } from './audit.dao'

export interface EnsureDefaultAdminInput {
  email: string
  name?: string
  passwordHash: string
  updateExistingPassword?: boolean
}

export function isDatabaseEmpty(db: AppDatabase = getDb().db): boolean {
  const row = db.select({ count: count() }).from(users).get()
  return Number(row?.count ?? 0) === 0
}

function makeIcsToken(): string {
  return randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '').slice(0, 8)
}

export const DEFAULT_WIKI_ARTICLES = [
  {
    id: 'wiki-workflow',
    slug: 'course-workflow-lifecycle',
    category: 'workflow' as const,
    tone: 'blue' as const,
    titleDe: 'Kurs-Lebenszyklus & Übernahmeregeln',
    titleEn: 'Course Lifecycle & Claiming Rules',
    summaryDe:
      'Überblick von Entwurf über Job Board, Zuweisung und Erinnerungen bis zur Abschlussbewertung.',
    summaryEn:
      'Overview from draft through job board, assignment, reminders, and completion reviews.',
    bodyDe:
      '## Status-Ablauf\n\n1. **Entwurf (draft):** Nur für Unternehmen und Management sichtbar.\n2. **Veröffentlicht (published):** Im Job Board für nicht gesperrte Dozenten buchbar.\n3. **Zugewiesen (assigned):** Dozent hat Bedingungen bestätigt; Kalender-Überschneidungen sind serverseitig blockiert.\n4. **Abgeschlossen (completed):** Grundlage für Abrechnung und Bewertungen.\n\n## Fristen\n\n- Dozenten-Absage: mindestens **14 Tage** vor Kursbeginn.\n- Löschen durch Unternehmen (nicht-Entwurf): mindestens **7 Tage** vor Kursbeginn.\n- Automatische Erinnerung: **7 Tage** vor Start ausschließlich an die zugewiesene Dozentin / den Dozenten.',
    bodyEn:
      '## Status Lifecycle\n\n1. **Draft:** Visible only to the owning company and Management.\n2. **Published:** Open on the Job Board for non-blocked lecturers.\n3. **Assigned:** Lecturer confirmed course terms; overlapping sessions are strictly blocked on the server.\n4. **Completed:** Eligible for payout invoices and ratings.\n\n## Deadlines\n\n- Lecturer cancellation: at least **14 days** prior to start date.\n- Company deletion (non-draft): at least **7 days** prior to start date.\n- Automated reminder: sent **7 days** before start strictly to the assigned lecturer.',
    sortOrder: 1,
  },
  {
    id: 'wiki-lecturers',
    slug: 'lecturer-profile-and-calendar',
    category: 'lecturers' as const,
    tone: 'mint' as const,
    titleDe: 'Dozentenprofil, Dokumente & ICS-Kalender',
    titleEn: 'Lecturer Profile, Documents & ICS Calendar',
    summaryDe:
      'So pflegen Sie Qualifikationen, Lebensläufe und synchronisieren Ihren persönlichen Kalender.',
    summaryEn:
      'How to maintain qualifications, CVs, and sync your personal course calendar via ICS.',
    bodyDe:
      '## Sichtbarkeit von Dokumenten\n\nUnternehmen können ausschließlich **Lebensläufe (cv)** und **Qualifikationsnachweise (qualification)** einsehen. **Rechnungen (invoice)** bleiben streng vertraulich zwischen Ihnen und dem Management.\n\n## ICS-Abo-Feed\n\nIm Profil können Sie einen persönlichen ICS-Feed aktivieren und jederzeit neu rotieren. Änderungen an Ihren Kursen erscheinen automatisch in Outlook, Apple Kalender oder Google Calendar.',
    bodyEn:
      '## Document Privacy\n\nCompanies can only view **CV** and **Qualification** files. **Invoices** remain strictly private between the lecturer and Management.\n\n## ICS Subscription Feed\n\nGenerate and rotate your personal ICS feed link from your profile page to subscribe from Outlook, Apple Calendar, or Google Calendar.',
    sortOrder: 2,
  },
  {
    id: 'wiki-billing',
    slug: 'billing-and-payout-privacy',
    category: 'billing' as const,
    tone: 'lilac' as const,
    titleDe: 'Honorare, Rechnungen & Margenschutz',
    titleEn: 'Compensation, Invoices & Margin Privacy',
    summaryDe:
      'Wie prozentuale, feste und tägliche Vergütungen berechnet und Rollen-Daten getrennt werden.',
    summaryEn:
      'How percentage, fixed, and daily payouts are calculated with strict role-level isolation.',
    bodyDe:
      '## Vergütungsmodelle\n\nAlle Beträge werden exakt in **Cent-Ganzzahlen** gespeichert:\n\n- **Prozentual (percent):** Basispunkte (z. B. 5000 = 50 %) vom Unternehmenspreis.\n- **Tagessatz (daily):** Tagessatz × eindeutige Kurstage.\n- **Festpreis (fixed):** Fester Gesamtbetrag.\n\n## Rollen-Datenschutz\n\nUnternehmen sehen niemals Dozentenhonorare oder interne Margen. Dozenten sehen niemals den Unternehmenspreis oder interne Management-Notizen.',
    bodyEn:
      '## Payout Models\n\nAll currency values are stored as exact **integer cents**:\n\n- **Percent:** Basis points (e.g. 5000 = 50%) of the company price.\n- **Daily:** Daily rate multiplied by unique course days.\n- **Fixed:** Fixed total fee.\n\n## Role-Based Privacy\n\nCompanies never see lecturer fees or profit margins. Lecturers never see company prices or internal management notes.',
    sortOrder: 3,
  },
  {
    id: 'wiki-import-export',
    slug: 'import-export-json-zip',
    category: 'import_export' as const,
    tone: 'peach' as const,
    titleDe: 'JSON- & ZIP-Import / Export (luminovia.v1)',
    titleEn: 'JSON & ZIP Import / Export (luminovia.v1)',
    summaryDe:
      'Anleitung zum Massenimport von Kursen, Vorlagen und rollenbasierten Sicherungsexporten.',
    summaryEn: 'Guide for bulk-importing courses and templates and exporting role-scoped backups.',
    bodyDe:
      '## Import-Format\n\nDas Portal unterstützt einzelne JSON-Dateien sowie ZIP-Archive mit mehreren `.json`-Dateien im Schema `luminovia.v1`. Beim Import gilt folgende Priorität:\n\n1. Überschreibung pro Eintrag\n2. Globale Import-Vorgabe\n3. Ursprungswert aus der Datei\n\n## Export\n\nAlle Exporte (JSON oder Kurs-ZIP) durchlaufen die identische Rollenfilterung wie die API.',
    bodyEn:
      '## Import Format\n\nUpload single JSON envelopes or ZIP archives containing multiple `.json` files in `luminovia.v1` format. Field resolution order:\n\n1. Per-item override\n2. Global import setting\n3. Original value from the file\n\n## Export\n\nAll exports (JSON or course ZIP) run through the exact same role-scoped privacy filters as the API.',
    sortOrder: 4,
  },
] as const

export function ensureDefaultWikiArticlesInTx(tx: DbOrTx, nowIso = nowUtcIso()): number {
  let inserted = 0
  for (const article of DEFAULT_WIKI_ARTICLES) {
    const existing = tx
      .select({ id: wikiArticles.id })
      .from(wikiArticles)
      .where(eq(wikiArticles.slug, article.slug))
      .get()
    if (!existing) {
      const idTaken = tx
        .select({ id: wikiArticles.id })
        .from(wikiArticles)
        .where(eq(wikiArticles.id, article.id))
        .get()
      tx.insert(wikiArticles)
        .values({
          ...article,
          id: idTaken ? randomUUID() : article.id,
          updatedAt: nowIso,
        })
        .run()
      inserted += 1
    }
  }
  return inserted
}

export function ensureDefaultWikiArticles(db: AppDatabase = getDb().db): { inserted: number } {
  return db.transaction((tx) => ({ inserted: ensureDefaultWikiArticlesInTx(tx) }), {
    behavior: 'immediate',
  })
}

export function ensureDefaultAdminUser(
  input: EnsureDefaultAdminInput,
  db: AppDatabase = getDb().db,
): { created: boolean; updated: boolean; userId: string } {
  const email = input.email.trim().toLowerCase()
  const name = (input.name ?? 'Luminovia Administration').trim() || 'Luminovia Administration'

  return db.transaction(
    (tx) => {
      const nowIso = nowUtcIso()
      const existing = tx.query.users.findFirst({ where: eq(users.email, email) }).sync()

      if (!existing) {
        const preferredIdTaken = tx.query.users
          .findFirst({ where: eq(users.id, 'usr-admin-default'), columns: { id: true } })
          .sync()
        const userId = preferredIdTaken ? randomUUID() : 'usr-admin-default'
        tx.insert(users)
          .values({
            id: userId,
            email,
            name,
            role: 'admin',
            companyId: null,
            passwordHash: input.passwordHash,
            isActive: true,
            sessionVersion: 1,
            icsToken: makeIcsToken(),
            createdAt: nowIso,
            updatedAt: nowIso,
          })
          .run()

        tx.insert(auditLogs)
          .values({
            id: randomUUID(),
            actorUserId: userId,
            actorEmail: email,
            actorRole: 'admin',
            action: 'system.default_admin_created',
            entityType: 'user',
            entityId: userId,
            summary: `Ensured default admin account ${email}`,
            detailsJson: JSON.stringify({ email }),
            createdAt: nowIso,
          })
          .run()

        return { created: true, updated: false, userId }
      }

      const needsUpdate =
        existing.role !== 'admin' || !existing.isActive || Boolean(input.updateExistingPassword)

      if (needsUpdate) {
        const nextPasswordHash = input.updateExistingPassword
          ? input.passwordHash
          : existing.passwordHash
        const nextSessionVersion = input.updateExistingPassword
          ? existing.sessionVersion + 1
          : existing.sessionVersion
        tx.update(users)
          .set({
            role: 'admin',
            isActive: true,
            companyId: null,
            passwordHash: nextPasswordHash,
            sessionVersion: nextSessionVersion,
            updatedAt: nowIso,
          })
          .where(eq(users.id, existing.id))
          .run()
        return { created: false, updated: true, userId: existing.id }
      }

      return { created: false, updated: false, userId: existing.id }
    },
    { behavior: 'immediate' },
  )
}
