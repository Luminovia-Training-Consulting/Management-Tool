# System Architecture — Luminovia Management Tool 2027

Die Plattform ist als kompakte **Single-VPS-Anwendung** auf Basis von **Bun**, **Nuxt 4 (`ssr: false`)**, **SQLite (`bun:sqlite` im WAL-Modus)** und **Caddy 2** konzipiert. Alle persistenten Daten liegen in genau **einem Applikations-Volume (`/data`)**.

---

## High-Level Architektur (Flowchart)

```mermaid
flowchart LR
  subgraph Client["Browser (SPA · Nuxt 4, ssr: false)"]
    UI["@nuxt/ui v4 + Tailwind CSS v4\nDE/EN · Light/Dark"]
  end

  subgraph Edge["Caddy 2 Reverse Proxy"]
    Caddy["TLS / HTTPS (SITE_DOMAIN)\nzstd/gzip · Security Headers"]
  end

  subgraph Server["Nitro Server (Bun Preset · Port 3000)"]
    API["server/api/* (108 Endpunkte inkl. /api/health)\nZod Validation · RBAC · Session · /api/openapi.json"]
    Auth["nuxt-auth-utils v0.6\n(nuxt-auth-session · 30d Sliding + Live SQLite)"]
    Scheduler["Single 30s Scheduler (02.scheduler.ts)\nOverlap-guarded · jobs:flush (* * * * *) · FX 6h RAM cache"]
    DAO["server/dao/*.dao.ts\nStrict Boundary · 5-Role Stripping\nSynchronous IMMEDIATE Tx"]
    Migrate["server/plugins/01.bootstrap.ts\nDeclarative Schema Sync (18 Tabellen · 12 Wiki)"]
  end

  subgraph Volume["Persistent Volume (/data)"]
    DB[("SQLite WAL\n/data/luminovia.db\n(Drizzle ORM · 0 Raw SQL)")]
    Files[("Structured File Store\n/data/files/lecturers/&lt;id&gt;/\n(CVs · Zertifikate · PDFs)")]
    Logs[("File Logs\n/data/logs/audit.jsonl\n/data/logs/change-requests.json")]
  end

  SMTP["SMTP Relay\n(nodemailer Outbox)"]

  UI -->|"HTTPS JSON / File Stream"| Caddy
  Caddy -->|"reverse_proxy app:3000"| API
  API --> Auth
  API --> DAO
  API -->|"RBAC-checked stream"| Files
  Migrate --> DAO
  Scheduler --> DAO
  Scheduler -->|"email:send (max 5 attempts)"| SMTP
  DAO --> DB
  DAO --> Logs
```

---

## Datenmodell (ER-Diagramm — 18 Tabellen)

Alle 18 Tabellen und Relationen (`relations(...)`) sind in [`server/db/schema.ts`](../server/db/schema.ts) mit **Drizzle ORM** definiert und werden beim Start deklarativ über `syncDatabaseSchema` (`pushSQLiteSchema`) synchronisiert — ganz ohne `.sql`-Migrationsdateien oder Raw SQL. Vor destruktiven Schema-Änderungen erstellt `schema-sync.dao.ts` automatisch einen atomaren `VACUUM INTO`-Snapshot (`*.pre-sync`) und entfernt ihn erst nach erfolgreichem `compactDatabase()`. Bei `SIGTERM`/`SIGINT` führt `02.scheduler.ts` einen geordneten Shutdown inkl. `waitForInFlightFlush()` und `PRAGMA wal_checkpoint(TRUNCATE)` durch. Kurs-Abfragen, Universal-Import-Hilfen, Rollen-Finanzzusammenfassungen und Benachrichtigungen sind seit `v2027.6.0` modular in `server/dao/course-queries.dao.ts`, `server/dao/universal-import-records.dao.ts`, `server/dao/finance-role-summaries.dao.ts` und `server/dao/course-notifications.dao.ts` ausgelagert; Release-Notes für das integrierte Update-Log liegen in `shared/data/changelog.ts`. Audit-Logs liegen außerhalb von SQLite in `/data/logs/audit.jsonl` und offene Firmen-Änderungsanträge in `/data/logs/change-requests.json`.

