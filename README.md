# Luminovia CMS

> **Lizenzhinweis / License Notice:** Dieses Repository ist **Source-Available („Open Code“)** ausschließlich zur Ansicht/Prüfung und ausdrücklich **keine Open-Source-Software**. Es werden **keine Nutzungs-, Ausführungs-, Kopier-, Änderungs-, Verbreitungs- oder Deployment-Rechte** ohne vorherige schriftliche Genehmigung von **Luminovia Training & Consulting** eingeräumt. Details siehe [LICENSE](./LICENSE).

Zentrale Full-Stack-Plattform auf einem einzelnen VPS zur Steuerung von Weiterbildungskursen, Dozenten, Partnerunternehmen, Abrechnungen, Dokumenten und Support – entwickelt für **Luminovia Training & Consulting**.

- **Sprache / Locale:** Deutsch & Englisch (`DE`/`EN`) mit `Europe/Berlin`-Zeitzone
- **Design:** Balanced 2027 Verwaltungs-CMS (`Luminovia CMS`, Tokens in `app/assets/css/tokens.css`, neutrale `.lum-card`-Flächen für Tabellen/Formulare/Logs/Import, sanfter Schimmer nur auf Hero-Bannern & KPI-Tiles, 100 % opake Popovers/Modals, Executive `#1749b5` / `#0758ff`-Akzent, Obsidian-Navy-Sidebar & 6-stellige Commit-Version im Footer) standardmäßig in **System (`System`/`Light`/`Dark`)**
- **Architektur:** Siehe [AGENTS.md](./AGENTS.md) und [`docs/`](./docs/architecture.md)

---

## Kernfunktionen (Core Features)

