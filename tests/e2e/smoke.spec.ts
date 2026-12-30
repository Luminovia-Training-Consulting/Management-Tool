import { expect, test } from '@playwright/test'

test('health endpoint reports SQLite WAL mode and Berlin timezone', async ({ request }) => {
  const healthRes = await request.get('/api/health')
  expect(healthRes.ok()).toBeTruthy()
  const health = await healthRes.json()
  expect(health.ok).toBe(true)
  expect(health.database.journalMode).toBe('wal')
  expect(health.database.foreignKeys).toBe(1)
  expect(health.timezone).toBe('Europe/Berlin')
})

test('PWA manifest and Service Worker are served with valid headers', async ({ request }) => {
  const manifestRes = await request.get('/manifest.webmanifest')
  expect(manifestRes.ok()).toBeTruthy()
  const manifest = await manifestRes.json()
  expect(manifest.display).toBe('standalone')
  expect(Array.isArray(manifest.icons)).toBe(true)
  expect(manifest.icons.length).toBeGreaterThanOrEqual(3)

  const swRes = await request.get('/sw.js')
  expect(swRes.ok()).toBeTruthy()
  expect(swRes.headers()['content-type'] ?? '').toContain('javascript')
  expect(swRes.headers()['service-worker-allowed']).toBe('/')
  const swText = await swRes.text()
  expect(swText).toContain('luminovia-pwa')
})

test('unauthenticated users redirect to login with theme and locale toggles', async ({ page }) => {
  const consoleErrors: string[] = []
  const pageErrors: string[] = []

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const url = msg.location().url ?? ''
      if (url.endsWith('/favicon.ico')) return
      consoleErrors.push(msg.text())
    }
  })
  page.on('pageerror', (err) => {
    pageErrors.push(err.message)
  })

  await page.goto('/')
  await expect(page).toHaveURL(/\/login$/)

  // 2027 Design System branding, login form, and demo quick-login cards
  await expect(page.getByText('Luminovia', { exact: true })).toBeVisible()
  await expect(page.getByText('Luminovia Portal 2027')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Willkommen zurück' })).toBeVisible()

  await expect(page.getByLabel(/E-Mail-Adresse/)).toBeVisible()
  await expect(page.getByLabel(/Passwort/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Anmelden', exact: true })).toBeVisible()

  await expect(page.getByRole('button', { name: /Management \(Admin\)/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Dozentin \(Trainerin\)/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Unternehmen \(CBW Hamburg\)/ })).toBeVisible()

  // Toggle Light <-> Dark mode (html.dark class)
  const html = page.locator('html')
  await expect(html).not.toHaveClass(/\bdark\b/)
  await page.getByRole('button', { name: 'Dunkel', exact: true }).click()
  await expect(html).toHaveClass(/\bdark\b/)
  await page.getByRole('button', { name: 'Hell', exact: true }).click()
  await expect(html).not.toHaveClass(/\bdark\b/)

  // Toggle DE <-> EN locale and verify UI copy updates
  await expect(html).toHaveAttribute('lang', 'de')
  await page.getByRole('button', { name: 'Switch language to English' }).click()
  await expect(html).toHaveAttribute('lang', 'en')
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
  await expect(page.getByLabel(/Email address/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /Lecturer \(Trainer\)/ })).toBeVisible()

  await page.getByRole('button', { name: 'Sprache auf Deutsch wechseln' }).click()
  await expect(html).toHaveAttribute('lang', 'de')
  await expect(page.getByRole('heading', { name: 'Willkommen zurück' })).toBeVisible()

  expect(consoleErrors).toEqual([])
  expect(pageErrors).toEqual([])
})