```mermaid
erDiagram
  COMPANIES ||--o{ USERS : "employs (companyId)"
  COMPANIES ||--o{ COMPANY_LECTURER_BLOCKS : "blocks"
  COMPANIES ||--o{ COURSE_TEMPLATES : "owns"
  COMPANIES ||--o{ COURSES : "orders"
  COMPANIES ||--o{ COURSE_LABELS : "scopes"
  COMPANIES ||--o{ RATINGS : "context"
  COMPANIES ||--o{ FILES : "context"

  USERS ||--o| LECTURER_PROFILES : "has profile"
  USERS ||--o{ COMPANY_LECTURER_BLOCKS : "lecturer blocked"
  USERS ||--o{ COURSES : "teaches (lecturerId)"
  USERS ||--o{ COURSE_LABELS : "creates"
  USERS ||--o{ CALENDAR_EVENTS : "schedules"
  USERS ||--o{ FILES : "owns"
  USERS ||--o{ INVOICES : "submits / marks paid"
  USERS ||--o{ RATINGS : "receives / writes"
  USERS ||--o{ SUPPORT_TICKETS : "opens / assigned"
  USERS ||--o{ SUPPORT_MESSAGES : "replies"
  USERS ||--o{ NOTIFICATIONS : "receives"

  COURSE_TEMPLATES ||--o{ COURSES : "instantiates"
  COURSES ||--o{ COURSE_SESSIONS : "scheduled sessions"
  COURSES ||--o{ FILES : "materials / invoices"
  COURSES ||--o{ INVOICES : "billed by"
  COURSES ||--o{ RATINGS : "rated for"

  FILES ||--o| INVOICES : "PDF attachment"
  SUPPORT_TICKETS ||--o{ SUPPORT_MESSAGES : "thread"

  COMPANIES {
    text id PK
    text code UK
    text name
    text label_tone
    text contact_email
    int default_has_credentials
  }

  USERS {
    text id PK
    text email UK
    text name
    text role "admin | manager | lecturer | senior_lecturer | company"
    text company_id FK
    int is_lecturer "0 | 1"
    int can_book_courses "0 | 1"
    text password_hash "Argon2id"
    int is_active
    int session_version
    text ics_token UK
  }

  LECTURER_PROFILES {
    text user_id PK
    text headline
    text skills_json
    text payout_mode "percent | fixed | daily"
    int payout_value "bps or cents"
  }

  COMPANY_LECTURER_BLOCKS {
    text id PK
    text company_id FK
    text lecturer_id FK
    text reason
  }

  COURSE_TEMPLATES {
    text id PK
    text company_id FK
    text title
    text class_name
    text labels_json
    int company_price_cents
    text default_sessions_json
  }

  COURSES {
    text id PK
    text course_code UK
    text company_id FK
    text lecturer_id FK
    text template_id FK
    text class_name
    text labels_json
    text status "draft | published | assigned | completed | cancelled"
    int company_price_cents
    text lecturer_payout_mode "auto | percent | fixed | daily"
    int lecturer_payout_value
    int lecturer_fee_cents
    text first_start_date "YYYY-MM-DD"
    text last_end_date "YYYY-MM-DD"
    int total_days
    text terms_confirmed_at
    text reminder_sent_at
  }

  COURSE_SESSIONS {
    text id PK
    text course_id FK
    text start_date "YYYY-MM-DD"
    text end_date "YYYY-MM-DD"
    text start_time "HH:mm"
    text end_time "HH:mm"
    int sort_order
  }

  COURSE_LABELS {
    text id PK
    text name UK
    text tone "8 editorial tones"
    text company_id FK
    text created_by_user_id FK
    text created_at "UTC ISO-8601"
  }

  CALENDAR_EVENTS {
    text id PK
    text user_id FK
    text title
    text description
    text start_date "YYYY-MM-DD"
    text end_date "YYYY-MM-DD"
    text start_time "HH:mm"
    text end_time "HH:mm"
    text tone "8 editorial tones"
  }

  FILES {
    text id PK
    text owner_user_id FK
    text course_id FK
    text template_id FK
    text category "cv | qualification | invoice | material | avatar"
    text stored_name UK
    text mime_type
    int size_bytes
  }

  INVOICES {
    text id PK
    text invoice_number
    text lecturer_id FK
    text course_id FK
    text file_id FK
    int amount_cents
    text status "open | paid | rejected"
    text due_date "YYYY-MM-DD"
    text paid_at
  }

  RATINGS {
    text id PK
    text lecturer_id FK
    text course_id FK
    int stars "1..5"
    text comment
  }

  SUPPORT_TICKETS {
    text id PK
    text ticket_code UK
    text author_user_id FK
    text assigned_to_user_id FK
    text category "course | billing | technical | account"
    text priority "normal | high"
    text status "open | in_progress | resolved | closed"
  }

  SUPPORT_MESSAGES {
    text id PK
    text ticket_id FK
    text author_user_id FK
    text body
  }

  WIKI_ARTICLES {
    text id PK
    text slug UK
    text category
    text tone
    text title_de
    text title_en
  }

  JOBS {
    text id PK
    text type "email:send"
    text payload_json
    text status "pending | processing | completed | failed"
    int attempts
    int max_attempts "default 5"
    text run_after "UTC ISO-8601"
    text locked_until
  }

  SYSTEM_SETTINGS {
    text key PK "platform"
    text value_json "SMTP, platform share & onboarding defaults"
    text updated_at "UTC ISO-8601"
  }

  NOTIFICATIONS {
    text id PK
    text user_id FK
    text category "tender | course | finance | rating | support | system"
    text title
    text body
    text link
    int is_read "0 | 1"
    text read_at "UTC ISO-8601"
    text created_at "UTC ISO-8601"
  }
```