- **5-Rollen-RBAC & Dual-Role-Dozenten:** Rollenbasierte Anmeldung für **Admin (`admin`)**, **Manager (`manager`)**, **Dozent (`lecturer`, 50 % Standard)**, **Senior Dozent (`senior_lecturer`, 62,5 % Standard / Unternehmensregel-Override)** und **Unternehmen (`company`)** inkl. Dual-Role-Schalter (`isLecturer` mit `0 €` Honorar / `100 %` Plattformanteil), Argon2id-Passwörtern und `sessionVersion`-Widerruf.
- **Profile, Freischaltung & Dokumenten-Uploads:** Dozentenprofile mit Spezialisierung, Bio, Skills, Qualifikationen, Management-Buchungsfreigabe (`canBookCourses`) sowie geschützten CV- und Zertifikats-Uploads unter `/data/files`.
- **Stellenbörse (`Job Board`):** Offene Ausschreibungen mit automatischer Kalender-Überschneidungsprüfung (`sessionsOverlap`), Sperrlisten-Filterung, verbindlicher Konditionsbestätigung und automatischem CV-Anhang in der Buchungs-E-Mail an das Unternehmen.
- **Kursvorlagen, Klassennamen, Themen-Labels & 3-Schritt-Wizard:** Wiederverwendbare `course_templates`, Klassenkürzel (`className`), farbcodierte `course_labels` (inkl. Auto-Anlage) und geführter Kursanlage-Wizard.
- **Monats-/Wochenkalender, persönliche Termine & ICS-Feed:** Interaktive Terminansicht mit Tagesinspektor, eigenen Kalendereinträgen (`calendar_events`) sowie persönlichem, token-geschütztem **ICS-Feed** (`ical-generator`).
- **Bewertungen (1–5 Sterne):** Dozentenbewertungen nach Kursen mit firmenübergreifender Anonymisierung und asynchroner E-Mail-Benachrichtigung über die Outbox.
- **Margen-geschützte Finanzen, SVG-Charts & Auslastung:** Rollengetrennte Umsatz-, Honorar-, Margen- und Auslastungsanalysen (Basis: 220 Arbeitstage/Jahr) mit abhängigkeitsfreien SVG-Diagrammen. `companyPriceCents`, `marginCents`, `platformSharePercent` und `internalNotes` werden strikt auf DAO-Ebene gefiltert.
- **1-Rechnung-pro-Kurs & 8-stufige Fälligkeits-Dringlichkeit:** Dozenten reichen pro Kurs genau eine aktive Rechnungs-PDF (`open`) mit optionalem `dueDate` ein; 8 automatische Dringlichkeitsstufen (`overdue`, `immediate`, `very_important`, `due_soon`, `important`, `normal`, `paid`, `rejected`) unterstützen die Prüfung.
- **Individuelle Vergütungsmodelle & Plattformanteil:** Pro Dozent konfigurierbar als `percent` (Basispunkte, Standard aus `defaultPlatformShareBps`), `fixed` (Festbetrag in Cent) oder `daily` (Tagessatz in Cent × Tage), pro Kurs optional überschreibbar (`auto` als Standard).
- **Unternehmens-Dozenten-Sperren:** Unternehmen/Management können Dozenten für einzelne Firmen sperren (`company_lecturer_blocks`); gesperrte Kurse erscheinen nicht in der Stellenbörse.
- **Moderner JSON- & ZIP-Import/Export (`luminovia.v1`) + Auto-Ingest & `import_report`:** Vorschau, Validierung, Zielmodus-Überschreibung (`draft`, `published`, `assigned`, `template`), Einzel-JSON, Multi-JSON-ZIP sowie verschachtelte ZIP-in-ZIP-Archive inkl. Companion-Enrichment, optionaler Auto-Anlage fehlender Labels, Firmen, Firmen-Logins und Dozenten-/`senior_lecturer`-Konten, Savepoint-Fehlerisolation (`continueOnError`), Duplikat-Filter, herunterladbarem `import_report`-JSON und Drop-in-Ordner (`/data/imports/*.json` → `/data/imports/processed/`).
- **7-Tage-Vorab-Erinnerungen:** Automatische E-Mail-Erinnerung an Dozenten 7 Tage vor Kursstart über die persistente Job-Queue (`reminderSentAt`).
- **10 operative Schutzmechanismen & Termin-Generator:** Atomare CAS-Übernahme (`WHERE lecturer_id IS NULL`), tagesfenstergenaue Überschneidungs- & Sperrzeiten-Prüfung (`kind: 'blackout'`), Post-Publish-Lock für Unternehmen inkl. **Vorher → Nachher Diff-Alerts**, Vergabemodus (`instant` vs. `apply`) inkl. Skill-Matching, terminweise Vertretungen mit **Honorar-Split**, 1-Klick-Klonen, Werktags-Generator (ohne Wochenenden/DE-Feiertage), Stornofristen/-Modi (`billable` / `no_fee`), Soft-Archiv (`Archiviert`) und 1-Klick-Durchführungsvermerk (`deliveryNote`).
- **Zweiseitiges Finanzbuch (AR/AP), Multi-Währung (`EUR`/`USD`/`AUD`/`CHF`) & Monatsabschluss-ZIP:** Client-AR-Schalter (`unbilled → invoiced → paid`) neben Dozenten-AP-Status (`open → checked → paid | rejected`), automatische Betragsabweichungs-Prüfung, 6h-RAM-gecachte Live-Kurse (`GET /api/finance/rates`, `frankfurter.dev` + Fallback), erweiterte SVG-Grafiken und 1-Klick-Monatsabschluss (`GET /api/export/accounting`, ZIP + UTF-8-BOM-CSVs + PDFs).
- **Support-Tickets mit Zuweisung & 12 zweisprachige Wiki-Artikel:** Internes Ticketsystem (`open`, `in_progress`, `resolved`, `closed`) mit Bearbeiter-Zuweisung (`assignedToUserId`) plus 12 DE/EN-Wissensartikel.
- **Datei-Audit-Logs (30d Auto-Cleanup), Änderungsanträge, globale Suche & PWA-Auto-Update:** Transaktionssicheres, dateibasiertes Protokoll (`/data/logs/audit.jsonl`, 30-Tage-Bereinigung), flüchtige Firmen-Änderungsanträge (`/data/logs/change-requests.json`, nach Entscheidung entfernt), strukturierte Dozenten-Ordner (`/data/files/lecturers/<id>/<kategorie>/`), schnelle `⌘K`-Suche über alle Entitäten und automatisches PWA-Versions-Update (`/api/health` + `SKIP_WAITING`).
- **System/Light/Dark, Währung & DE/EN:** Schnell umschaltbar über das Profile Glass Pill Popover in der Topbar.

---

## Tech Stack

