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
- **Sealed Session Cookies:** Managed by `nuxt-auth-utils` v0.6+ and encrypted using a key derived from `NUXT_APP_SECRET` (minimum 32 characters in production). The legacy `NUXT_SESSION_PASSWORD` variable is intentionally unused.
- **Session Revocation:** Every user record carries `sessionVersion` and `isActive`. Incrementing `sessionVersion` or disabling a user invalidates previously issued cookies on verification.
- **ICS Feed Isolation:** Read-only calendar feeds use per-user opaque `icsToken` values stored uniquely on `users`.

### 2. Authorization & Role-Based Margin Privacy (RBAC)

All API endpoints validate input with Zod (`shared/schemas/*`) and delegate data access to typed DAOs (`server/dao/*.dao.ts`). Sensitive fields are stripped **server-side inside DAO mappers** — never merely hidden in the UI:

| Role       | Scope                                                                         | Visible Financial & Internal Fields                                     | Stripped Fields                                     |
| ---------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------- |
| `admin`    | All companies, lecturers, courses, logs                                       | `companyPriceCents`, `lecturerFeeCents`, `marginCents`, `internalNotes` | —                                                   |
| `company`  | Own company's courses & blocked-lecturer controls                             | `companyPriceCents`                                                     | `lecturerFeeCents`, `marginCents`, `internalNotes`  |
| `lecturer` | Assigned courses + non-blocked published board courses + own profile/invoices | `lecturerFeeCents`                                                      | `companyPriceCents`, `marginCents`, `internalNotes` |

Direct database imports (`server/db/client.ts`, `server/db/schema.ts`) outside `server/dao/*.dao.ts` and `server/tasks/*` are forbidden and enforced by `tests/unit/architecture.test.ts`.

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

- Administrative, billing, booking, blocking, and import/export actions are recorded in `audit_logs` (`actorUserId`, `actorEmail`, `actorRole`, `action`, `entityType`, `entityId`, `summary`, `detailsJson`, UTC ISO-8601 `createdAt`).
- Outbound emails are queued inside the `jobs` table and delivered asynchronously via `nodemailer` (`jobs:flush` / 30s scheduler) with bounded retries (`maxAttempts = 5`, exponential backoff starting at 30s) and 60s lock leasing.

---

## Operational Hardening Checklist

- Generate a strong unique `NUXT_APP_SECRET` (`openssl rand -base64 32`) per environment.
- Replace or disable all seeded demo accounts (`Luminovia2027!`) before production launch.
- Rely on Hostinger-managed VM backups/snapshots for disaster recovery of `/opt/luminovia/data`.
- Keep `./data` mounted with restrictive filesystem permissions and never expose SQLite or `/data/files` directly via Caddy.
