import { existsSync } from 'node:fs'
import { defineConfig, devices } from '@playwright/test'

const useSystemChrome = !process.env.PLAYWRIGHT_USE_BUNDLED && existsSync('/usr/bin/google-chrome')

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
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
      'PLAYWRIGHT=1 DATABASE_PATH=./.data/e2e.db PORT=3100 HOST=127.0.0.1 bun --bun nuxt dev --port 3100 --host 127.0.0.1',
    url: 'http://127.0.0.1:3100/api/health',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
})