| Schicht                | Technologie                                          | Details                                                                                                                                                                                                           |
| ---------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Runtime & DB**       | Bun + `bun:sqlite`                                   | SQLite im `WAL`-Modus (`foreign_keys = ON`, `busy_timeout = 5000`, `temp_store = MEMORY`, `cache_size = -32000`, `mmap_size = 134217728`, `PRAGMA optimize`), Passwort-Hashing über `Bun.password` (**Argon2id**) |
| **Framework**          | Nuxt 4.7 (`compatibilityVersion: 5`, `ssr: false`)   | Nitro `bun`-Preset mit aktiviertem Nuxt-5-Kompatibilitätsmodus (`future.compatibilityVersion: 5`, Vite Environment API), SPA-Frontend mit `@nuxt/ui` v4 & Tailwind CSS v4                                         |
| **ORM & Validierung**  | Drizzle ORM + Zod v4                                 | `0 Raw SQL` in Anwendungs-DAOs; gemeinsame Schemas unter `shared/schemas/`                                                                                                                                        |
| **Authentifizierung**  | `nuxt-auth-utils` v0.6+                              | Persistente, sliding `nuxt-auth-session`-Cookies (`HttpOnly; SameSite=Lax; Secure`, 30 Tage bei `rememberMe !== false`, 12h sonst, 1h Sliding-Refresh, Live-SQLite-Prüfung) via `NUXT_APP_SECRET`                 |
| **E-Mail & Scheduler** | `nodemailer` Outbox + 30s Scheduler                  | Transaktionale `jobs`-Tabelle, Nitro-Task `jobs:flush` (Cron `* * * * *`) & einzelner überlappungsgeschützter 30s-Scheduler (`02.scheduler.ts`)                                                                   |
| **Kalender & Datum**   | `date-fns`, `@date-fns/tz`, `ical-generator`         | Kalendertage als `YYYY-MM-DD` in `Europe/Berlin`, Zeitstempel in UTC ISO-8601                                                                                                                                     |
| **Dateispeicher**      | Privates `/data/files`                               | Kein öffentliches Static-Serving; RBAC-geprüftes Streaming über API-Routen                                                                                                                                        |
| **Deployment**         | Docker Compose + Caddy 2                             | Reverse Proxy (zstd/gzip, HTTPS, Security Headers) + App-Container mit **1 Volume (`/data`)**                                                                                                                     |
| **Qualität & Tests**   | `oxfmt`, `oxlint`, `vue-tsc`, `bun test`, Playwright | Strikte Architektur-Tests, DAO-Integrationstests und E2E-Tests                                                                                                                                                    |

---

## Demo-Zugänge (Seeded Demo Accounts)

> **Hinweis:** Nur für autorisierte Entwicklungs-, Test- und Demo-Umgebungen. In Produktion müssen sämtliche Passwörter sofort ersetzt bzw. Demo-Accounts deaktiviert werden.

| Rolle                       | E-Mail                   | Passwort         | Kontext                                                      |
| --------------------------- | ------------------------ | ---------------- | ------------------------------------------------------------ |
| **Management (`admin`)**    | `admin@luminovia.de`     | `Luminovia2027!` | Vollzugriff inkl. Margen, Audit-Logs & Import/Export         |
| **Dozent (`lecturer`)**     | `dozent@luminovia.de`    | `Luminovia2027!` | Dozentin (Profil, Stellenbörse, Kalender, Rechnungen)        |
| **Dozent (`lecturer`)**     | `marcus@luminovia.de`    | `Luminovia2027!` | Weiterer Dozent für Überschneidungs- & Sperrlisten-Szenarien |
| **Unternehmen (`company`)** | `cbw@luminovia.de`       | `Luminovia2027!` | CBW Hamburg GmbH (mandantengetrennte Sicht)                  |
| **Unternehmen (`company`)** | `nordlicht@luminovia.de` | `Luminovia2027!` | Zweites Partnerunternehmen (mandantengetrennte Sicht)        |

---

## Lokale Einrichtung (Setup)

Voraussetzung: **Bun >= 1.3** (wird bei Bedarf durch `scripts/env-setup.sh` eingerichtet).

```bash
bash scripts/env-setup.sh
cp .env.example .env
# NUXT_APP_SECRET generieren (mind. 32 Zeichen in Produktion):
openssl rand -base64 32
# Wert in .env unter NUXT_APP_SECRET eintragen
bun run dev
```

### Wichtiger Hinweis zu `nuxt-auth-utils` v0.6+