---

## Schicht- & Betriebsdetails

### 1. Strikte DAO-Grenze & 5-Rollen-Datenschutz (inkl. Senior Dozent & Dual-Role)

- **Regel:** Nur Dateien in `server/dao/*.dao.ts` und `server/tasks/*` dürfen `server/db/client.ts` oder `server/db/schema.ts` importieren (automatisch geprüft via `tests/unit/architecture.test.ts`). Der DAO-Modulgraph ist strikt **azyklisch** (gemeinsame Kurs-/Verfügbarkeits-/Benachrichtigungsregeln liegen in `server/dao/course-rules.dao.ts`, Firmen-Sperrlisten in `server/dao/company-blocks.dao.ts`, 7-Tage-/T-3-Erinnerungen in `server/dao/course-reminders.dao.ts`, kaskadierende JSON-/Tag-Bereinigung in `server/dao/cascade-cleanup.dao.ts`, Datei-Audit/Änderungsanträge/T-3-Erinnerungen in `server/utils/audit-file.ts`). Mutierende HTTP-Anfragen mit Session-Cookie werden zusätzlich durch `server/middleware/01.csrf.ts` abgesichert.
- **Drizzle ORM:** Alle Anwendungsabfragen laufen typsicher über Drizzle (`0 Raw SQL` in `server/dao/*.dao.ts`). Einzige direkte SQLite-Engine-Befehle sind die Initialisierungs-`PRAGMA`s, der `schema-sync`-Adapter und `readHealth()` in `server/db/client.ts`.
- **Rollen-Stripping im DAO-Mapper:**
  - `admin` & `manager`: sehen alle Kurse, `companyPriceCents`, `lecturerFeeCents`, `seniorLecturerPayoutValue`, `marginCents`, `platformSharePercent` und `internalNotes`. Dual-Role-Konten (`isLecturer: true`) können zusätzlich Kurse übernehmen (Standardhonorar `0 €` / `100 %` Plattformanteil). Systemweite Plattform-Einstellungen (`system_settings`), Datensatz-Resets und kaskadierende Löschungen (Benutzer, Firmen, Rechnungen, Tickets, Wiki, Jobs) bleiben strikt `admin` vorbehalten.
  - `company`: sieht nur eigene Kurse sowie `companyPriceCents`; entfernt `lecturerFeeCents`, `seniorLecturerPayoutValue`, `marginCents`, `platformSharePercent`, `defaultLecturerPayout*` und `internalNotes`.
  - `lecturer` & `senior_lecturer`: sehen zugewiesene sowie nicht gesperrte veröffentlichte Kurse + eigenes `lecturerFeeCents` (Buchung erfordert `canBookCourses: true`; Vergütungsrangfolge: Kurs-Override → Dual-Role `0 €` → Firmen-Standardregel → Profil-/Rollenstandard `50 %` vs. `62,5 %`); entfernt `companyPriceCents`, `marginCents`, `platformSharePercent` und `internalNotes`.

### 2. SQLite-Konfiguration, Atomarer Schema-Sync & Transaktionen

In [`server/db/client.ts`](../server/db/client.ts) wird `bun:sqlite` wie folgt initialisiert:

