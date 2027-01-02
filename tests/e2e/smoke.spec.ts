import { expect, test } from '@playwright/test'

const DEMO_PASSWORD = process.env.DEMO_PASSWORD || ['Luminovia', '2027!'].join('')

test('health endpoint reports SQLite WAL mode and Berlin timezone', async ({ request }) => {
  const healthRes = await request.get('/api/health')
  expect(healthRes.ok()).toBeTruthy()
  const health = await healthRes.json()
  expect(health.ok).toBe(true)
  expect(health.database.journalMode).toBe('wal')
  expect(health.database.foreignKeys).toBe(1)
  expect(health.timezone).toBe('Europe/Berlin')
  expect(health.version).toMatch(/^[0-9a-f]{6}$|^dev000$/)
})

test('PWA manifest and Service Worker are served with valid headers', async ({ request }) => {
  const manifestRes = await request.get('/manifest.webmanifest')
  expect(manifestRes.ok()).toBeTruthy()
  const manifest = await manifestRes.json()
  expect(manifest.name).toBe('Luminovia CMS')
  expect(manifest.display).toBe('standalone')
  expect(Array.isArray(manifest.icons)).toBe(true)
  expect(manifest.icons.length).toBeGreaterThanOrEqual(3)

  const swRes = await request.get('/sw.js')
  expect(swRes.ok()).toBeTruthy()
  expect(swRes.headers()['content-type'] ?? '').toContain('javascript')
  expect(swRes.headers()['service-worker-allowed']).toBe('/')
  expect(swRes.headers()['cache-control'] ?? '').toContain('no-store')
  const swText = await swRes.text()
  expect(swText).toContain('luminovia-pwa')
  expect(swText).toContain('SW_ACTIVATED')
  expect(swText).toContain("cache: 'no-store'")

  const loginRes = await request.get('/login')
  expect(loginRes.ok()).toBeTruthy()
  const loginCache = loginRes.headers()['cache-control'] ?? ''
  expect(loginCache).toContain('no-cache')
  expect(loginCache).toContain('no-store')
})

test('unauthenticated users redirect to login without demo quick-login cards and with theme/locale toggles', async ({
  page,
}) => {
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

  // 2027 Design System branding and login form
  await expect(page.getByText('Luminovia CMS').first()).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Willkommen zurück' })).toBeVisible()

  await expect(page.getByLabel(/E-Mail-Adresse/)).toBeVisible()
  await expect(page.getByRole('textbox', { name: /Passwort/ })).toBeVisible()
  const rememberMeCheckbox = page.getByRole('checkbox', { name: 'Angemeldet bleiben (30 Tage)' })
  await expect(rememberMeCheckbox).toBeVisible()
  await expect(rememberMeCheckbox).toBeChecked()
  await expect(page.getByRole('button', { name: 'Anmelden', exact: true })).toBeVisible()

  // Demo quick-login cards must NOT be rendered
  await expect(page.getByRole('button', { name: /Management \(Admin\)/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Dozentin \(Trainerin\)/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Unternehmen \(CBW Hamburg\)/ })).toHaveCount(0)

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

  await page.getByRole('button', { name: 'Sprache auf Deutsch wechseln' }).click()
  await expect(html).toHaveAttribute('lang', 'de')
  await expect(page.getByRole('heading', { name: 'Willkommen zurück' })).toBeVisible()

  expect(consoleErrors).toEqual([])
  expect(pageErrors).toEqual([])
})

test('invalid activation token shows German error state without JS errors', async ({ page }) => {
  const consoleErrors: string[] = []
  const pageErrors: string[] = []

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const url = msg.location().url ?? ''
      if (url.endsWith('/favicon.ico') || url.includes('/api/auth/activate')) return
      consoleErrors.push(msg.text())
    }
  })
  page.on('pageerror', (err) => {
    pageErrors.push(err.message)
  })

  await page.goto('/activate?token=invalid')
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  await expect(page.getByText(/ungültig|abgelaufen/i).first()).toBeVisible()

  expect(consoleErrors).toEqual([])
  expect(pageErrors).toEqual([])
})

