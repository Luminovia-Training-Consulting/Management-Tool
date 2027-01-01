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

export const LATEST_CHANGELOG_VERSION = 'v2027.3.0'

export const CHANGELOG_RELEASES: readonly ChangelogRelease[] = [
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
