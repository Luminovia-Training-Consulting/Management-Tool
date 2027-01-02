# Security Policy

## Scope & License Notice

The Luminovia Management Tool 2027 is **Proprietary Source-Available ("Open Code")** software owned by **Luminovia Training & Consulting** (see [LICENSE](./LICENSE)). No authorization is granted to run, deploy, or perform active security testing against production instances or third-party data without prior written permission.

---

## Reporting a Vulnerability

If you discover a security vulnerability in this repository or in an authorized deployment, please report it privately and responsibly:

- **Email:** `security@luminovia.example`
- **Do NOT** open a public GitHub issue for security vulnerabilities.
- Include a clear description, affected file paths or endpoints, reproduction steps, and potential impact.
- We aim to acknowledge reports within **2 business days** and provide a remediation assessment within **5 business days**.

---

## Security Architecture

### 1. Authentication & Session Management

- **Password Hashing:** `Bun.password` with **Argon2id**. Hashing executes outside synchronous SQLite transactions. Passwords are never logged or returned by APIs.
- **Persistent Sealed Session Cookies (`nuxt-auth-session`):** Managed by `nuxt-auth-utils` v0.6+ and encrypted using a key derived from `NUXT_APP_SECRET` (minimum 32 characters in production). Cookies are issued with **`HttpOnly; SameSite=Lax; Secure`** (configurable only for local plain-HTTP dev via `NUXT_SESSION_COOKIE_SECURE=false`). `POST /api/auth/login` sets `Max-Age=2592000` (30 days) when `rememberMe !== false` (default) or `Max-Age=43200` (12 hours) when `rememberMe: false`, with 1-hour sliding renewal (`SLIDING_SESSION_REFRESH_MS`). The legacy `NUXT_SESSION_PASSWORD` variable is intentionally unused.
- **Live Session Verification & Revocation:** Every authenticated API call passes through `requireActor()` ([`server/utils/api.ts`](./server/utils/api.ts)) and [`server/plugins/03.auth-session.ts`](./server/plugins/03.auth-session.ts), which validate `sessionVersion`, `isActive`, and `companyIsActive` live against SQLite via `verifySessionUser()`. Deactivating a user or company, changing roles/flags, or incrementing `sessionVersion` immediately revokes previously issued cookies (`401`) and clears `nuxt-auth-session`.
- **Admin Password Preservation:** On startup, [`server/plugins/01.bootstrap.ts`](./server/plugins/01.bootstrap.ts) creates the default admin account only when missing and **preserves the existing admin password across restarts** unless `FORCE_RESET_DEFAULT_ADMIN=true` is explicitly set (or the account is inactive / demoted).
- **CSRF Origin Guard & Rate-Limiting:** Mutating cookie-authenticated requests pass through [`server/middleware/01.csrf.ts`](./server/middleware/01.csrf.ts) (enforcing `Sec-Fetch-Site` and matching `Origin` host headers), while login and public rate limits parse `X-Forwarded-For` right-to-left (`getRateLimitClientIp`) to ignore spoofed prefixes. SMTP error messages scrub plain, URL-encoded, and Base64 credentials before logging.
- **ICS Feed Isolation:** Read-only calendar feeds use per-user opaque `icsToken` values stored uniquely on `users`.

### 2. Authorization, Peer Protection & 7-Day Company Lock (RBAC)

All API endpoints validate input with Zod (`shared/schemas/*`) and delegate data access to typed DAOs (`server/dao/*.dao.ts`). Sensitive fields are stripped **server-side inside DAO mappers** — never merely hidden in the UI:

| Role                           | Scope                                                                         | Visible Financial & Internal Fields                                     | Stripped Fields                                        |
| ------------------------------ | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------ |
| `admin`                        | Full access incl. `system_settings`, dataset reset, & cascading hard deletes  | `companyPriceCents`, `lecturerFeeCents`, `marginCents`, `internalNotes` | —                                                      |
| `manager`                      | Operational management across companies, lecturers, courses, logs, & wiki     | `companyPriceCents`, `lecturerFeeCents`, `marginCents`, `internalNotes` | Settings/reset/hard deletes & admin/peer-manager edits |
| `company`                      | Own company's courses & blocked-lecturer controls                             | `companyPriceCents`                                                     | `lecturerFeeCents`, `marginCents`, `internalNotes`     |
| `lecturer` / `senior_lecturer` | Assigned courses + non-blocked published board courses + own profile/invoices | `lecturerFeeCents`                                                      | `companyPriceCents`, `marginCents`, `internalNotes`    |