Session-Cookies werden mit einem Schlüssel aus **`NUXT_APP_SECRET`** (mindestens 32 Zeichen in Produktion) versiegelt. Setze **nicht** `NUXT_SESSION_PASSWORD` – diese Variable wurde in `nuxt-auth-utils` v0.6 entfernt.

### Zero-Migration & Zero-Legacy-Prinzip

Die Plattform arbeitet strikt nach dem **Latest-Only-Prinzip**: Das deklarative Drizzle-ORM-Schema (`server/db/schema.ts` + `relations(...)`) wird beim Start direkt über `syncDatabaseSchema` (`pushSQLiteSchema`) synchronisiert — **`0` `.sql`-Migrationsdateien, `0` Raw SQL**. Es werden keine historischen Migrationsketten, Kompatibilitätsschichten oder Legacy-Codepfade mitgeführt; veralteter Code wird sofort entfernt und sauber auf den aktuellen Zielstand neu geschrieben.

---

## Verfügbare Skripte (Scripts)

| Befehl                              | Beschreibung                                                                             |
| ----------------------------------- | ---------------------------------------------------------------------------------------- |
| `bun run dev`                       | Startet den Nuxt-4-Entwicklungsserver unter Bun (`bun --bun nuxt dev`)                   |
| `bun run build`                     | Baut das Produktions-Bundle (`.output/server/index.mjs`, Nitro `bun`-Preset)             |
| `bun run preview`                   | Startet den gebauten Produktionsserver (`bun .output/server/index.mjs`)                  |
| `bun run prepare`                   | Generiert Nuxt-Typen und `.nuxt/` (`bun --bun nuxt prepare`)                             |
| `bun run typecheck`                 | Führt TypeScript-/Vue-Typprüfung aus (`bun --bun nuxt typecheck`)                        |
| `bun run lint`                      | Prüft TS/JS/Vue-Dateien mit `oxlint` (`lint:fix` korrigiert automatisch)                 |
| `bun run fmt` / `bun run fmt:check` | Formatiert bzw. prüft Formatierung mit `oxfmt`                                           |
| `bun test`                          | Führt Unit-, DAO- und Architektur-Tests unter `tests/unit/` aus                          |
| `bun run test:e2e`                  | Führt Playwright-E2E-Tests unter `tests/e2e/` aus (eigene E2E-DB unter `./.data/e2e.db`) |
| `bun run db:push`                   | Synchronisiert das Drizzle-Schema deklarativ (0 Migrationsdateien)                       |
| `bun run db:studio`                 | Öffnet Drizzle Studio für lokale Inspektion                                              |
| `bun run cms`                       | Führt das CLI-Verwaltungswerkzeug (`scripts/cms.ts`, `--json`, lokal & `--url`) aus      |

---

## Tests

```bash
# Unit-, DAO- und Architektur-Tests (In-Memory / Temp-SQLite)
bun test

# End-to-End-Tests mit Playwright (gebündeltes Chromium)
bunx playwright install --with-deps chromium
PLAYWRIGHT_USE_BUNDLED=1 bun run test:e2e
```

Die CI/CD-Pipeline in [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) prüft bei jedem Push auf `main` und jedem Pull Request alle Qualitätsgates (`fmt:check`, `lint`, `typecheck`, `bun test`, `build`, `test:e2e`) und deployt nach erfolgreichem `main`-Build automatisiert auf den Hostinger KVM 2 (`https://cms.luminovia.org`).

---

## Produktions-Deployment (Docker Compose + Caddy)

Die Produktion besteht aus genau zwei Containern (`app` und `caddy`) und **einem persistenten Applikations-Volume** (`./data:/data` für `/data/luminovia.db`, `/data/logs/audit.jsonl`, `/data/logs/change-requests.json` und `/data/files/lecturers/<id>/`). Zusätzlich nutzt Caddy die eigenen TLS-Volumes `caddy_data` und `caddy_config`.

```bash
cp .env.example .env
# In .env setzen: NUXT_APP_SECRET, SITE_DOMAIN, APP_URL, SMTP_*
docker compose up -d --build
```

