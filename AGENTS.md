# AGENTS.md — Architectural Invariants

> **License:** Proprietary Source-Available (`UNLICENSED`, Open Code — no usage rights granted). See [LICENSE](./LICENSE).

1. **Runtime & Dev:** Run everything via Bun (`bun --bun nuxt dev`, `bun test`). Do not add Vitest, Prisma, or external database containers.
2. **Strict DAO Boundary:** Database imports (`server/db/client.ts` and `schema.ts`) are permitted ONLY inside `server/dao/*.dao.ts` and `server/tasks/*`. API routes in `server/api/*` call typed DAO methods and Zod validators from `shared/schemas/`. Use Drizzle ORM (`0 Raw SQL` in application DAOs).
3. **Synchronous SQLite Transactions:** `bun:sqlite` transactions are synchronous. Do not place `async`/`await` callbacks inside `db.transaction((tx) => { ... }, { behavior: 'immediate' })`. Perform password hashing or file writes outside the transaction block.
4. **3-Role Margin & Privacy Matrix:** Enforce stripping strictly inside DAO mappers:
   - `admin`: sees all courses and fields (`companyPriceCents`, `lecturerFeeCents`, `marginCents`, `internalNotes`).
   - `company`: sees own courses + `companyPriceCents`; MUST strip `lecturerFeeCents`, `marginCents`, and `internalNotes`.
   - `lecturer`: sees assigned & non-blocked published courses + `lecturerFeeCents`; MUST strip `companyPriceCents`, `marginCents`, and `internalNotes`.
5. **Money & Dates:** Store all currency amounts as integer cents (`145000` = €1,450.00). Store calendar dates as `YYYY-MM-DD` in `Europe/Berlin` and timestamps as UTC ISO-8601 strings.
6. **Outbox Emails Only:** Do not `await` SMTP calls directly inside user-facing HTTP mutations. Insert a row into the `jobs` table inside the database transaction and let `jobs:flush` / the 30s scheduler deliver it asynchronously.
7. **3-Tier Light Atomic UI:** Use `@nuxt/ui` v4 primitives directly as Atoms. Place small domain wrappers in `app/components/molecules/` and business widgets in `app/components/organisms/`.
8. **Code Hygiene:** Format with `oxfmt` and lint with `oxlint`. Write `bun test` integration tests against an in-memory or temp-file SQLite instance for every new DAO method.

## References

- REST API reference & OpenAPI spec (`/api/openapi.json`): [docs/api.md](./docs/api.md)
- System architecture & ER diagram: [docs/architecture.md](./docs/architecture.md)
- Operational workflows & deadlines: [docs/workflows.md](./docs/workflows.md)
- `luminovia.v1` JSON & ZIP schemas: [docs/json-schemas.md](./docs/json-schemas.md)
- 2027 Design System & layout archetypes: [docs/design-system-2027.md](./docs/design-system-2027.md)
- Security & disclosure: [SECURITY.md](./SECURITY.md)
- Authorized contributions & CI gates: [CONTRIBUTING.md](./CONTRIBUTING.md)
