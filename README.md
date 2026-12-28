# Luminovia Management Tool

Full-stack single-VPS management application built on Nuxt 4, Bun, SQLite (`bun:sqlite` in WAL mode), Drizzle ORM, `@nuxt/ui` v4, Tailwind CSS v4, Zod, `nuxt-auth-utils`, `nodemailer`, `date-fns` (`@date-fns/tz`), `ical-generator`, Oxc (`oxlint`/`oxfmt`), `bun test`, and Playwright.

See [AGENTS.md](./AGENTS.md) for the architectural invariants enforced across the codebase.

## Quick Start

```bash
bash scripts/env-setup.sh
cp .env.example .env
# Generate NUXT_APP_SECRET with: openssl rand -base64 32
bun run dev
```

## Scripts

| Command                             | Description                                                              |
| ----------------------------------- | ------------------------------------------------------------------------ |
| `bun run dev`                       | Start Nuxt 4 dev server on Bun (`bun --bun nuxt dev`)                    |
| `bun run build`                     | Build production bundle (`.output/server/index.mjs`, Nitro `bun` preset) |
| `bun run preview`                   | Run built server (`bun .output/server/index.mjs`)                        |
| `bun run typecheck`                 | Run TypeScript typechecking (`bun --bun nuxt typecheck`)                 |
| `bun run lint`                      | Lint TS/JS/Vue files with `oxlint`                                       |
| `bun run fmt` / `bun run fmt:check` | Format / check formatting with `oxfmt`                                   |
| `bun test`                          | Run SQLite unit/DAO/architecture tests under `tests/unit/`               |
| `bun run test:e2e`                  | Run Playwright E2E tests under `tests/e2e/`                              |
| `bun run db:generate`               | Generate Drizzle SQLite migrations into `drizzle/`                       |
| `bun run db:migrate`                | Apply Drizzle migrations                                                 |

## Important Environment Note (`nuxt-auth-utils` v0.6+)

Session cookies are encrypted with a key derived from `NUXT_APP_SECRET` (minimum 32 characters in production). Do **not** set `NUXT_SESSION_PASSWORD` (removed in `nuxt-auth-utils` v0.6).

## Production Deployment (Docker Compose + Caddy + Backup)

```bash
cp .env.example .env
# Configure NUXT_APP_SECRET, SITE_DOMAIN, and SMTP_* variables
docker compose up -d --build
```

Nightly backups use SQLite `VACUUM INTO` plus encrypted `restic` snapshots:

```bash
RESTIC_REPOSITORY=... RESTIC_PASSWORD=... ./scripts/backup.sh
```