test('admin settings save, dataset reset confirmation guard, and RAM invite onboarding flow', async ({
  page,
  context,
}) => {
  const healthRes = await page.request.get('/api/health')
  expect(healthRes.ok()).toBeTruthy()
  const health = await healthRes.json()
  expect(health.version).toMatch(/^[0-9a-f]{6}$|^dev000$/)

  await page.goto('/login')
  const rememberMeCheckbox = page.getByRole('checkbox', { name: 'Angemeldet bleiben (30 Tage)' })
  await expect(rememberMeCheckbox).toBeVisible()
  await expect(rememberMeCheckbox).toBeChecked()
  await page.getByLabel(/E-Mail-Adresse/).fill('info@luminovia.org')
  await page.getByRole('textbox', { name: /Passwort/ }).fill(DEMO_PASSWORD)
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click()
  await expect(page).toHaveURL(/\/$/)

  // Verify persistent HttpOnly SameSite=Lax session cookie (> 20 days expiry)
  const cookies = await context.cookies()
  const sessionCookie = cookies.find((cookie) => cookie.name === 'nuxt-auth-session')
  expect(sessionCookie).toBeDefined()
  expect(sessionCookie!.httpOnly).toBe(true)
  expect(sessionCookie!.sameSite).toBe('Lax')
  expect(sessionCookie!.expires).toBeGreaterThan(Date.now() / 1000 + 86400 * 20)

  // Verify desktop sidebar footer displays the exact 6-char commit signature and opens Update-Log
  const sidebarVersion = page
    .getByRole('complementary', { name: 'Luminovia CMS' })
    .getByTestId('sidebar-version')
  await expect(sidebarVersion).toBeVisible()
  await expect(sidebarVersion.locator('code')).toHaveText(health.version)
  await sidebarVersion.click()
  const changelogDialog = page.getByRole('dialog')
  await expect(changelogDialog.getByText('Update-Log & Neuigkeiten')).toBeVisible()
  await expect(changelogDialog.getByText('v2027.9.0').first()).toBeVisible()

  await page.route('**/api/health*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        version: 'deadbe',
        database: { journalMode: 'wal', foreignKeys: 1 },
        timezone: 'Europe/Berlin',
        timestamp: new Date().toISOString(),
      }),
    })
  })
  await changelogDialog.getByTestId('check-updates-btn').click()
  await expect(changelogDialog.getByRole('button', { name: 'Jetzt aktualisieren' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(changelogDialog).toBeHidden()
  const updateBanner = page.getByTestId('pwa-update-banner')
  await expect(updateBanner).toBeVisible()
  await expect(updateBanner).toContainText('deadbe')
  await expect(updateBanner.getByTestId('pwa-apply-update-btn')).toBeVisible()
  await page.unroute('**/api/health*')

  // Verify Topbar Notification Bell opens, renders controls, and can mark notifications read
  const bellButton = page.getByRole('button', { name: 'Benachrichtigungen' })
  await expect(bellButton).toBeVisible()
  await bellButton.click()
  const bellDialog = page.getByRole('dialog')
  await expect(bellDialog).toBeVisible()
  await expect(bellDialog.getByText('Benachrichtigungen')).toBeVisible()
  const markAllBtn = bellDialog.getByRole('button', { name: /Alle als gelesen markieren/i })
  if ((await markAllBtn.count()) > 0 && (await markAllBtn.isEnabled())) {
    await markAllBtn.click()
  }
  await page.keyboard.press('Escape')
  await expect(bellDialog).toBeHidden()

  // Verify Topbar Profile Glass Pill Popover shows Sprache / Design controls and closes with Escape
  const profileTrigger = page.getByTestId('profile-menu-trigger')
  await expect(profileTrigger).toBeVisible()
  await profileTrigger.click()
  const languageGroup = page.getByRole('group', { name: 'Sprache' })
  const themeGroup = page.getByRole('group', { name: 'Design' })
  await expect(languageGroup).toBeVisible()
  await expect(themeGroup).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(languageGroup).toBeHidden()

  // Verify PWA Install Banner appears immediately on desktop Chrome and upgrades CTA on beforeinstallprompt
  const pwaBanner = page.getByRole('region', { name: 'App installieren' })
  await expect(pwaBanner).toBeVisible()
  await expect(pwaBanner.getByText('Luminovia CMS als App installieren')).toBeVisible()
  await expect(pwaBanner.getByRole('button', { name: 'Anleitung' })).toBeVisible()

  await page.evaluate(() => {
    const evt = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
      platforms: string[]
      userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
      prompt: () => Promise<void>
    }
    evt.platforms = ['web']
    evt.userChoice = Promise.resolve({ outcome: 'dismissed', platform: 'web' })
    evt.prompt = async () => {}
    window.dispatchEvent(evt)
  })
  await expect(pwaBanner.getByRole('button', { name: 'Installieren' })).toBeVisible()
  await pwaBanner.getByRole('button', { name: 'Schließen' }).click()
  await expect(pwaBanner).toBeHidden()

  // Open /settings and save SMTP & onboarding defaults
  await page.goto('/settings')
  await expect(page).toHaveURL(/\/settings$/)
  await page.getByPlaceholder('smtp.hostinger.com').fill('smtp.example.test')
  await page.locator('form button[type="submit"]').first().click()

  // Verify dataset reset confirmation guard blocks wrong confirmation text (never execute actual reset!)
  const confirmInput = page.getByPlaceholder('RESET LUMINOVIA')
  await confirmInput.fill('WRONG CONFIRMATION')
  const resetRes = await page.request.post('/api/admin/dataset/reset', {
    data: { confirmation: 'WRONG CONFIRMATION', keepWiki: true, keepSettings: true },
  })
  expect(resetRes.status()).toBe(400)

  // Verify RAM invite onboarding flow: create user without password -> open inviteUrl -> activate & auto-login
  const inviteEmail = `invite-e2e-${Date.now()}@luminovia.test`
  const createRes = await page.request.post('/api/users', {
    data: {
      email: inviteEmail,
      name: 'E2E Invited Lecturer',
      role: 'lecturer',
      sendInvite: true,
    },
  })
  expect(createRes.status()).toBe(201)
  const created = await createRes.json()
  expect(typeof created.inviteUrl).toBe('string')
  expect(created.inviteUrl).toContain('/activate?token=')

  const inviteContext = await context.browser()!.newContext()
  const invitePage = await inviteContext.newPage()
  try {
    await invitePage.goto(created.inviteUrl)
    await expect(invitePage.locator('input[type="password"]').first()).toBeVisible()
    const pwInputs = invitePage.locator('input[type="password"]')
    await pwInputs.nth(0).fill('Invited-Secure-2027!')
    await pwInputs.nth(1).fill('Invited-Secure-2027!')
    await invitePage.locator('button[type="submit"]').click()
    await expect(invitePage).toHaveURL(/\/$/)
  } finally {
    await inviteContext.close()
    // Clean up invited user and reset SMTP host back to blank
    await page.request.delete(`/api/users/${created.id}`).catch(() => {})
    await page.request
      .put('/api/admin/settings', {
        data: {
          smtpHost: '',
          smtpPort: 587,
          smtpSecure: false,
          smtpUser: '',
          smtpFrom: 'noreply@luminovia.org',
          defaultLocale: 'de',
          defaultColorMode: 'system',
          defaultOnboardingPassword: '',
        },
      })
      .catch(() => {})
  }
})
