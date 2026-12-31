import { existsSync } from 'node:fs'
import { defineConfig, devices } from '@playwright/test'

const useSystemChrome = !process.env.PLAYWRIGHT_USE_BUNDLED && existsSync('/usr/bin/google-chrome')
const useBuiltServer =
  process.env.PLAYWRIGHT_DEV !== '1' && existsSync('./.output/server/index.mjs')

const serverEnv =
  'PLAYWRIGHT=1 DEMO_PASSWORD=Luminovia2027! DEFAULT_ADMIN_PASSWORD=Luminovia2027! NUXT_SESSION_COOKIE_SECURE=false NUXT_APP_SECRET=luminovia-e2e-secret-key-minimum-32-chars-2027 DATABASE_PATH=./.data/e2e.db FILES_DIR=./.data/e2e-files APP_URL=http://127.0.0.1:3100 PORT=3100 HOST=127.0.0.1'

const seedCommand = `${serverEnv} bun tests/fixtures/e2e-seed.ts`

const cleanCmd =
  'rm -rf ./.data/e2e.db ./.data/e2e.db-wal ./.data/e2e.db-shm ./.data/logs ./.data/e2e-files'

const webCommand = useBuiltServer
  ? `${cleanCmd} && ${seedCommand} && ${serverEnv} bun .output/server/index.mjs`
  : `${cleanCmd} && ${seedCommand} && ${serverEnv} bun --bun nuxt dev --port 3100 --host 127.0.0.1`

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  expect: {
    timeout: 15_000,
  },
  use: {
    baseURL: 'http://127.0.0.1:3100',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        ...(useSystemChrome ? { channel: 'chrome' } : {}),
      },
    },
  ],
  webServer: {
    command: webCommand,
    url: 'http://127.0.0.1:3100/api/health',
    reuseExistingServer: false,
    timeout: 120_000,
  },
})