- Der App-Container läuft als **Non-Root-Benutzer `bun`** (`.dockerignore` schließt `data`, `.git`, `.env*`, Tests und Doku aus), synchronisiert beim Start deklarativ das Drizzle-Schema inkl. automatischer `WAL`-Kompaktierung (`server/plugins/01.bootstrap.ts` → `server/dao/schema-sync.dao.ts`, 18 Tabellen, 0 Migrationsdateien), migriert die Dateispeicher-Ordnerstruktur über `syncStorageDirectoryLayout()` (`/data/files/{lecturers,companies,users}`, `/data/logs`, `/data/imports/processed`), lädt die 12 zweisprachigen Standard-Wiki-Artikel aus `shared/data/default-wiki.luminovia.v1.json` und stellt den Standard-Admin (`DEFAULT_ADMIN_EMAIL`, Standard `info@luminovia.org`) sicher. Bestehende Admin-Passwörter bleiben über Neustarts hinweg erhalten, sofern nicht explizit `FORCE_RESET_DEFAULT_ADMIN=true` gesetzt ist.
- **Admin-Einstellungen & Onboarding:** Über **`/settings`** verwaltet `admin` SMTP-Einstellungen inkl. Live-Testmail, Standard-Plattformanteil (`defaultPlatformShareBps`), Standard-Sprache/-Theme, optionales Startpasswort sowie den geschützten Datensatz-Reset (`RESET LUMINOVIA`). Neue Benutzer können über einmalige RAM-Einladungslinks (**`/activate?token=...`**, 72h gültig) ihr Passwort selbst setzen; angemeldete Benutzer ändern ihr Passwort unter **`/profile`**.
- **CLI für Automationen & KI-Agenten:** `bun run cms health --json`, `stats`, `users list|create|invite`, `courses list`, `smtp status|set|test`, `export`, `import`, `dataset reset --confirm "RESET LUMINOVIA"` (lokal über DAOs oder remote via `--url https://cms.luminovia.org --auth-email ... --auth-password ...`).
- **KVM 2 Deploy-Verifizierung:** Nach jedem Deploy prüft die CI/CD-Pipeline automatisch `GET /api/health` (`ok == true` und 6-stellige `version` passend zum Sidebar-Footer) auf `cms.luminovia.org` sowie `portal.luminovia.org`, führt einen Smoke-Login gegen `POST /api/auth/login` aus und verifiziert den `nuxt-auth-session`-Cookie-Header inklusive `Max-Age`.
- Caddy setzt `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Strict-Transport-Security` (HSTS) und `Permissions-Policy`.
- Backups und Snapshots der VM sowie des Volumes `/data` werden direkt über **Hostinger** verwaltet (keine separaten Backup-Skripte im Repository).

---

## Dokumentation

- [AGENTS.md](./AGENTS.md) — Verbindliche Architektur-Invarianten & 5-Rollen-Datenschutzmatrix
- [docs/api.md](./docs/api.md) — Vollständige REST-API-Referenz (108 Endpunkte inkl. `/api/health` & `/api/openapi.json`)
- [docs/architecture.md](./docs/architecture.md) — Systemarchitektur, Scheduler & ER-Diagramm (18 Tabellen)
- [docs/workflows.md](./docs/workflows.md) — End-to-End-Prozesse, Fristen (14/7 Tage), Änderungsanträge, Onboarding & Vergütung
- [docs/json-schemas.md](./docs/json-schemas.md) — `luminovia.v1` JSON- & ZIP-Import/Export-Spezifikation
- [docs/design-system-2027.md](./docs/design-system-2027.md) — Business-Elegant 2027 Verwaltungs-CMS Design System, 8 Mikro-Badge-Töne, Typografie & 3 Layout-Archetypen
- [SECURITY.md](./SECURITY.md) — Sicherheitsarchitektur & Schwachstellenmeldung
- [CONTRIBUTING.md](./CONTRIBUTING.md) — Richtlinien für autorisierte Mitwirkende

---

## Lizenz (Proprietary Source-Available)

**Copyright (c) 2026 Luminovia Training & Consulting. All Rights Reserved.**

Dieses Repository ist **Source-Available („Open Code“)** und ausdrücklich **keine Open-Source-Software**. Ohne vorherige schriftliche Genehmigung von **Luminovia Training & Consulting** wird keinerlei Recht zur Nutzung, Ausführung, Kopie, Veränderung, Verbreitung, Unterlizenzierung, zum kommerziellen Fork oder zum Deployment eingeräumt. Vollständige Bedingungen in [LICENSE](./LICENSE) (Englisch & Deutsch).
