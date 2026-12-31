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
    id: 'wiki-getting-started-roles',
    slug: 'getting-started-roles',
    category: 'workflow' as const,
    tone: 'blue' as const,
    titleDe: 'Erste Schritte & die 4 Rollen (inkl. Dual-Role Admin/Dozent)',
    titleEn: 'Getting Started & the 4 Roles (incl. Dual-Role Admin/Lecturer)',
    summaryDe:
      'Überblick über Admin, Management, Unternehmen und Dozenten sowie kombinierte Admin-/Dozenten-Konten mit 0 € / 100 % Eigenanteil.',
    summaryEn:
      'Overview of Admin, Management, Company, and Lecturer roles plus dual-role Admin/Lecturer accounts with €0 / 100% platform share.',
    bodyDe:
      '## Die 4 Portal-Rollen\n\n1. **Admin (`admin`):** Vollzugriff auf System-Einstellungen, SMTP, Daten-Reset (`RESET LUMINOVIA`), Rollenverwaltung und Löschvorgänge.\n2. **Management (`manager`):** Operativer Betrieb — verwaltet Kurse, Unternehmen, Sperren, Dozenten, Rechnungen, Support-Tickets und Audit-Logs. Darf keine Admin-Konten ändern, keine Einstellungen bearbeiten und keine Benutzer/Unternehmen endgültig löschen.\n3. **Unternehmen (`company`):** Eigene Kurse, Vorlagen, Labels, Materialien, Bewertungen und Dozenten-Sperren. Sieht ausschließlich den eigenen Unternehmenspreis.\n4. **Dozent (`lecturer`):** Persönlicher Kalender, eigene Dokumente (CV, Qualifikationen, Rechnungen), Honorare und — nach Freischaltung — die Stellenbörse.\n\n## Dual-Role: Admin/Management als Dozent\n\nAdmin- und Management-Konten können zusätzlich mit `isLecturer = true` als Lehrende geführt werden. Dabei gilt standardmäßig das Vergütungsmodell **Festpreis 0 €** (bzw. **100 % Luminovia-Eigenanteil**), sodass Eigenkurse korrekt ohne externe Honorarkosten in der Marge erscheinen.\n\n## Datenschutz\n\nAlle sensiblen Felder werden strikt serverseitig in den DAOs gefiltert — niemals erst im Browser.',
    bodyEn:
      '## The 4 Portal Roles\n\n1. **Admin (`admin`):** Full control over system settings, SMTP, dataset reset (`RESET LUMINOVIA`), role assignment, and cascading deletions.\n2. **Management (`manager`):** Day-to-day operations — manages courses, companies, blocks, lecturers, invoices, support tickets, and audit logs. Cannot modify admin accounts, edit system settings, or permanently delete users/companies.\n3. **Company (`company`):** Owns its courses, templates, labels, materials, ratings, and lecturer blocks. Sees only its own company price.\n4. **Lecturer (`lecturer`):** Personal calendar, documents (CV, qualifications, invoices), payouts, and — once unlocked — the job board.\n\n## Dual-Role: Admin/Management as Lecturer\n\nAdmin and Management accounts can also be flagged with `isLecturer = true`. By default they receive a **€0 fixed payout** (**100% Luminovia share**), ensuring internal deliveries show full margin without external payout costs.\n\n## Server-Side Privacy\n\nSensitive fields are strictly stripped inside server DAOs — never only hidden in the browser.',
    sortOrder: 1,
  },
  {
    id: 'wiki-lecturer-onboarding-booking',
    slug: 'lecturer-onboarding-booking',
    category: 'lecturers' as const,
    tone: 'mint' as const,
    titleDe: 'Dozenten-Onboarding, Freischaltung & Kursbuchung',
    titleEn: 'Lecturer Onboarding, Approval & Course Booking',
    summaryDe:
      'Wie neue Dozenten ihr Profil und ihren Lebenslauf pflegen, für die Stellenbörse freigeschaltet werden (`canBookCourses`) und Buchungs-E-Mails inkl. CV versendet werden.',
    summaryEn:
      'How new lecturers complete their profile and CV, get unlocked for the job board (`canBookCourses`), and how booking emails attach the CV.',
    bodyDe:
      '## Schritt-für-Schritt-Onboarding\n\n1. Konto über den **Einladungslink** (72 Stunden gültig) aktivieren und eigenes Passwort vergeben.\n2. Im Profil **Headline, Kurzbiografie, Skills, Kontaktdaten** und **Lebenslauf (CV)** sowie optionale Qualifikationsnachweise hochladen.\n3. Das Management prüft die Unterlagen und schaltet die Kursbuchung über **`canBookCourses`** frei.\n\n## Stellenbörse & Buchungs-E-Mail\n\n- Solange `canBookCourses = false` ist, können Dozenten ihr Profil vervollständigen, aber noch keine Kurse selbstständig übernehmen.\n- Sobald ein freigeschalteter Dozent einen offenen Kurs bestätigt, prüft der Server atomar auf **Terminüberschneidungen** und **Firmensperren**.\n- Die automatische Bestätigungs-E-Mail an Unternehmen und Management enthält auf Wunsch den aktuellen **CV als PDF-Anhang**.',
    bodyEn:
      '## Step-by-Step Onboarding\n\n1. Activate your account via the **invitation link** (valid for 72 hours) and set a personal password.\n2. Complete your **headline, bio, skills, contact details** and upload your **CV** plus optional qualification certificates.\n3. Management reviews the documents and enables **`canBookCourses`**.\n\n## Job Board & Booking Email\n\n- While `canBookCourses = false`, lecturers can maintain their profile but cannot self-claim open courses yet.\n- When an approved lecturer claims a course, the server atomically checks for **session overlaps** and **company blocks**.\n- The automated booking notification email to the company and management attaches the lecturer **CV file** directly via the outbox worker.',
    sortOrder: 2,
  },
  {
    id: 'wiki-courses-templates-labels',
    slug: 'courses-templates-labels',
    category: 'workflow' as const,
    tone: 'sky' as const,
    titleDe: 'Kurse, Vorlagen, Klassennamen & Themen-Labels',
    titleEn: 'Courses, Templates, Class Names & Topic Labels',
    summaryDe:
      'Strukturierte Kurspflege mit Vorlagen, Klassennamen, farbigen Themen-Labels und klaren Zugangsdaten-Regeln.',
    summaryEn:
      'Structured course management with templates, class names, color-coded topic labels, and access credential rules.',
    bodyDe:
      '## Kursvorlagen & Klassennamen\n\n- Wiederkehrende Schulungen lassen sich als **Vorlage** speichern und mit neuen Terminen sofort wiederveröffentlichen.\n- Der optionale **Klassenname** (z. B. `FIAE-2027-A`) erleichtert die Zuordnung für Berufsschul- und Firmenkohorten.\n\n## Themen & Labels\n\n- Kurse und Vorlagen unterstützen mehrere **Labels** (z. B. `Cloud`, `TypeScript`, `DevOps`).\n- Labels sind farblich codiert; Unternehmen verwalten eigene Firmen-Labels, das Management zusätzlich globale Labels.\n- Beim JSON-/ZIP-Import werden fehlende Labels automatisch mit konsistenten Pastellfarben angelegt.\n\n## Zugangstyp\n\n- **Firmen-Zugangsdaten (`company_credentials`):** Unternehmen stellt VPN/Lernplattform-Logins bereit.\n- **Meeting-Link (`meeting_link`):** Direkter Video-Konferenz-Link (z. B. Teams/Zoom/Meet).',
    bodyEn:
      '## Templates & Class Names\n\n- Recurring trainings can be saved as **templates** and republished quickly with new session dates.\n- The optional **class name** (e.g. `FIAE-2027-A`) helps distinguish school cohorts and enterprise batches.\n\n## Topics & Labels\n\n- Courses and templates support multiple **labels** (e.g. `Cloud`, `TypeScript`, `DevOps`).\n- Labels are color-coded; companies manage their own labels while management manages global labels.\n- Missing labels encountered during JSON/ZIP import are auto-created with deterministic pastel tones.\n\n## Access Mode\n\n- **Company credentials (`company_credentials`):** Company supplies VPN or LMS credentials.\n- **Meeting link (`meeting_link`):** Direct video call URL.',
    sortOrder: 3,
  },
  {
    id: 'wiki-deadlines-blocks-privacy',
    slug: 'deadlines-blocks-privacy',
    category: 'companies' as const,
    tone: 'yellow' as const,
    titleDe: 'Fristen, Firmensperren & Datenschutzmatrix',
    titleEn: 'Deadlines, Company Blocks & Privacy Matrix',
    summaryDe:
      '14-Tage-Stornofrist, 7-Tage-Löschfrist, automatische Erinnerungen sowie Sperr- und Sichtbarkeitsregeln.',
    summaryEn:
      '14-day cancellation deadline, 7-day deletion window, automated reminders, and blocking/privacy rules.',
    bodyDe:
      '## Verbindliche Fristen (`Europe/Berlin`)\n\n- **14 Tage vor Start:** Dozenten dürfen zugewiesene Kurse nur bis mindestens 14 Tage vor dem ersten Kurstag zurückgeben.\n- **7 Tage vor Start:** Unternehmen dürfen veröffentlichte/zugewiesene Kurse nur bis mindestens 7 Tage vor Beginn löschen.\n- **7 Tage vor Start:** Automatische Erinnerungs-E-Mail ausschließlich an den zugewiesenen Dozenten.\n\n## Firmensperren\n\nUnternehmen und Management können einzelne Dozenten für ein Unternehmen sperren. Gesperrte Dozenten sehen keine offenen Ausschreibungen dieses Unternehmens mehr; das Management erhält automatisch eine Benachrichtigung.\n\n## Rollen-Datenschutzmatrix\n\n| Feld | Admin / Management | Unternehmen | Dozent |\n| :--- | :---: | :---: | :---: |\n| Unternehmenspreis | Ja | Ja | Nein |\n| Dozentenhonorar | Ja | Nein | Ja |\n| Marge / Eigenanteil | Ja | Nein | Nein |\n| Interne Notizen | Ja | Nein | Nein |\n| Rechnungs-PDFs | Ja | Nein | Eigene |',
    bodyEn:
      '## Binding Deadlines (`Europe/Berlin`)\n\n- **14 days prior:** Lecturers may withdraw from assigned courses only at least 14 days before the first session.\n- **7 days prior:** Companies may delete non-draft courses only at least 7 days prior to start.\n- **7 days prior:** Automated reminder email sent strictly to the assigned lecturer.\n\n## Company Blocks\n\nCompanies and management can block specific lecturers from a company. Blocked lecturers no longer see that company’s open tenders, and management receives an automatic alert.\n\n## Role Privacy Matrix\n\n| Field | Admin / Management | Company | Lecturer |\n| :--- | :---: | :---: | :---: |\n| Company price | Yes | Yes | No |\n| Lecturer fee | Yes | No | Yes |\n| Margin / share | Yes | No | No |\n| Internal notes | Yes | No | No |\n| Invoice PDFs | Yes | No | Own |',
    sortOrder: 4,
  },
  {
    id: 'wiki-calendar-personal-events',
    slug: 'calendar-personal-events',
    category: 'workflow' as const,
    tone: 'lilac' as const,
    titleDe: 'Kalender, persönliche Termine & ICS-Abo',
    titleEn: 'Calendar, Personal Events & ICS Feed',
    summaryDe:
      'Wechsel zwischen „Meine Termine“ und „Alle Kurse“, eigene Blocker anlegen und den ICS-Feed sicher rotieren.',
    summaryEn:
      'Switch between "My Events" and "All Courses", manage personal calendar blocks, and rotate your ICS subscription feed.',
    bodyDe:
      '## Kalender-Ansichten\n\n- **Meine Termine:** Zeigt persönliche Blocker/Termine sowie eigene zugewiesene Kurse.\n- **Alle Kurse:** Gesamtübersicht aller sichtbaren Kurse (für Unternehmen nur eigene, für Admin/Management alle).\n\n## Persönliche Termine\n\nJede angemeldete Person kann private Termine (z. B. Urlaub, Prüfungsvorbereitung, Beratung) mit Titel, Datum, Uhrzeit und Farbton pflegen. Persönliche Termine sind **ausschließlich für die Besitzerin / den Besitzer sichtbar**.\n\n## ICS-Abonnement\n\nIm Profil steht ein persönlicher ICS-Feed für Outlook, Apple Kalender und Google Calendar bereit. Bei Bedarf lässt sich das Token jederzeit mit einem Klick rotieren — der alte Link wird sofort ungültig.',
    bodyEn:
      '## Calendar Views\n\n- **My Events:** Displays personal blocks/appointments alongside your assigned courses.\n- **All Courses:** Overview of all visible courses (own courses for companies, all courses for admin/management).\n\n## Personal Events\n\nEvery signed-in user can create private entries (e.g. vacation, prep days, calls) with title, date range, time, and tone. Personal events are **strictly scoped to the owner**.\n\n## ICS Subscription\n\nYour profile provides a personal ICS feed URL for Outlook, Apple Calendar, and Google Calendar. Rotate the token anytime with one click to immediately revoke the previous URL.',
    sortOrder: 5,
  },
  {
    id: 'wiki-finance-invoices-due-dates',
    slug: 'finance-invoices-due-dates',
    category: 'billing' as const,
    tone: 'peach' as const,
    titleDe: 'Finanzen, Honorare, 1 Rechnung pro Kurs & Fälligkeiten',
    titleEn: 'Finance, Payouts, 1 Invoice per Course & Due Dates',
    summaryDe:
      'Vergütungsmodelle (%, Festbetrag, Tagessatz), Rechnungsregeln inkl. Fälligkeits-Labels und Standard-Plattformanteil.',
    summaryEn:
      'Compensation modes (%, fixed, daily), invoicing rules including due-date labels, and default platform share.',
    bodyDe:
      '## Exakte Cent-Arithmetik & Vergütungsmodelle\n\nAlle Geldbeträge werden ausschließlich als Ganzzahlen in **Cent** gespeichert (`145000` = 1.450,00 €):\n\n- **Prozentual (`percent`):** Anteil in Basispunkten (z. B. `5000` = 50 %).\n- **Tagessatz (`daily`):** Tagessatz × eindeutige Kurstage.\n- **Festbetrag (`fixed`):** Fixer Gesamtbetrag (bei Dual-Role Admin/Dozent standardmäßig **0 € / 100 % Eigenanteil**).\n\n## Standard-Plattformanteil\n\nIn den Admin-Einstellungen kann ein privater Standard-Plattformanteil (`defaultPlatformShareBps`, Standard `5000` = 50 %) gepflegt werden.\n\n## Rechnungen & Fälligkeitsdatum\n\n- Pro Kurs wird regulär **maximal eine aktive Rechnung** eingereicht.\n- Rechnungen unterstützen ein optionales **Fälligkeitsdatum (`dueDate`)** für übersichtliche Fälligkeits-Labels (`Offen`, `Bald fällig`, `Überfällig`, `Bezahlt`).\n- Rechnungen bleiben privat zwischen Dozent und Admin/Management.',
    bodyEn:
      '## Exact Integer-Cent Arithmetic & Payout Modes\n\nAll monetary amounts are stored as **integer cents** (`145000` = €1,450.00):\n\n- **Percent (`percent`):** Share in basis points (e.g. `5000` = 50%).\n- **Daily (`daily`):** Daily rate × unique course days.\n- **Fixed (`fixed`):** Fixed total fee (dual-role Admin/Lecturer defaults to **€0 / 100% platform share**).\n\n## Default Platform Share\n\nAdmins can configure a private default platform share (`defaultPlatformShareBps`, default `5000` = 50%).\n\n## Invoices & Due Dates\n\n- By policy, each course carries **one active invoice**.\n- Invoices support an optional **due date (`dueDate`)** driving status badges (`Open`, `Due Soon`, `Overdue`, `Paid`).\n- Invoice records remain private between the lecturer and Admin/Management.',
    sortOrder: 6,
  },
  {
    id: 'wiki-import-export-schemas',
    slug: 'import-export-json-zip',
    category: 'import_export' as const,
    tone: 'blue' as const,
    titleDe: 'JSON- & ZIP-Import / Export (`luminovia.v1`)',
    titleEn: 'JSON & ZIP Import / Export (`luminovia.v1`)',
    summaryDe:
      'Geführter Import von `luminovia.v1`-Einzel-JSONs, Multi-JSON-ZIPs und verschachtelten ZIP-Archiven sowie universeller Entitäts-/Bundle-Roundtrip inkl. automatischer Label-Anlage.',
    summaryEn:
      'Guided import of `luminovia.v1` single JSON files, multi-JSON ZIPs, and nested ZIP archives plus universal entity/bundle JSON roundtrip with automatic label creation.',
    bodyDe:
      '## Unterstützte `luminovia.v1`-Formate\n\n1. **`luminovia.v1` Einzel-JSON:** Geführter Kurs- und Vorlagen-Import (`items[]`, `courses[]`, `data.courses[]` oder einzelnes Kurs-Objekt) mit dreistufiger Überschreibungs-Priorität (Eintrag → global → Datei).\n2. **`luminovia.v1` Multi-JSON-ZIP & Nested-ZIP:** Stapel-Import beliebig vieler `.json`-Dateien über Unterordner sowie verschachtelte `.zip`-Archive (bis Tiefe 2 mit kumulativem Zip-Bomb-Schutz); `manifest.json` wird automatisch übersprungen.\n3. **Universeller Entitäts- & Bundle-Roundtrip:** Verlustfreier JSON-Export und -Import für alle Plattform-Entitäten (`courses`, `templates`, `companies`, `lecturers`, `invoices`, `ratings`, `tickets`, `wiki`, `logs`, `bundle`).\n\n## Automatische Label- & Klassen-Anlage\n\nBeim Import enthaltene Themen/Labels (`labels`), die noch nicht in `course_labels` existieren, werden automatisch (case-insensitiv dedupliziert) mit konsistenten Pastell-Farbtönen angelegt; Klassennamen (`className`) werden direkt übernommen.\n\n## Rollensicherheit beim Export\n\nAlle JSON- und ZIP-Exporte durchlaufen exakt dieselbe serverseitige Rollenfilterung wie die REST-API.',
    bodyEn:
      '## Supported `luminovia.v1` Formats\n\n1. **`luminovia.v1` Single JSON:** Guided course and template import (`items[]`, `courses[]`, `data.courses[]`, or a single course object) with three-tier override precedence (item → global → file).\n2. **`luminovia.v1` Multi-JSON ZIP & Nested ZIP:** Batch archives containing multiple `.json` files across folders as well as nested `.zip` archives (up to depth 2 with cumulative zip-bomb protection); `manifest.json` metadata is skipped automatically.\n3. **Universal Entity & Bundle Roundtrip:** Lossless JSON export and import across all platform entities (`courses`, `templates`, `companies`, `lecturers`, `invoices`, `ratings`, `tickets`, `wiki`, `logs`, `bundle`).\n\n## Automatic Label & Class Creation\n\nTopics/labels (`labels`) referenced during import that do not yet exist in `course_labels` are automatically created (deduplicated case-insensitively) with deterministic pastel tones, and cohort classes (`className`) are preserved.\n\n## Role-Safe Exports\n\nAll JSON and ZIP exports enforce the exact same server-side privacy matrix as the REST API.',
    sortOrder: 7,
  },
  {
    id: 'wiki-support-notifications-settings',
    slug: 'support-notifications-settings',
    category: 'companies' as const,
    tone: 'pink' as const,
    titleDe: 'Support-Tickets, Benachrichtigungen, SMTP & Reset',
    titleEn: 'Support Tickets, Notifications, SMTP & Reset',
    summaryDe:
      'Ticket-Zuweisung im Team, In-App-Benachrichtigungsglocke, SMTP-Relay-Test und kontrollierter Daten-Reset.',
    summaryEn:
      'Team ticket assignment, in-app notification bell, SMTP relay testing, and controlled dataset reset.',
    bodyDe:
      '## Support-Tickets & Zuweisung\n\nTickets können direkt einem **Admin oder Management-Mitglied (`assignedToUserId`)** zugewiesen werden. Antworten aktualisieren den Status (`open` → `in_progress` → `resolved` → `closed`) und lösen asynchrone E-Mails sowie In-App-Hinweise aus.\n\n## Benachrichtigungsglocke\n\nRelevante Outbox-E-Mails werden automatisch in die persönliche Benachrichtigungsglocke gespiegelt (mit direktem Deep-Link und Gelesen-Status).\n\n## SMTP-Relay & Daten-Reset (nur Admin)\n\n- Konfigurieren Sie SMTP-Host, Port, TLS und Absenderadresse und prüfen Sie die Zustellung per **SMTP-Testmail**.\n- Der Plattform-Reset erfordert die exakte Bestätigung **`RESET LUMINOVIA`** und erhält auf Wunsch Wiki und Einstellungen sowie das aktive Admin-Konto.',
    bodyEn:
      '## Support Tickets & Assignment\n\nTickets can be assigned to an **Admin or Management team member (`assignedToUserId`)**. Replies advance statuses (`open` → `in_progress` → `resolved` → `closed`) and trigger outbox emails plus in-app notifications.\n\n## Notification Bell\n\nRelevant outbox emails are mirrored automatically into the user’s notification bell with deep links and read tracking.\n\n## SMTP Relay & Dataset Reset (Admin Only)\n\n- Configure SMTP host, port, TLS, and sender address and verify delivery with the **SMTP test email** button.\n- Dataset reset requires the exact confirmation string **`RESET LUMINOVIA`** and optionally preserves Wiki articles, settings, and the active admin account.',
    sortOrder: 8,
  },
  {
    id: 'wiki-security-audit-compliance',
    slug: 'security-audit-compliance',
    category: 'workflow' as const,
    tone: 'slate' as const,
    titleDe: 'Sicherheit, Audit-Logs & KVM-2-Betrieb',
    titleEn: 'Security, Audit Logs & KVM-2 Operations',
    summaryDe:
      'Argon2id-Passwörter, flüchtige Einladungslinks, Session-Versionierung, Audit-Trail und non-root-Produktivbetrieb.',
    summaryEn:
      'Argon2id passwords, stateless invite links, session versioning, audit trails, and non-root production operation.',
    bodyDe:
      '## Authentifizierung & Session-Schutz\n\n- **Argon2id** (`Bun.password`) für alle Passwörter — niemals Klartext oder schwache Hashes.\n- **Einladungslinks** sind kryptografisch signiert und werden nicht im Klartext in der Datenbank gespeichert.\n- **`sessionVersion`:** Bei Passwortwechsel, Rollenänderung, Sperrung oder Änderung von `canBookCourses` werden bestehende Sessions serverseitig sofort ungültig.\n\n## Audit-Trail\n\nKritische Aktionen (Benutzer, Kurse, Sperren, Rechnungen, Labels, Support, Einstellungen, Reset) werden transaktional in **`audit_logs`** protokolliert und sind für Admin und Management einsehbar.\n\n## Produktivbetrieb\n\n- SQLite im **WAL-Modus** mit `PRAGMA foreign_keys = ON` und synchronen `IMMEDIATE`-Transaktionen.\n- Non-root-Betrieb auf Hostinger KVM 2; Backups erfolgen über die Hostinger-VM-Snapshots.',
    bodyEn:
      '## Authentication & Session Security\n\n- **Argon2id** (`Bun.password`) for all passwords — never plaintext or weak hashes.\n- **Invitation links** are cryptographically signed and never stored as plaintext secrets in SQLite.\n- **`sessionVersion`:** Changing passwords, roles, active status, or `canBookCourses` immediately invalidates existing server sessions.\n\n## Audit Trail\n\nCritical actions (users, courses, blocks, invoices, labels, support, settings, reset) are logged transactionally in **`audit_logs`** for Admin and Management review.\n\n## Production Operation\n\n- SQLite in **WAL mode** with `PRAGMA foreign_keys = ON` and synchronous `IMMEDIATE` transactions.\n- Non-root runtime on Hostinger KVM 2; backups are handled by Hostinger VM snapshots.',
    sortOrder: 9,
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
