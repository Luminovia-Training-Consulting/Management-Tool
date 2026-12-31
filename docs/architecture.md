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
    API["server/api/* (89 Endpunkte inkl. /api/health)\nZod Validation · RBAC · Session · /api/openapi.json"]
    Auth["nuxt-auth-utils v0.6\n(NUXT_APP_SECRET + sessionVersion)"]
    Scheduler["30s Scheduler & Cron Task\njobs:flush (* * * * *)"]
    DAO["server/dao/*.dao.ts\nStrict Boundary · 3-Role Stripping\nSynchronous IMMEDIATE Tx"]
    Migrate["server/plugins/01.bootstrap.ts\nDeclarative Drizzle Schema Sync (17 Tabellen)"]
  end

  subgraph Volume["Persistent Volume (/data)"]
    DB[("SQLite WAL\n/data/luminovia.db\n(Drizzle ORM · 0 Raw SQL)")]
    Files[("Private File Store\n/data/files\n(CVs · Zertifikate · PDFs)")]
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
```

---

## Datenmodell (ER-Diagramm)

Alle Tabellen und Relationen (`relations(...)`) sind in [`server/db/schema.ts`](../server/db/schema.ts) mit **Drizzle ORM** definiert und werden beim Start deklarativ über `syncDatabaseSchema` (`pushSQLiteSchema`) synchronisiert — ganz ohne `.sql`-Migrationsdateien oder Raw SQL.

```mermaid
erDiagram
  COMPANIES ||--o{ USERS : "employs (companyId)"
  COMPANIES ||--o{ COMPANY_LECTURER_BLOCKS : "blocks"
  COMPANIES ||--o{ COURSE_TEMPLATES : "owns"
  COMPANIES ||--o{ COURSES : "orders"
  COMPANIES ||--o{ RATINGS : "context"
  COMPANIES ||--o{ FILES : "context"

  USERS ||--o| LECTURER_PROFILES : "has profile"
  USERS ||--o{ COMPANY_LECTURER_BLOCKS : "lecturer blocked"
  USERS ||--o{ COURSES : "teaches (lecturerId)"
  USERS ||--o{ FILES : "owns"
  USERS ||--o{ INVOICES : "submits / marks paid"
  USERS ||--o{ RATINGS : "receives / writes"
  USERS ||--o{ SUPPORT_TICKETS : "opens"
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
    text role "admin | lecturer | company"
    text company_id FK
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
    int company_price_cents
    text default_sessions_json
  }

  COURSES {
    text id PK
    text course_code UK
    text company_id FK
    text lecturer_id FK
    text template_id FK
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

  FILES {
    text id PK
    text owner_user_id FK
    text course_id FK
    text category "cv | qualification | invoice | material"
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

  AUDIT_LOGS {
    text id PK
    text actor_user_id
    text actor_email
    text actor_role
    text action
    text entity_type
    text entity_id
    text created_at "UTC ISO-8601"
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
    text value_json "SMTP & onboarding defaults"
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

### 1. Strikte DAO-Grenze & 3-Rollen-Datenschutz

- **Regel:** Nur Dateien in `server/dao/*.dao.ts` und `server/tasks/*` dürfen `server/db/client.ts` oder `server/db/schema.ts` importieren (automatisch geprüft via `tests/unit/architecture.test.ts`).
- **Drizzle ORM:** Alle Anwendungsabfragen laufen typsicher über Drizzle (`0 Raw SQL` in `server/dao/*.dao.ts`). Einzige direkte SQLite-Engine-Befehle sind die Initialisierungs-`PRAGMA`s, der `schema-sync`-Adapter und `readHealth()` in `server/db/client.ts`.
- **Rollen-Stripping im DAO-Mapper:**
  - `admin`: sieht alle Kurse, `companyPriceCents`, `lecturerFeeCents`, `marginCents` und `internalNotes`.
  - `company`: sieht nur eigene Kurse sowie `companyPriceCents`; entfernt `lecturerFeeCents`, `marginCents` und `internalNotes`.
  - `lecturer`: sieht zugewiesene sowie nicht gesperrte veröffentlichte Kurse + `lecturerFeeCents`; entfernt `companyPriceCents`, `marginCents` und `internalNotes`.

### 2. SQLite-Konfiguration & Transaktionen

In `server/db/client.ts` wird `bun:sqlite` wie folgt initialisiert:

- `PRAGMA busy_timeout = 5000;`
- `PRAGMA journal_mode = WAL;`
- `PRAGMA foreign_keys = ON;`
- `PRAGMA synchronous = NORMAL;`

Alle schreibenden Zustandsübergänge verwenden **synchrone `IMMEDIATE`-Transaktionen** (`db.transaction((tx) => { ... }, { behavior: 'immediate' })`). Passwort-Hashing (`Bun.password`, Argon2id) und Dateisystem-Operationen finden **außerhalb** der Transaktion statt.

### 3. Outbox-E-Mail-Queue & 30s-Scheduler

Benutzer-HTTP-Mutationen senden niemals direkt per SMTP. Stattdessen wird innerhalb derselben Transaktion ein Eintrag in `jobs` (`type: 'email:send'`) erzeugt:

- **Ausführung:** Nitro-Task `jobs:flush` (Cron `* * * * *` in `nuxt.config.ts`) und 30s-Scheduler-Intervall für Outbox-Zustellung sowie 7-Tage-Vorab-Erinnerungen.
- **Locking:** Claimed Jobs erhalten ein `lockedUntil`-Lease von **60 Sekunden** (`claimDueJobs`).
- **Retries:** Exponentielles Backoff ab **30 Sekunden** (`30s * 2^(attempts - 1)`), maximal **5 Versuche** (`maxAttempts = 5`), danach Status `failed`.
- **Batch-Größe:** Bis zu 25 fällige Jobs pro Durchlauf.

### 4. Geld- & Datumsregeln

- **Währungsbeträge:** Ausschließlich ganzzahlige **Cent** (`145000` = `1.450,00 €`). `percent`-Regeln werden als **Basispunkte** gespeichert (`5000` = `50,00 %`).
- **Kalenderdaten:** `YYYY-MM-DD` in **`Europe/Berlin`** (`@date-fns/tz`).
- **Zeitstempel:** UTC **ISO-8601** (z. B. `2027-03-15T08:00:00.000Z`).
- **Auslastungsbasis:** `STANDARD_WORKING_DAYS_PER_YEAR = 220` Arbeitstage/Jahr.

### 5. Privater Dateispeicher, Hardening & Deployment

- **Caddy 2 (`Caddyfile`):** Terminiert HTTPS/TLS für `SITE_DOMAIN`, aktiviert `zstd`/`gzip` und setzt Security-Header (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Strict-Transport-Security`, `Permissions-Policy`) sowie `immutable`-Caching für `/_nuxt/*`.
- **App-Container (`Dockerfile` + `.dockerignore`):** Multi-Stage-Build mit `oven/bun:1-slim`, läuft als **Non-Root-Benutzer `bun`** und führt `bun .output/server/index.mjs` auf Port `3000` aus. `.dockerignore` schließt `data`, `.git`, `.env*`, `tests` und `docs` aus. Healthcheck prüft `GET /api/health`.
- **Persistenz:** `./data:/data` hält sowohl `/data/luminovia.db` (+ WAL/SHM) als auch `/data/files`.
- **Backups:** VM-Backups und Snapshots erfolgen direkt über **Hostinger** (kein separates Backup-Skript im Repository).
- **CMS-CLI:** [`scripts/cms.ts`](../scripts/cms.ts) (`bun run cms`) steuert Health, Stats, Benutzer/Einladungen, Kurse, SMTP, Import/Export und Dataset-Reset im lokalen DAO-Modus oder remote via `--url` (`--json` für Automationen).

### 6. OpenAPI-Spezifikation & API-Übersicht (89 Endpunkte)

- **Umfang:** `server/api/` stellt insgesamt **89 HTTP-Endpunkte** bereit (inkl. `GET /api/health`, `GET /api/openapi.json` und `GET /api/settings/defaults`).
- **Maschinenlesbare OpenAPI-Spezifikation:** `GET /api/openapi.json` wird dynamisch als OpenAPI `3.1.0` aus [`server/utils/openapi.ts`](../server/utils/openapi.ts) und [`server/utils/openapi-schemas.ts`](../server/utils/openapi-schemas.ts) ausgeliefert (Schemas, Routen, `sessionCookie`-Security-Scheme und Tag-Gruppen).
- **Universeller Roundtrip-Import:** `POST /api/import/entity` erlaubt den direkten JSON-Envelope-Import (`luminovia.v1`) für `courses`, `templates`, `companies`, `invoices`, `ratings`, `tickets`, `wiki`, `logs` und `bundle`.
- **Vollständige Referenz:** Alle Routen, Rollenregeln, Payloads und `DaoError`-Codes sind in [api.md](./api.md) dokumentiert.

### 7. Zero-Migration & Zero-Legacy-Prinzip (Latest-Only)

- **Keine Migrationsdateien:** Die Plattform pflegt bewusst keine `.sql`-Migrationshistorie und keine `drizzle/`- oder `migrations/`-Verzeichnisse. Beim Start synchronisiert `syncDatabaseSchema` (`pushSQLiteSchema`) SQLite deklarativ auf den jeweils aktuellsten Stand von [`server/db/schema.ts`](../server/db/schema.ts) inklusive aller Drizzle-`relations(...)` (`0` Raw SQL, `0` Legacy-Adapter).
- **Kein Legacy-Code:** Veraltete Endpunkte, Kompatibilitätsschichten, Übergangs-Fallbacks oder ungenutzte Codepfade werden nicht mitgeführt, sondern unmittelbar entfernt und sauber auf den aktuellen Zielstand neu geschrieben. Die Einhaltung wird durch `tests/unit/architecture.test.ts` automatisiert geprüft.
