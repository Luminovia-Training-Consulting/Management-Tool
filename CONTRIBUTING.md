# Contributing Guide

> **Source-Available Notice:** This repository is **Proprietary Source-Available ("Open Code")** software — it is **NOT** Open Source. External contributions require **prior written authorization** from **Luminovia Training & Consulting**. Submitting an issue, patch, or pull request does **not** grant you any license, usage, deployment, or ownership rights under [LICENSE](./LICENSE).

This guide governs **internal and explicitly authorized contributors** working on the Luminovia Management Tool 2027.

---

## 1. Prerequisites & Setup

- **Bun >= 1.3** (do not introduce npm/yarn/pnpm lockfiles, Vitest, Prisma, or external database servers).
- **Environment setup:**

```bash
bash scripts/env-setup.sh
cp .env.example .env
# Generate a local NUXT_APP_SECRET (min. 32 chars in production):
openssl rand -base64 32
bun run dev
```

Never commit `.env`, `.data/`, `data/`, real user documents, or real credentials.

---

## 2. Branch & Pull Request Workflow

1. Create a focused branch from `main` (e.g., `feat/<topic>`, `fix/<topic>`, `docs/<topic>`).
2. Keep changes strictly scoped to the task; preserve unrelated comments and existing behavior.
3. For database schema changes (`server/db/schema.ts`), also update Drizzle `relations(...)` when adding foreign keys; schema changes sync declaratively on startup via `syncDatabaseSchema` (`pushSQLiteSchema`) — do **not** commit `.sql` migration files.
4. Write `bun test` integration tests against an in-memory or temporary SQLite database for every new DAO method.
5. Open a pull request against `main` summarizing what changed, why, and how it was verified.
6. Ensure all GitHub Actions CI checks pass before merging.

---

## 3. Architectural Rules (Required)

Every change must comply with [AGENTS.md](./AGENTS.md):

1. **Bun Runtime Only:** Run dev, build, and unit tests via Bun.
2. **Strict DAO Boundary:** Only `server/dao/*.dao.ts` and `server/tasks/*` may import `server/db/client.ts` or `server/db/schema.ts`. Verified automatically by `tests/unit/architecture.test.ts`.
3. **Synchronous SQLite Transactions:** Never use `async`/`await` inside `db.transaction((tx) => { ... }, { behavior: 'immediate' })`. Hash passwords (`Bun.password`) and write files outside transactions.
4. **5-Role + Dual-Role Privacy Matrix:** Enforce field stripping inside DAO mappers across `admin`, `manager`, `company`, `lecturer`, `senior_lecturer`, and dual-role management lecturers (`isLecturer: true`). `company` strips `lecturerFeeCents`, `marginCents`, `internalNotes`, `applicants`, `payoutSplits`; `lecturer` & `senior_lecturer` strip `companyPriceCents`, `marginCents`, `internalNotes`, `clientBillingStatus`, `applicants`, and full `payoutSplits`.
5. **Money & Dates:** Currency values are integer cents (`145000` = €1,450.00). Calendar dates are `YYYY-MM-DD` in `Europe/Berlin`. Timestamps are UTC ISO-8601 strings.
6. **Outbox Emails Only:** Never `await` SMTP calls inside HTTP mutations. Enqueue rows in `jobs` inside the database transaction and let the scheduler / `jobs:flush` deliver asynchronously.
7. **3-Tier Light Atomic UI:** Use `@nuxt/ui` v4 primitives directly as Atoms. Place small domain wrappers in `app/components/molecules/` and business widgets in `app/components/organisms/`. Follow [docs/design-system-2027.md](./docs/design-system-2027.md).
8. **Code Hygiene & Bilingual Copy:** Keep UI labels and wiki content bilingual (DE/EN) via `shared/i18n/messages.ts`.
9. **Zero Migrations & Zero Legacy Code:** Never introduce `.sql` migration files, compatibility shims, or legacy fallbacks. Delete superseded code immediately and recode directly to the latest specification.

---

## 4. Mandatory Quality Gates (CI Parity)

Before opening or updating a pull request, run the exact sequence enforced by [`.github/workflows/ci.yml`](./.github/workflows/ci.yml):

```bash
bun install --frozen-lockfile
bun --bun nuxt prepare
bun run fmt:check
bun run lint
bun run typecheck
bun test
bun run build
PLAYWRIGHT_USE_BUNDLED=1 bun run test:e2e
```

If formatting fails, run `bun run fmt`. If lint finds auto-fixable issues, run `bun run lint:fix` and inspect the diff.

---

## 5. License Reminder

All authorized contributions are subject to your written agreement with **Luminovia Training & Consulting** and remain governed by the proprietary **All Rights Reserved** terms in [LICENSE](./LICENSE).