- `PRAGMA busy_timeout = 5000;`
- `PRAGMA journal_mode = WAL;`
- `PRAGMA foreign_keys = ON;`
- `PRAGMA synchronous = NORMAL;`
- `PRAGMA temp_store = MEMORY;`
- `PRAGMA cache_size = -32000;` (ca. 32 MB Page-Cache, dateibasierte DB)
- `PRAGMA mmap_size = 134217728;` (128 MB Memory-Mapped I/O, dateibasierte DB)
- `PRAGMA optimize;` bei Wartung (`compactDatabase()`), im 10-Minuten-Prune-Fenster (`optimizeDatabase()` in `server/tasks/jobs/flush.ts`) und bei geordnetem `close()`

Ergänzend sind gezielte zusammengesetzte Indizes für häufige Filter-, Überlappungs-, Join- und Kaskadenpfade in [`server/db/schema.ts`](../server/db/schema.ts) hinterlegt (`companies_contact_email_idx`, `company_lecturer_blocks_lecturer_idx`, `courses_template_idx`, `courses_archived_start_idx`, `course_sessions_lecturer_start_idx`, `files_company_idx`, `files_course_cat_idx`, `files_template_cat_idx`, `invoices_course_lecturer_status_idx`, `ratings_author_idx`, `support_tickets_assignee_idx`, `jobs_status_updated_idx`).

Der Zero-Migration-Schema-Sync (`syncDatabaseSchema` + `ensureDefaultAdminUser` / `ensureDefaultWikiArticles` in [`server/dao/schema-sync.dao.ts`](../server/dao/schema-sync.dao.ts)) arbeitet **atomar im Copy-Sort-Drop-Verfahren** und führt nach Schema-Änderungen automatisch `compactDatabase()` (`WAL checkpoint(TRUNCATE)` + `VACUUM` + `PRAGMA optimize`) aus. Direkt danach richtet `syncStorageDirectoryLayout()` beim Start die kanonische Ordnerstruktur (`/data/files/{lecturers,companies,users}`, `/data/logs`, `/data/imports/processed`) ein, verschiebt flache Altdateien atomar an ihren Zielpfad, aktualisiert `files.storedName` in SQLite und entfernt leere Unterordner. Bei Metadaten-Änderungen (`category` / `companyId`) verschiebt `updateFileRecord` die physische Datei automatisch außerhalb der Transaktion.

- `PRAGMA foreign_keys = OFF;` wird strikt **außerhalb** der Transaktion `BEGIN IMMEDIATE ... COMMIT` ausgeführt (`ROLLBACK` bei Fehler, `PRAGMA foreign_keys = ON;` im `finally`-Block).
- Beim Tabellen-Rebuild werden Spalten sicher gemappt (`COALESCE` / Fallback-Literale für neue `NOT NULL`-Spalten), Indizes als `CREATE [UNIQUE] INDEX IF NOT EXISTS` dedupliziert und veraltete Tabellen entfernt.
- Der Bootstrap ([`server/plugins/01.bootstrap.ts`](../server/plugins/01.bootstrap.ts)) bewahrt bestehende Admin-Passwörter über Neustarts hinweg, sofern nicht `FORCE_RESET_DEFAULT_ADMIN=true` gesetzt ist.

Alle schreibenden Zustandsübergänge verwenden **synchrone `IMMEDIATE`-Transaktionen** (`db.transaction((tx) => { ... }, { behavior: 'immediate' })`). Passwort-Hashing (`Bun.password`, Argon2id) und Dateisystem-Operationen finden **außerhalb** der Transaktion statt.

### 3. Outbox-E-Mail-Queue & Einzelner 30s-Scheduler

Benutzer-HTTP-Mutationen senden niemals direkt per SMTP. Stattdessen wird innerhalb derselben Transaktion ein Eintrag in `jobs` (`type: 'email:send'`, optional mit internen Dateianhängen wie dem aktuellsten Dozenten-CV bei Kursbuchungen) erzeugt:

- **Ausführung:** Ein einziger, überlappungsgeschützter 30s-Scheduler ([`server/plugins/02.scheduler.ts`](../server/plugins/02.scheduler.ts) mit `isRunning`-Guard, `timer.unref()` und `close`-Hook-Bereinigung) ruft `runTask('jobs:flush')` für Outbox-Zustellung sowie 7-Tage-Vorab-Erinnerungen und T-3-Zugangsdaten-Erinnerungen auf (ergänzend Cron `* * * * *` in `nuxt.config.ts`).
- **Locking:** Claimed Jobs erhalten ein `lockedUntil`-Lease von **180 Sekunden** (`claimDueJobs`).
- **Retries:** Exponentielles Backoff ab **30 Sekunden** (`30s * 2^(attempts - 1)`), maximal **5 Versuche** (`maxAttempts = 5`), danach Status `failed`.
- **Batch-Größe:** Bis zu 25 fällige Jobs pro Durchlauf.