- **Peer-Manager Mutation Protection:** Inside [`server/dao/users.dao.ts`](./server/dao/users.dao.ts), `manager` accounts cannot create `admin`/`manager` accounts, cannot grant/revoke the `manager` or `admin` role, and cannot modify or lock **other `manager` accounts** (`403 FORBIDDEN`). Only `admin` may manage `admin` and peer `manager` accounts.
- **Post-Publish Lock & 7-Day Company Block Lock:** Partner companies cannot edit or cancel/delete non-draft courses (`409 POST_PUBLISH_LOCKED`; urgent changes go through `/api/change-requests`), and cannot block a lecturer assigned to an active course (`BLOCK_DEADLINE_PASSED`) when fewer than **7 calendar days** remain before course start (`Europe/Berlin`).
- **Strict DAO Boundary:** Direct database imports (`server/db/client.ts`, `server/db/schema.ts`) outside `server/dao/*.dao.ts` and `server/tasks/*` are forbidden and enforced by `tests/unit/architecture.test.ts`.

### 3. Private File Storage (`/data/files`)

- Uploaded CVs, qualifications, course materials, and invoice PDFs are stored outside the public web root in `FILES_DIR` (`/data/files` in production).
- Filenames on disk use unique server-generated identifiers (`files.storedName`), decoupled from user-supplied `files.originalName`.
- Downloads are served exclusively through RBAC-checked streaming endpoints that verify ownership, role, and course/company relationship.

### 4. Concurrency & Race-Condition Protection

- SQLite runs in **WAL** mode with `PRAGMA foreign_keys = ON` and `PRAGMA busy_timeout = 5000`.
- Critical state transitions (course claiming, overlap checking, blocking enforcement, outbox job claiming) run inside synchronous `db.transaction(..., { behavior: 'immediate' })` blocks to prevent double-booking and duplicate email dispatch.

### 5. ZIP Import Hardening (`shared/utils/zip.ts`)

The pure TypeScript ZIP extractor defends against archive bombs and traversal payloads:

- **Path Traversal Prevention:** Any archive entry containing `..` is skipped/rejected. Backslashes are normalized to `/`.
- **Entry Filtering:** Directories, `__MACOSX/` metadata, dotfiles, and non-`.json` entries are ignored.
- **Compression Allowlist:** Only Stored (`0`) and Deflate (`8`) compression methods are accepted.
- **Decompression Limits:**
  - Maximum uncompressed size per `.json` entry: **10 MB** (enforced via `inflateRawSync` `maxOutputLength`).
  - Maximum total extracted archive size: **50 MB**.
- **Schema Validation:** Extracted JSON payloads are validated strictly with Zod (`importCourseItemSchema`, `executeImportRequestSchema`, capped at **500 items** per execute call).

### 6. HTTP Security Headers (Caddy Reverse Proxy)

[`Caddyfile`](./Caddyfile) terminates TLS automatically for `SITE_DOMAIN` and sets:

- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Referrer-Policy: strict-origin-when-cross-origin`

### 7. Immutable Audit Trail & Asynchronous Email Safety

- Administrative, billing, booking, blocking, and import/export actions are recorded in the append-only file log **`/data/logs/audit.jsonl`** (`actorUserId`, `actorEmail`, `actorRole`, `action`, `entityType`, `entityId`, `summary`, `details`, UTC ISO-8601 `createdAt`).
- Pending company change requests (`Änderungsanträge`) live temporarily in `/data/logs/change-requests.json` and are physically unlinked once the last pending request is resolved or removed.
- Outbound emails are queued inside the `jobs` table and delivered asynchronously via `nodemailer` (`jobs:flush` / single overlap-guarded 30s scheduler) with bounded retries (`maxAttempts = 5`, exponential backoff starting at 30s) and 180s lock leasing.

---

## Operational Hardening Checklist

- Generate a strong unique `NUXT_APP_SECRET` (`openssl rand -base64 32`) per environment.
- Replace or disable all seeded demo accounts (`Luminovia2027!`) before production launch; keep `FORCE_RESET_DEFAULT_ADMIN` unset (or `false`) in steady-state production so admin password changes survive restarts.
- Ensure `NUXT_SESSION_COOKIE_SECURE` remains enabled (`true`, default) in production behind HTTPS/Caddy.
- Rely on Hostinger-managed VM backups/snapshots for disaster recovery of `/opt/luminovia/data`.
- Keep `./data` mounted with restrictive filesystem permissions and never expose SQLite or `/data/files` directly via Caddy.
