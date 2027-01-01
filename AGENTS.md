# AGENTS.md — Architectural Invariants

> **License:** Proprietary Source-Available (`UNLICENSED`, Open Code — no usage rights granted). See [LICENSE](./LICENSE).

1. **Runtime & Dev:** Run everything via Bun (`bun --bun nuxt dev`, `bun test`). Do not add Vitest, Prisma, or external database containers.
2. **Strict DAO Boundary & Eloquent-Style ORM:** Database imports (`server/db/client.ts` and `schema.ts`) are permitted ONLY inside `server/dao/*.dao.ts` and `server/tasks/*`. API routes in `server/api/*` call typed DAO methods and Zod validators from `shared/schemas/`. Use Drizzle ORM relational queries (`relations(...)` + `db.query.*`) and declarative schema sync (`syncDatabaseSchema` via `pushSQLiteSchema`) — `0` `.sql` migration files and `0` raw `sql` template tags in application DAOs.
3. **Synchronous SQLite Transactions:** `bun:sqlite` transactions are synchronous. Do not place `async`/`await` callbacks inside `db.transaction((tx) => { ... }, { behavior: 'immediate' })`. Perform password hashing or file writes outside the transaction block.
4. **5-Role (`admin`/`manager`/`company`/`lecturer`/`senior_lecturer`) + Dual-Role Margin & Privacy Matrix:** Enforce stripping strictly inside DAO mappers across the primary roles plus dual-role management lecturers (`isLecturer: true`):
   - `admin` & `manager`: see all courses and fields (`companyPriceCents`, `lecturerFeeCents`, `seniorLecturerPayoutValue`, `marginCents`, `platformSharePercent`, `internalNotes`); only `admin` may modify `system_settings`, execute dataset resets, or perform cascading hard deletes of users/companies/invoices/tickets/wiki/jobs. Dual-role `admin`/`manager` accounts with `isLecturer: true` can also claim/teach courses (defaulting to `0 €` fee / `100 %` platform share).
   - `company`: sees own courses + `companyPriceCents`; MUST strip `lecturerFeeCents`, `seniorLecturerPayoutValue`, `marginCents`, `platformSharePercent`, `defaultLecturerPayout*`, and `internalNotes`.
   - `lecturer` & `senior_lecturer`: see assigned & non-blocked published courses + own `lecturerFeeCents` (requires `canBookCourses: true` before claiming; payout precedence: course override → dual-role `0 €` → company default rule → lecturer profile / role default `50%` vs `62.5%`); MUST strip `companyPriceCents`, `marginCents`, `platformSharePercent`, and `internalNotes`.
5. **Money & Dates:** Store all currency amounts as integer cents (`145000` = €1,450.00). Store calendar dates as `YYYY-MM-DD` in `Europe/Berlin` and timestamps as UTC ISO-8601 strings.
6. **Outbox Emails Only:** Do not `await` SMTP calls directly inside user-facing HTTP mutations. Insert a row into the `jobs` table inside the database transaction and let `jobs:flush` / the 30s scheduler deliver it asynchronously.
7. **3-Tier Light Atomic UI:** Use `@nuxt/ui` v4 primitives directly as Atoms. Place small domain wrappers in `app/components/molecules/` and business widgets in `app/components/organisms/`.
8. **Code Hygiene:** Format with `oxfmt` and lint with `oxlint`. Write `bun test` integration tests against an in-memory or temp-file SQLite instance for every new DAO method.
9. **Zero Migrations, Zero Legacy & Compact TypeScript Architecture:** Keep the declarative Drizzle schema lean (`<= 30` tables, currently `18`); `syncDatabaseSchema` aligns SQLite to the latest `server/db/schema.ts` + `relations(...)` and drops retired tables automatically (`0` `.sql` migration files, `0` raw `sql` tags in DAOs). Audit trails live in append-only `/data/logs/audit.jsonl`, pending company change requests (`Änderungsanträge`) in `/data/logs/change-requests.json` (auto-removed once resolved), physical files under `/data/files/lecturers/<id>/<category>/`, and default Wiki content in importable `shared/data/default-wiki.luminovia.v1.json`. Support strictly the modern `luminovia.v1` JSON & ZIP format with zero legacy adapters. Write 100% TypeScript (`0` `.js`/`.mjs`/`.cjs` source files), avoid monolithic God files (`<= 960` lines), delete superseded code immediately, and rely on Hostinger for VM backups rather than repo backup scripts.

## References

- REST API reference & OpenAPI spec (`/api/openapi.json`): [docs/api.md](./docs/api.md)
- System architecture & ER diagram: [docs/architecture.md](./docs/architecture.md)
- Operational workflows & deadlines: [docs/workflows.md](./docs/workflows.md)
- `luminovia.v1` JSON & ZIP schemas: [docs/json-schemas.md](./docs/json-schemas.md)
- 2027 Design System & layout archetypes: [docs/design-system-2027.md](./docs/design-system-2027.md)
- Security & disclosure: [SECURITY.md](./SECURITY.md)
- Authorized contributions & CI gates: [CONTRIBUTING.md](./CONTRIBUTING.md)