### 4. Geld- & Datumsregeln

- **Währungsbeträge:** Ausschließlich ganzzahlige **Cent** (`145000` = `1.450,00 €`). `percent`-Regeln und `defaultPlatformShareBps` werden als **Basispunkte** gespeichert (`5000` = `50,00 %`).
- **Kalenderdaten:** `YYYY-MM-DD` in **`Europe/Berlin`** (natives `Intl.DateTimeFormat`).
- **Zeitstempel:** UTC **ISO-8601** (z. B. `2027-03-15T08:00:00.000Z`).
- **Auslastungsbasis:** `STANDARD_WORKING_DAYS_PER_YEAR = 220` Arbeitstage/Jahr.

### 5. Privater Dateispeicher, Kaskadierendes Löschen, PWA & Hardening

- **Caddy 2 (`Caddyfile`) & Nitro:** Terminiert HTTPS/TLS für `SITE_DOMAIN`, aktiviert `zstd`/`gzip` (sowie Nitro `compressPublicAssets` für `gzip`/`brotli`), setzt Security-Header (`X-Content-Type-Options: nosniff` inkl. `/api/**`-RouteRules, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Strict-Transport-Security`, `Permissions-Policy`) sowie `immutable`-Caching für `/_nuxt/*`.
- **App-Container (`Dockerfile` + `.dockerignore`):** Multi-Stage-Build mit `oven/bun:1-slim`, läuft als **Non-Root-Benutzer `bun`** und führt `bun .output/server/index.mjs` auf Port `3000` aus. `.dockerignore` schließt `data`, `.git`, `.env*`, `tests` und `docs` aus. Healthcheck prüft `GET /api/health` (inkl. 6-stelliger `version`, ohne SQLite-Versionsleak).
- **Persistenz, Auslagerung & 30-Tage-Aufbewahrung:** `./data:/data` hält `/data/luminovia.db` (+ WAL/SHM), `/data/logs/audit.jsonl`, `/data/logs/change-requests.json`, `/data/logs/access-reminders.json`, `/data/imports/` (+ `processed/`) und `/data/files/{lecturers,companies,users}/<id>/<kategorie>/`. Im 30s-Task `jobs:flush` werden Audit-Einträge, fehlgeschlagene Jobs, gelesene Benachrichtigungen und archivierte Auto-Import-Dateien automatisch nach 30 Tagen (erledigte Jobs nach 14 Tagen) bereinigt sowie `PRAGMA optimize` ausgeführt. Sobald keine offenen Änderungsanträge bzw. T-3-Erinnerungen mehr vorliegen, werden die jeweiligen JSON-Dateien physisch entfernt. Einladungs-Tokens liegen flüchtig im RAM.
- **Vollständige Kaskadenlöschung (DB + JSON + Dateien + RAM):**
  - `deleteUserCascading`: öffnet zugewiesene Kurse erneut, bereinigt `course_sessions.lecturer_id`, `courses.payout_splits_json` und `courses.applicants_json` über [`server/dao/cascade-cleanup.dao.ts`](../server/dao/cascade-cleanup.dao.ts), löscht abhängige Dateien, `avatarFileId`/`logoFileId`/`invoices.fileId`-Verweise, `change-requests`, `access-reminders` der wiedereröffneten Kurse, RAM-Einladungstokens sowie `lecturers/<id>` & `users/<id>` auf Disk.
  - `deleteCompanyCascading`: entfernt inklusive Vorlagen-Anhängen (`files.templateId`), Kurs-/Benutzerdateien, Rechnungen, Bewertungen, Benutzer, Vorlagen, Labels (inkl. Bereinigung aus `courses.labels_json` und `course_templates.labels_json`), `change-requests`, `access-reminders`, RAM-Einladungstokens sowie Firmen- und Benutzerordner auf Disk.
  - `deleteLabel`: entfernt das gelöschte Tag transaktional aus `courses.labels_json` und `course_templates.labels_json`.
  - `deleteTemplate`: hängt exklusive vererbte Vorlagen-Dateien (`material`) sicher auf den jüngsten referenzierenden Kurs um (`courseId: referencingCourse.id, templateId: null`), oder löscht sie inkl. physischer Disk-Dateien, falls kein Kurs mehr darauf verweist.
  - `resetPlatformDataset`: setzt sämtliche Nutzdaten zurück, löscht `change-requests.json`, `access-reminders.json` und RAM-Einladungstokens direkt auf DAO-Ebene und führt `compactDatabase()` aus.
- **PWA Cache-Busting & Auto-Update (`/sw.js`):** [`server/routes/sw.js.get.ts`](../server/routes/sw.js.get.ts) liefert einen dynamischen Service Worker mit Commit-Hash-Cache-Namen (`luminovia-pwa-<commitHash>`) und `SKIP_WAITING`-Handler; [`app/plugins/pwa.client.ts`](../app/plugins/pwa.client.ts) prüft `/api/health` regelmäßig, leert veraltete Caches und lädt sicher neu, sobald kein Formular/Dialog aktiv bearbeitet wird.
- **1-Jahres-Präferenz-Cookies:** UI-Sprache (`lum_locale` in [`app/composables/useLocale.ts`](../app/composables/useLocale.ts)) und Sidebar-Status (`lum_sidebar_collapsed` in [`app/components/organisms/AppNavySidebar.vue`](../app/components/organisms/AppNavySidebar.vue)) werden als 1-Jahres-Cookies (`maxAge: 31536000`, `sameSite: 'lax'`) gespeichert.
- **Backups:** VM-Backups und Snapshots erfolgen direkt über **Hostinger** (kein separates Backup-Skript im Repository).
- **CMS-CLI:** [`scripts/cms.ts`](../scripts/cms.ts) (`bun run cms`) steuert Health, Stats, Benutzer/Einladungen, Kurse, SMTP, Import/Export und Dataset-Reset im lokalen DAO-Modus oder remote via `--url` (`--json` für Automationen).

### 6. OpenAPI-Spezifikation & API-Übersicht (108 Endpunkte)

- **Umfang:** `server/api/` stellt insgesamt **108 HTTP-Endpunkte** bereit (inkl. `GET /api/health`, `GET /api/openapi.json`, `GET /api/settings/defaults`, `GET /api/finance/rates`, `GET /api/export/accounting`, `/api/courses/:id/{billing,apply,applicants,substitute,clone,archive}`, `/api/labels*`, `/api/calendar/events*` und `/api/change-requests*`).
- **Maschinenlesbare OpenAPI-Spezifikation:** `GET /api/openapi.json` wird dynamisch als OpenAPI `3.1.0` aus [`server/utils/openapi.ts`](../server/utils/openapi.ts), [`server/utils/openapi-paths-courses.ts`](../server/utils/openapi-paths-courses.ts), [`server/utils/openapi-paths-admin.ts`](../server/utils/openapi-paths-admin.ts) und [`server/utils/openapi-schemas.ts`](../server/utils/openapi-schemas.ts) ausgeliefert (Schemas, Routen, `sessionCookie`-Security-Scheme und Tag-Gruppen).
- **Universeller Roundtrip-Import (`luminovia.v1`):** `POST /api/import/entity` erlaubt den direkten JSON-Envelope-Import (`luminovia.v1`) für `courses`, `templates`, `companies`, `lecturers`, `invoices`, `ratings`, `tickets`, `wiki`, `logs` und `bundle`; `POST /api/import/parse` verarbeitet Einzel-JSON, Multi-JSON-ZIP sowie verschachtelte ZIP-in-ZIP-Archive.
- **Vollständige Referenz:** Alle Routen, Rollenregeln, Payloads und `DaoError`-Codes sind in [api.md](./api.md) dokumentiert.

### 7. Zero-Migration & Zero-Legacy-Prinzip (Latest-Only)

- **Keine Migrationsdateien:** Die Plattform pflegt bewusst keine `.sql`-Migrationshistorie und keine `drizzle/`- oder `migrations/`-Verzeichnisse. Beim Start synchronisiert `syncDatabaseSchema` (`pushSQLiteSchema`) SQLite deklarativ auf den jeweils aktuellsten Stand von [`server/db/schema.ts`](../server/db/schema.ts) inklusive aller Drizzle-`relations(...)` (`0` Raw SQL, `0` Legacy-Adapter).
- **Kein Legacy-Code:** Veraltete Endpunkte, historische Fremdformate, Kompatibilitätsschichten oder ungenutzte Codepfade werden nicht mitgeführt, sondern unmittelbar entfernt und sauber auf den aktuellen `luminovia.v1`-Zielstand neu geschrieben. Die Einhaltung wird durch `tests/unit/architecture.test.ts` automatisiert geprüft.
