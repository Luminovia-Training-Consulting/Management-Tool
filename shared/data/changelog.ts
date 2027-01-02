export type ChangelogCategory = 'feature' | 'ui' | 'bugfix' | 'security'

export interface ChangelogItem {
  category: ChangelogCategory
  de: string
  en: string
}

export interface ChangelogRelease {
  version: string
  date: string
  titleDe: string
  titleEn: string
  summaryDe: string
  summaryEn: string
  highlights: ChangelogItem[]
}

export const LATEST_CHANGELOG_VERSION = 'v2027.9.0'

export const CHANGELOG_RELEASES: readonly ChangelogRelease[] = [
  {
    version: 'v2027.9.0',
    date: '2027-01-02',
    titleDe: 'Wave-J Tiefenaudit v2027.9.0: RBAC-, Import-, Kaskaden-, Kurs- & Datei-Parität',
    titleEn: 'Wave-J Deep Audit v2027.9.0: RBAC, Import, Cascade, Course & File Parity',
    summaryDe:
      'Abschließendes Härtungs-Release des 8,5-Stunden-System-Audits (6 weitere Audit-Subagenten): lückenloser Selbständerungs-Schutz für Dual-Role-Manager bei Rechnungen, exakte 0-€-Abweichungserkennung bei Vollvertretung, atomare Profil-/Einladungs-Validierung, verlustfreie Rollen-/Honorar-Imports, sichere Archiv-Imports, gemeinsame Kaskaden-Bereinigung bei Löschung/Entzug, Mandanten-Redaktion für fremde Dateien sowie konsistente 5-Rollen-UI-Guards.',
    summaryEn:
      'Final hardening release of the 8.5-hour system audit (6 additional auditors): airtight dual-role manager self-invoice lock, exact 0-EUR mismatch detection on 100%-substituted courses, atomic profile/invite validation, lossless role/payout imports, archived course imports, shared revocation/delete cleanup, cross-tenant file redaction, and consistent 5-role UI guards.',
    highlights: [
      {
        category: 'security',
        de: 'Auth, Einladungen & Finanzen: Dual-Role-Manager können eigene Rechnungen nicht mehr wiedereröffnen, zurücksetzen oder editieren (`403 SELF_EDIT_FORBIDDEN`); Einladungs-Tokens verfolgen Widerrufs-Zeitstempel und E-Mail-Gleichheit gegen asynchrone Argon2-Rennen; `PUT /api/profile` validiert Nutzerfelder atomar vor Firmen-Updates; `resolveExpectedAmount` liefert bei 0-€-Anteil/Vollvertretung `0` statt `null` für zuverlässige Abweichungswarnungen; Firmen-`completedSpendCents` enthält abrechenbare Stornos.',
        en: 'Auth, invites & finance: dual-role managers can no longer reopen, reset, or edit their own invoices (`403 SELF_EDIT_FORBIDDEN`); invite tokens track revocation timestamps and email matching across async Argon2 hashing; `PUT /api/profile` validates user fields atomically before company updates; `resolveExpectedAmount` returns `0` instead of `null` for 0-EUR/100%-substituted shares; company `completedSpendCents` includes billable cancellations.',
      },
      {
        category: 'bugfix',
        de: 'ZIP-/JSON-Import & Round-Trip: Archivierte `assigned`-Kurse lassen sich trotz Kalenderüberschneidung ohne Live-Mails importieren; `completed`/`invoiced`/`paid`-Zeitstempel werden initialisiert; Dozenten-Imports ohne `role`/`payoutMode` erhalten Dual-Role-`0 €`, `senior_lecturer`-`62,5 %` und individuelle Honorarprofile; Manager-Self-Rating über `authorUserId` blockiert; Vorschau & Ausführung sind beim E-Mail-/Homonym-Matching angeglichen.',
        en: 'ZIP/JSON import & round-trip: archived `assigned` courses import without overlap crashes or live emails; `completed`/`invoiced`/`paid` timestamps initialize properly; lecturer imports omitting `role`/`payoutMode` preserve dual-role `0 €`, `senior_lecturer` `62.5%`, and custom payouts; manager self-rating via `authorUserId` is blocked; preview and execution share identical email/homonym matching.',
      },
      {
        category: 'bugfix',
        de: 'Kaskaden, Sperren & Change-Requests: Gemeinsames `cleanupLecturerCoursesOnRevokeOrDeleteInTx` für User-Löschung und Dozenten-Entzug (benachrichtigt aktive Vertretungen, setzt Abrechnungsstatus/Bewerber/Draft-Sessions zurück); Firmen-Sperren bereinigen vorzugewiesene Entwürfe; Firmenlöschungen befördern geteilte Labels auf global; `block_lecturer`-Anträge überleben Kurs-Abschluss/-Storno, und Firmen-CRs bleiben beim Löschen einzelner Mitarbeiter erhalten.',
        en: 'Cascades, blocks & change requests: shared `cleanupLecturerCoursesOnRevokeOrDeleteInTx` for user deletion and lecturer revocation (notifies active substitutes, resets billing/applicants/draft sessions); company blocks clean pre-assigned drafts; company deletes promote shared labels to global; `block_lecturer` requests survive course completion/cancellation, and company CRs persist when deleting an individual employee.',
      },
      {
        category: 'bugfix',
        de: 'Kurs-Engine & Dateien: Auto-Promotion `published → assigned` auch ohne explizites `status`-Feld; historische `completed`-Kurse ohne Dozent behalten Status/Honorar; Vertretungs-Validierung auch bei `draft`/`completed`; Wiedereröffnung leert `applicantsJson` (bei Ablehnung in derselben Runde bleibt Re-Apply gesperrt); keine falschen Storno-Mails bei bereits stornierten Kursen; mandantenbezogene Redaktion/Filter-Sperre für fremde `cv`/`qualification`-Links, Rechnungs-PDF-Upload nach Sperre/Split, Vor-Festplatten-RBAC in `resolveUploadStorageTarget` und RFC-9110-`Range: bytes=-` (`416`).',
        en: 'Course engine & files: auto-promote `published → assigned` even without explicit `status`; historical `completed` courses with `lecturerId=null` keep status/fee; substitute validation on `draft`/`completed`; reopening clears `applicantsJson` (same-round re-apply stays blocked); no false cancellation emails on already-cancelled courses; cross-tenant redaction/filter gating on foreign `cv`/`qualification` links, invoice PDF upload after block/split, pre-disk RBAC in `resolveUploadStorageTarget`, and RFC 9110 `Range: bytes=-` (`416`).',
      },
      {
        category: 'ui',
        de: '5-Rollen-UI & Mobile: `FinanceInvoiceUploadModal` filtert Management-Dozenten für Manager, vermeidet 0-€-Vollvertretungs-Vorbelegung und behebt das `?invoiceCourseId=`-Timing; Stornierungs-Button berücksichtigt individuelle `freeCancellationUntil`-Fristen; Archiv-Kurse blenden Aktionsbuttons sauber aus; leere E-Mail-Zeile im `LecturerDirectorySlideover` ausgeblendet; kein Tab-Flash auf `/import-export`; `.ics`-Popover auf schmalen Mobilgeräten geklemmt.',
        en: '5-role UI & mobile: `FinanceInvoiceUploadModal` filters management lecturers for managers, avoids 0-EUR fully-substituted prefills, and fixes `?invoiceCourseId=` timing; cancel button honors custom `freeCancellationUntil` deadlines; archived courses hide mutation controls; blank email row hidden in `LecturerDirectorySlideover`; no tab flash on `/import-export`; `.ics` popover clamped on narrow mobile screens.',
      },
    ],
  },
  {
    version: 'v2027.8.0',
    date: '2027-01-02',
    titleDe:
      'Wave-I Tiefenaudit v2027.8.0: RBAC-, Kaskaden-, Import- & Mehrtages-Sperrzeit-Härtung',
    titleEn: 'Wave-I Deep Audit v2027.8.0: RBAC, Cascade, Import & Multi-Day Blackout Hardening',
    summaryDe:
      'Sicherheits- und Präzisions-Release aus der Wave-I-Prüfung (7 Audit-Subagenten): Fail-Closed-Dateirechte, transaktionssichere Datei-Relokation, präzise Änderungsantrag-Bereinigung bei Sperren/Löschungen, durchgehende Mehrtages-Blackouts, Manager-Rechnungsgrenzen, Import-Session-Revocation sowie korrigierte Split-Honorar-UX.',
    summaryEn:
      'Security and precision release from Wave-I audit (7 auditors): fail-closed file access, full rollback on file relocation failures, precision change-request purges on blocks/deletes, continuous multi-day blackouts, manager invoice boundaries, import session revocation, and accurate split-fee UX.',
    highlights: [
      {
        category: 'security',
        de: 'Dateien & RBAC gehärtet: Fail-Closed-Prüfung für verwaiste Unternehmenskonten bei Lebensläufen/Qualifikationen, Dozenten-Materialupload nur auf zugewiesenen/abgeschlossenen Kursen, Manager-Sperre für Admin-/Peer-Manager-Rechnungen sowie vollständiges 6-Spalten-Rollback ohne Geister-Mails/Audits bei fehlgeschlagener Datei-Verschiebung.',
        en: 'Files & RBAC hardened: fail-closed CV/qualification reads for unlinked company accounts, lecturer material uploads restricted to assigned/completed courses, manager lock on admin/peer-manager invoices, and full 6-column rollback with zero ghost emails/audits on failed file relocation.',
      },
      {
        category: 'bugfix',
        de: 'Kaskaden & Change-Requests präzisiert: Löschen eines Dozenten setzt auch archivierte/vergangene zugewiesene Kurse sauber zurück (ohne archivierte Markierung zu verlieren), ohne offene Firmen-Storno-/Änderungsanträge mitzulöschen; Sperren bereinigen Change-Requests exakt pro Dozent und Unternehmen.',
        en: 'Cascades & change requests refined: deleting a lecturer cleanly resets archived/past assigned courses (preserving archivedAt) without deleting unrelated company cancel/update requests; blocks purge change requests precisely per lecturer and company.',
      },
      {
        category: 'bugfix',
        de: 'Kurs-Engine & Import: Mehrtages-Abwesenheiten blockieren nun durchgehend (auch Nachmittagstermine), Vertretungs-Rücksetzung validiert den Hauptdozenten, Label-Suche prüft geparste Labels, Deaktivierung im Firmen-Import erhöht sessionVersion/rotiert icsToken/widerruft Invite-Tokens, und Dual-Role-Admins behalten ihre fixed/0-€-Standardregel.',
        en: 'Course engine & import: multi-day blackouts now block continuously (including afternoon sessions), clearing substitutes validates the primary lecturer, label search parses JSON labels, company deactivation import bumps sessionVersion/rotates icsToken/revokes invite tokens, and dual-role admins keep fixed/0 EUR defaults.',
      },
      {
        category: 'ui',
        de: '5-Rollen-UI & Vorschau: Inline-Vorschau für .md/.csv als text/plain (Chromium-Iframe-kompatibel), gemeinsamer Split-/Vertretungs-Honorar-Resolver (keine falschen „Rechnung erstellen“-Buttons bei 0 €/Vollvertretung), Notizen-Sichtbarkeit für Dual-Role-Manager sowie Cache-/Listener-Refresh nach Kurs-Klonen.',
        en: '5-role UI & preview: inline .md/.csv served as text/plain (Chromium iframe compatible), shared split/substitution fee resolver (no bogus Create Invoice CTAs for 0 EUR/fully substituted courses), invoice notes visibility for dual-role managers, and clone search-cache/list refresh.',
      },
    ],
  },
  {
    version: 'v2027.7.0',
    date: '2027-01-02',
    titleDe:
      'Code-Slim & DRY-Konsolidierung v2027.7.0: Zero-Dep-Datum, N+1-Eliminierung & 5-Rollen-Fixes',
    titleEn:
      'Code Slim & DRY Consolidation v2027.7.0: Native Dates, N+1 Elimination & 5-Role Fixes',
    summaryDe:
      'Schlankheits- und Qualitätsrunde ohne Feature-Verlust: date-fns/@date-fns/tz durch natives Intl.DateTimeFormat ersetzt, @nuxt/fonts-Warnungen und manuelles Icon-Array eliminiert, DAO-N+1-Abfragen gebündelt sowie 14 konkrete Backend-/Frontend-Edge-Cases behoben.',
    summaryEn:
      'Lean quality release with zero feature loss: replaced date-fns/@date-fns/tz with native Intl.DateTimeFormat, eliminated @nuxt/fonts warnings and the manual icon list, batched DAO N+1 queries, and fixed 14 backend/frontend edge cases.',
    highlights: [
      {
        category: 'feature',
        de: 'Abhängigkeiten & Build verschlankt: date-fns und @date-fns/tz entfernt, native Europe/Berlin-Datumslogik via Intl.DateTimeFormat, ui.fonts=false (0 Build-Warnungen) sowie automatischer @nuxt/icon-Scan (165 Icons).',
        en: 'Slimmer dependencies & build: removed date-fns and @date-fns/tz in favor of native Intl.DateTimeFormat (Europe/Berlin), disabled missing local font warnings (ui.fonts=false), and switched to automatic @nuxt/icon scanning (165 icons).',
      },
      {
        category: 'bugfix',
        de: 'Backend-Präzision: Doppelte Ausschreibungs-Mail bei Ablehnung mit Sperre behoben, Erinnerungen/Change-Requests bereinigt, Vertretungs-Splits & Cancel-Workflows korrigiert, Short-Session-TTL bewahrt und Rechnungs-Import auf gültige Kursstatus/Zuweisungen geprüft.',
        en: 'Backend precision: fixed duplicate tender email on reject-and-block, purged reminders/change requests, fixed substitute splits & cancel resets, preserved short-session TTL, and enforced course status/assignment checks on invoice imports.',
      },
      {
        category: 'bugfix',
        de: 'Performance & DRY: Zirkelimport zwischen course-rules und cascade-cleanup gelöst, doppelte Fee-/Helper-Logik zentralisiert und N+1-Queries in Import, Bulk-Aktionen, Ratings, Finance-Analytics und Cascade-Cleanup gebündelt.',
        en: 'Performance & DRY: broke circular import between course-rules and cascade-cleanup, centralized shared fee/status/escape helpers, and batched N+1 queries in imports, bulk actions, ratings, finance analytics, and cascade cleanup.',
      },
      {
        category: 'ui',
        de: 'Frontend-Edge-Cases & CSS: Dual-Role-Scope-Guard im Kalender, währungskorrekte Abweichungsanzeige & canMutateInvoice-Guards in Rechnungen, rollenbasierte Standardvergütung, globale Suche nach isLecturer getrennt, Wiki-h2-Größe und reduzierte CSS-Motion-Regeln.',
        en: 'Frontend edge cases & CSS: dual-role scope guard in calendar, cross-currency mismatch display & canMutateInvoice guards on invoices, role-based payout defaults, isLecturer-aware global search cache, Wiki h2 sizing, and reduced-motion polish.',
      },
    ],
  },
  {
    version: 'v2027.6.0',
    date: '2027-01-02',
    titleDe:
      'Tiefenaudit v2027.6.0: Sicherheits-Härtung, Modul-Splits, Multilayer-UX & ≥ 90 % Coverage',
    titleEn:
      'Deep Audit v2027.6.0: Security Hardening, Modular Splits, Multilayer UX & ≥ 90% Coverage',
    summaryDe:
      'Vollständige Härtungs- und Modularisierungsrunde: CSRF-/Rate-Limit-/22-MB-Body-Schutz, kaskadierendes Cleanup für Vertretungen, nicht-abrechenbare AR-Billing-Sperre, schlanke DAO- & Vue-Module, mehrstufige Hilfeleisten auf /calendar und /materials sowie ≥ 90 % Testabdeckung.',
    summaryEn:
      'Comprehensive hardening and modularization release: CSRF/rate-limit/22 MB bounded body guards, substitute cascade cleanup, non-billable AR billing lock, lean DAO & Vue modules, multilayer info strips on /calendar and /materials, and ≥ 90% test coverage.',
    highlights: [
      {
        category: 'security',
        de: 'Begrenzter JSON-Request-Parser (413 PAYLOAD_TOO_LARGE), CSRF-Origin-Prüfung (CSRF_REJECTED), sicheres ZIP-Bomb-Abort-Handling (65.535-Einträge-Limit) und bereinigte E-Mail-/ICS-Links via sanitizeHttpUrl.',
        en: 'Bounded JSON request body reader (413 PAYLOAD_TOO_LARGE), CSRF origin enforcement (CSRF_REJECTED), safe ZIP-bomb abort handling (65,535-entry guard), and sanitized email/ICS links via sanitizeHttpUrl.',
      },
      {
        category: 'bugfix',
        de: 'Strikte Rechnungs- und Ledger-Integrität: unbedingte Duplikatprüfung pro Dozent (409 DUPLICATE_INVOICE_NUMBER), AR-Sperre für nicht abrechenbare Kurse (409 NON_BILLABLE_COURSE), FX-normalisierte Abweichungsprüfung und saubere Storno-/Abwesenheits-Logik.',
        en: 'Strict invoice and ledger integrity: unconditional per-lecturer duplicate checks (409 DUPLICATE_INVOICE_NUMBER), AR lock for non-billable courses (409 NON_BILLABLE_COURSE), FX-normalized mismatch checks, and clean cancellation/unassignment rules.',
      },
      {
        category: 'bugfix',
        de: 'Import-/Export-Präzision: Duplikatschutz vor Auto-Unternehmensanlage, kein automatisches Dozenten-Provisioning im Modus „Veröffentlicht“, Manager-RBAC für Bundle-Imports sowie Drag-and-Drop-Dateiauswahl.',
        en: 'Import/export precision: skipDuplicates before auto-company creation, no auto-lecturer provisioning in published mode, manager RBAC for bundle imports, and drag-and-drop file upload.',
      },
      {
        category: 'ui',
        de: 'Multilayer-UX & Barrierefreiheit: InfoDisclosureStrip auf /calendar und /materials, Inline-PDF-Vorschau für Rechnungen, Passwort-Einblendung in den SMTP-/Onboarding-Einstellungen, ARIA-Combobox-Suche, lesbare ≥ 12 px Chart-Achsen und ruhige neutrale Karten.',
        en: 'Multilayer UX & accessibility: InfoDisclosureStrip on /calendar and /materials, inline PDF invoice preview, password reveal toggles in SMTP/onboarding settings, ARIA combobox search, readable ≥ 12px chart axes, and calm neutral cards.',
      },
      {
        category: 'feature',
        de: 'DRY-Modularisierung großer Backend- & Frontend-Dateien (course-queries.dao.ts, universal-import-records.dao.ts, finance-role-summaries.dao.ts sowie 5 extrahierte Vue-Modale/Panels) und OpenAPI-3.1.0-Parität für alle 108 Endpunkte.',
        en: 'DRY modularization of large backend & frontend files (course-queries.dao.ts, universal-import-records.dao.ts, finance-role-summaries.dao.ts, plus 5 extracted Vue modals/panels) and OpenAPI 3.1.0 parity across all 108 endpoints.',
      },
    ],
  },
  {
    version: 'v2027.5.0',
    date: '2027-01-02',
    titleDe: '50-Agenten-Tiefenaudit: CSRF, Multilayer-UX, 2027-Farbkalibrierung & DRY-Bereinigung',
    titleEn: '50-Agent Deep Audit: CSRF, Multilayer UX, 2027 Palette Calibration & DRY Cleanup',
    summaryDe:
      'Umfassende Härtung aus 50 Audit-Subagenten: CSRF-Origin-Schutz, sichere Rate-Limit- & SMTP-Fehlerbereinigung, konsistente EUR-Normalisierung, mehrstufige Info-Ausklappleisten, GFM-Tabellen im Wiki, gehärtete PWA/CLI-Prozesse und dezente 2027-Farbbalance.',
    summaryEn:
      'Comprehensive hardening from 50 audit subagents: CSRF origin guard, hardened rate-limit & SMTP error scrubbing, consistent EUR normalization, progressive-disclosure info strips, safe GFM Wiki tables, hardened PWA/CLI flows, and balanced 2027 colors.',
    highlights: [
      {
        category: 'security',
        de: 'Neues CSRF-Middleware (01.csrf.ts), rechte-zu-linke X-Forwarded-For-Auswertung, URL-encodiertes/Base64-SMTP-Secret-Scrubbing, .example-Schutz beim Import und sicheres Wiki-Markdown mit URL-Prüfung.',
        en: 'New CSRF origin middleware (01.csrf.ts), right-to-left X-Forwarded-For rate-limit IP parsing, URL-encoded/Base64 SMTP secret scrubbing, .example import suppression, and sanitized Wiki Markdown with URL checks.',
      },
      {
        category: 'security',
        de: 'Non-Admin-Import kann keine admin/manager-Konten erzeugen; CLI lehnt lokale RAM-Invite-Links ab und erzwingt --url sowie Origin-Header.',
        en: 'Non-admin imports cannot provision admin/manager accounts; CLI rejects local RAM invite links and requires --url with Origin header.',
      },
      {
        category: 'ui',
        de: 'Abgestimmte 2027-Farbpalette in tokens.css: ruhige neutrale Karten für Tabellen, Formulare, Import, Profil & Protokolle, weicher Schimmer nur auf Hero-Bannern und KPI-Tiles sowie 100 % opake Popovers/Modals.',
        en: 'Balanced 2027 palette in tokens.css: calm neutral cards for tables, forms, imports, profile & logs, soft sheen reserved for hero banners and KPI tiles, and 100% opaque popovers/modals.',
      },
      {
        category: 'ui',
        de: 'Selbsterklärende mehrstufige UX mit InfoDisclosureStrip auf Kernseiten, Passwort-Einblendung auf /activate, GFM-Tabellen im Wiki, Outcome-Filter im Import-Report und temporärem Schließen des PWA-Update-Banners.',
        en: 'Self-explanatory multilayer UX with InfoDisclosureStrip on core pages, password reveal toggles on /activate, GFM tables in Wiki, import report outcome filters, and dismissible PWA update banner.',
      },
      {
        category: 'bugfix',
        de: 'Rechnungsabweichungen über Währungen hinweg (FX-Rates), Schutz vor doppelten Rechnungsnummern beim Wiederöffnen, Sperre für nicht abrechenbare Storno-Kurse, courseCode-Verknüpfung beim Bundle-Import sowie BOM-fester JSON-/Hot-Folder-Import.',
        en: 'Cross-currency invoice mismatch detection (FX rates), case-insensitive duplicate invoice guard on reopen, non-billable cancelled billing lock, courseCode bundle relinking, and BOM-safe JSON/hot-folder imports.',
      },
      {
        category: 'feature',
        de: 'Erweiterte CLI (senior_lecturer, --is-lecturer, --can-book, Boolean-Flags, BOM-safe Import) sowie modulare Auslagerung von Wiki-Renderer und Dozenten-Grid (alle Dateien <= 960 Zeilen).',
        en: 'Enhanced CLI (senior_lecturer, --is-lecturer, --can-book, boolean flags, BOM-safe import) and modular extraction of Wiki renderer and directory lecturer grid (all files <= 960 lines).',
      },
    ],
  },
  {
    version: 'v2027.4.0',
    date: '2027-01-02',
    titleDe: '33-Agenten-Tiefenaudit: Import-Härtung, Multi-Currency, Vertretung & RBAC',
    titleEn: '33-Agent Deep Audit: Import Hardening, Multi-Currency, Substitutes & RBAC',
    summaryDe:
      'Ergebnisse des umfassenden 33-Subagenten-Audits: gehärteter ZIP-/JSON-Import, EUR-Normalisierung in allen Finanzanalysen, lückenlose Vertretungs-/Split-Logik, Datei- & Rechnungsschutz sowie verfeinerte Rollen- & UI-Grenzen.',
    summaryEn:
      'Outcomes of the 33-subagent deep audit: hardened ZIP/JSON import, EUR normalization across finance analytics, robust substitute/split logic, file & invoice link protection, and tightened RBAC & UI boundaries.',
    highlights: [
      {
        category: 'security',
        de: 'ZIP-Parser prüft CRC-32, lehnt verschlüsselte/ZIP64-Einträge ab und begrenzt Dekompression dynamisch; .example-Logins werden beim Import unterdrückt.',
        en: 'ZIP parser verifies CRC-32, rejects encrypted/ZIP64 entries, and caps decompression to remaining budget; .example login provisioning is suppressed.',
      },
      {
        category: 'security',
        de: 'Verschärfte RBAC- & Self-Service-Grenzen: Dual-Role-Manager können eigene Rechnungen/Bewertungen/Buchungsrechte nicht selbst genehmigen; Cross-Tenant-Schutz für Firmen-E-Mails und SMTP-Credentials.',
        en: 'Tightened RBAC & self-service boundaries: dual-role managers cannot self-approve own invoices, ratings, or booking rights; cross-tenant guards on company emails and SMTP credentials.',
      },
      {
        category: 'bugfix',
        de: 'Finanzanalysen normalisieren Fremdwährungen konsistent in EUR (inkl. Jahresübergreifendem Abweichungs-Check); Formatierung von Beträgen in Executive Insights behoben.',
        en: 'Finance analytics normalize foreign currencies consistently to EUR (including cross-year mismatch checks); fixed Executive Insights amount formatting.',
      },
      {
        category: 'bugfix',
        de: '100-%-Vertretungs-Splits, kostenfreie Stornofrist (`freeCancellationUntil`), verschachtelte Savepoint-Rollbacks im Audit-Log sowie Schutz verknüpfter Rechnungs-PDFs vor versehentlichem Löschen.',
        en: '100% substitute payout splits, free cancellation window honoring (`freeCancellationUntil`), nested savepoint rollbacks for audit logs, and protection of invoice-linked PDFs.',
      },
      {
        category: 'ui',
        de: 'Import-Wizard gibt alle Kursfelder weiter (20-MB-Limit, Duplikate für Firmen); Bewerbung zurückziehen, Storno-Bestätigung, Avatar-CSS-Layer-Fix und race-freie Suche/Benachrichtigungen.',
        en: 'Import wizard forwards all course fields (20 MB cap, duplicate toggle for companies); withdraw application, Storno confirm modal, avatar CSS layer fix, and race-free search/notifications.',
      },
    ],
  },
  {
    version: 'v2027.3.1',
    date: '2027-01-02',
    titleDe: '24-Stunden-Audit: Kalender-Tagesaufteilung, Rechnungs-Integrität & Fehlerdiagnostik',
    titleEn: '24-Hour Audit: Daily Calendar Expansion, Invoice Integrity & Error Diagnostics',
    summaryDe:
      'Präzise tageweise Aufteilung von Mehrtagesterminen im iCalendar-Feed (.ics), lückenlose Dozenten-Kurs-Validierung bei Rechnungen, strikte Cache- und Security-Header beim Buchhaltungsexport sowie 17 neue lokalisierte Fehlermeldungen.',
    summaryEn:
      'Accurate daily expansion of multi-day sessions in the iCalendar feed (.ics), strict lecturer-course validation for invoices, private no-store security headers on accounting exports, and 17 newly localized error messages.',
    highlights: [
      {
        category: 'bugfix',
        de: 'Mehrtägige Kurstermine und persönliche Sperrzeiten im .ics-Kalender-Feed werden tageweise mit Tagesindex (z. B. Tag 1/3) aufgeteilt und blockieren keine Nächte oder Wochenenden mehr.',
        en: 'Multi-day course sessions and blackout windows in the .ics feed expand day by day with day indices (e.g. Day 1/3), eliminating multi-day blocking across nights and weekends.',
      },
      {
        category: 'bugfix',
        de: 'Rechnungs-Integrität gehärtet: Dozentenzuweisung bei Neuanlage durch das Management und bei Kursumbuchungen durch den Admin wird strikt gegen Kurs, Sessions und Payout-Splits geprüft.',
        en: 'Hardened invoice data integrity: lecturer assignments during management invoice creation and course reassignment by admins are strictly verified against course sessions and payout splits.',
      },
      {
        category: 'bugfix',
        de: 'Robuste Fallbacks für optionale Textfelder (internalNotes, description, notes) bei direkter DAO-Verarbeitung schützen vor TypeErrors bei internen API- und DAO-Aufrufen.',
        en: 'Robust fallbacks for optional text fields (internalNotes, description, notes) in DAO mutations protect against TypeErrors during programmatic calls.',
      },
      {
        category: 'security',
        de: 'SIGTERM- & SIGINT-Signalhandler für alle Serverumgebungen aktiv, um auch außerhalb expliziter Produktionsumgebungen saubere WAL-Checkpoints und Job-Flushs ohne Datenverlust zu garantieren.',
        en: 'SIGTERM and SIGINT shutdown handlers enabled unconditionally across server environments to guarantee clean SQLite WAL checkpoints and job flushing with zero data loss.',
      },
      {
        category: 'security',
        de: 'Strikte Cache-Control (private, no-store) und X-Content-Type-Options: nosniff Header für den monatlichen Buchhaltungs-Download (/api/export/accounting).',
        en: 'Strict Cache-Control (private, no-store) and X-Content-Type-Options: nosniff headers enforced on the monthly accounting package export (/api/export/accounting).',
      },
      {
        category: 'ui',
        de: '17 neue verständliche deutsche und englische Fehlerübersetzungen für Buchungssperren, Antragsfristen, Unternehmenskürzel und Honorareinstellungen in der Webapp.',
        en: '17 newly localized German and English error messages for booking approvals, deadlines, company codes, and payout rules in the web application.',
      },
    ],
  },
  {
    version: 'v2027.3.0',
    date: '2027-01-01',
    titleDe: 'Soft-Farbverläufe, Luminovia CMS PWA, Update-Log & 16+ System-Härtungen',
    titleEn: 'Soft Gradients, Luminovia CMS PWA, Update Log & 16+ Hardening Fixes',
    summaryDe:
      'Ruhigere neutrale Oberflächen mit feinem Glasschimmer, einheitlicher App-Name „Luminovia CMS“, integriertes Update-Log sowie umfangreiche Backend-, API- und Frontend-Bugfixes ohne Datenverlust.',
    summaryEn:
      'Calmer neutral surfaces with soft glass sheen, unified “Luminovia CMS” PWA naming, built-in update log, and broad backend, API, and frontend bugfixes with zero data loss.',
    highlights: [
      {
        category: 'ui',
        de: 'Ruhige neutrale Grautöne für Unterlagen, System/SMTP, Import-Dropzone und Protokolle kombiniert mit weichem linearem Glasschimmer bei Finanzen, Dozenten & Firmen.',
        en: 'Calm neutral gray surfaces for Materials, System/SMTP, Import dropzones, and Audit logs paired with a subtle linear glass sheen across Finance and Directory cards.',
      },
      {
        category: 'feature',
        de: 'Einheitlicher Webapp- & PWA-Name „Luminovia CMS“ im Manifest, Meta-Tags, Header, Kalender-Abo (.ics) und Installationshinweisen.',
        en: 'Unified “Luminovia CMS” webapp & PWA branding across manifest, meta tags, topbar, .ics calendar feed, and install prompts.',
      },
      {
        category: 'feature',
        de: 'Integriertes Update-Log („Was ist neu“) direkt über den Versions-Badge in der Seitenleiste sowie im Profil-Menü abrufbar — mit Kategorie-Filtern.',
        en: 'Built-in Update Log (“What’s new”) accessible from the sidebar version footer and Profile menu with category filtering.',
      },
      {
        category: 'feature',
        de: 'Automatische PWA-Versionssynchronisation: HTML-Shells & Service-Worker-Navigationen laden stets ohne Cache, SW_ACTIVATED meldet neue Builds live, und im Update-Log lässt sich jederzeit manuell auf Updates prüfen.',
        en: 'Automatic PWA version sync: HTML shells and service worker navigations bypass HTTP cache, SW_ACTIVATED announces new builds live, and the Update Log provides a manual check button.',
      },
      {
        category: 'bugfix',
        de: 'Payout-Splits werden bei Honoraränderungen automatisch neu abgestimmt und in den Admin-Dozentenanalysen split-genau ausgewertet; Rechnungsmodal filtert Kurse nach gewähltem Dozenten.',
        en: 'Payout splits automatically reconcile on fee edits and aggregate accurately in admin analytics; the invoice modal filters courses by selected lecturer.',
      },
      {
        category: 'bugfix',
        de: 'Suche & Popovers race-frei und SSR-sicher (useState + Sequenz-Guard, Cache-Reset bei Änderungen & Nutzerwechsel); getrennte Wiki-/Ticket-Suche und klare Fehlertexte.',
        en: 'Race-free, SSR-safe global search (useState + sequence guard, invalidated on mutations & user switch); split wiki/ticket search and clearer error formatting.',
      },
      {
        category: 'security',
        de: 'Null-Datenverlust beim Update durch automatischen VACUUM-INTO-Snapshot vor Schema-Sync, sauberen WAL-Checkpoint bei SIGTERM/SIGINT, Rate-Limits und RFC-5987-Downloads.',
        en: 'Zero-data-loss upgrades via automatic VACUUM INTO pre-sync snapshot, graceful WAL checkpoint on SIGTERM/SIGINT, rate limiting, and RFC 5987 downloads.',
      },
      {
        category: 'feature',
        de: 'Automatischer 24-Stunden-Wartungs-, Audit- & Bugfix-Job (03:00 Uhr Europe/Berlin) für kontinuierliche Qualitätsprüfungen und dokumentierte Releases.',
        en: 'Automated 24-hour maintenance, audit & bugfix job (03:00 Europe/Berlin) for continuous quality gates and documented releases.',
      },
    ],
  },
  {
    version: 'v2027.2.0',
    date: '2026-12-31',
    titleDe: 'Senior-Dozent-Stufe, smarter ZIP-Import & kaskadierende Bereinigung',
    titleEn: 'Senior Lecturer Tier, Smart ZIP Import & Cascading Cleanup',
    summaryDe:
      'Einführung der Rolle Senior Dozent, automatische Account-Provisionierung beim luminovia.v1-Import, 7 neue SQLite-Indizes und erweiterte Finanzanalysen.',
    summaryEn:
      'Introduced the Senior Lecturer tier, automatic account provisioning during luminovia.v1 imports, 7 composite SQLite indexes, and executive finance analytics.',
    highlights: [
      {
        category: 'feature',
        de: 'Zweistufiges Vergütungsmodell (Standard- vs. Senior-Dozent) mit Dual-Role-Support (0 € / 100 % Plattformanteil).',
        en: 'Dual-tier payout rules (standard vs. senior lecturer) plus dual-role management lecturer support (€0 / 100% platform share).',
      },
      {
        category: 'feature',
        de: 'Smarter ZIP-/JSON-Import mit automatischer Firmen-/Dozentenanlage, Savepoint-Isolation und JSON-Fehlerbericht.',
        en: 'Smart ZIP/JSON import with automatic company/lecturer provisioning, savepoint isolation, and structured JSON report.',
      },
      {
        category: 'bugfix',
        de: 'Vollständiges kaskadierendes Löschen von Dateien, Labels, Bewerbungen, Payout-Splits und Erinnerungen.',
        en: 'Complete cascading cleanup across files, labels, applications, payout splits, and access reminders.',
      },
      {
        category: 'security',
        de: 'Striktes Backend-DTO-Field-Isolation für Preise/Honorare/Margen über alle 5 Rollen sowie 7 neue SQLite-Indizes.',
        en: 'Strict backend DTO field isolation for prices, fees, and margins across all 5 roles plus 7 new SQLite indexes.',
      },
    ],
  },
  {
    version: 'v2027.1.0',
    date: '2026-12-28',
    titleDe: '2027 Obsidian-Navy Design System, Mehrfachwährungen & Monatsabschluss',
    titleEn: '2027 Obsidian-Navy Design System, Multi-Currency & Accounting ZIP',
    summaryDe:
      'Komplette Basisplattform mit zweiseitigem AR/AP-Ledger, Vertretungs-Splits, Termin-Generator, ICS-Kalenderfeed und 1-Klick-Monatsabschluss (ZIP + CSV).',
    summaryEn:
      'Core platform release featuring two-sided AR/AP ledger, session substitution splits, workday range generator, ICS calendar feeds, and 1-click monthly accounting ZIP.',
    highlights: [
      {
        category: 'ui',
        de: 'Modernes 2027er Layout mit Obsidian-Navy-Sidebar, opaken Glass-Popovern, mobiler Navigation und Dark/Light-System-Theme.',
        en: 'Modern 2027 layout with obsidian-navy sidebar, opaque glass popovers, mobile bottom navigation, and system dark/light theming.',
      },
      {
        category: 'feature',
        de: 'Mehrfachwährungen (EUR/USD/AUD/CHF), zweiseitiger Kunden-/Dozenten-Abrechnungsstatus und Abweichungswarnung.',
        en: 'Multi-currency support (EUR/USD/AUD/CHF), two-sided client/lecturer billing statuses, and invoice mismatch flags.',
      },
      {
        category: 'feature',
        de: 'Kursvorlagen, Klonen, Stornofristen, Änderungsanträge, 7-Tage-/3-Tage-Erinnerungen und 1-Klick-Buchhaltungs-ZIP.',
        en: 'Course templates, cloning, cancellation deadlines, change requests, T-7/T-3 reminders, and 1-click accounting ZIP export.',
      },
    ],
  },
]
