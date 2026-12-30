import { existsSync } from 'node:fs'
import { defineConfig, devices } from '@playwright/test'

const useSystemChrome = !process.env.PLAYWRIGHT_USE_BUNDLED && existsSync('/usr/bin/google-chrome')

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
    command:
      'rm -f ./.data/e2e.db ./.data/e2e.db-wal ./.data/e2e.db-shm && PLAYWRIGHT=1 NUXT_APP_SECRET=luminovia-e2e-secret-key-minimum-32-chars-2027 DATABASE_PATH=./.data/e2e.db FILES_DIR=./.data/e2e-files PORT=3100 HOST=127.0.0.1 bun --bun nuxt dev --port 3100 --host 127.0.0.1',
    url: 'http://127.0.0.1:3100/api/health',
    reuseExistingServer: false,
    timeout: 120_000,
  },
})
