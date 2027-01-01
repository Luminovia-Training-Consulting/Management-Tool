import { expect, test, type Page } from '@playwright/test'

const DEMO_PASSWORD = ['Luminovia', '2027!'].join('')

async function signIn(page: Page, email: string, password = DEMO_PASSWORD) {
  await page.goto('/login')
  await expect(page.getByRole('heading', { name: 'Willkommen zurück' })).toBeVisible()
  await page.getByLabel(/E-Mail-Adresse/).fill(email)
  await page.getByRole('textbox', { name: /Passwort/ }).fill(password)
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click()
  await expect(page).toHaveURL(/\/$/)
}

async function signOut(page: Page) {
  const trigger = page.getByTestId('profile-menu-trigger')
  const logoutBtn = page.getByRole('button', { name: /^(Abmelden|Sign out)$/ })
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') {
    await trigger.click()
  }
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await expect(logoutBtn).toBeVisible()
  await logoutBtn.click()
  await expect(page).toHaveURL(/\/login$/)
}

async function selectOption(page: Page, label: string | RegExp, optionText: string | RegExp) {
  await page.getByRole('combobox', { name: label }).click()
  await page.getByRole('option', { name: optionText }).click()
}

test('wave 3 operational safeguards, multi-currency, apply mode, diff logs & accounting export', async ({
  page,
}) => {
  test.setTimeout(120_000)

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

  const courseTitle = 'Wave3 USD Apply Workshop'
  let createdCourseId: string | null = null
  let clonedCourseId: string | null = null
  let createdEventId: string | null = null

  try {
    await test.step('Health, Wiki (>=12), FX rates & Topbar currency switcher', async () => {
      const healthRes = await page.request.get('/api/health')
      expect(healthRes.ok()).toBe(true)
      const health = (await healthRes.json()) as { ok: boolean }
      expect(health.ok).toBe(true)

      await signIn(page, 'admin@luminovia.de')

      const wikiRes = await page.request.get('/api/wiki')
      expect(wikiRes.ok()).toBe(true)
      const wiki = (await wikiRes.json()) as Array<{ slug: string }>
      expect(wiki.length).toBeGreaterThanOrEqual(12)
      const slugs = wiki.map((w) => w.slug)
      expect(slugs).toContain('two-sided-ledger-multi-currency')
      expect(slugs).toContain('claim-modes-skills-substitution')
      expect(slugs).toContain('blueprints-post-publish-lock-storno')

      const ratesRes = await page.request.get('/api/finance/rates')
      expect(ratesRes.ok()).toBe(true)
      const fx = (await ratesRes.json()) as {
        rates: { USD: number; AUD: number; CHF: number }
      }
      expect(fx.rates.USD).toBeGreaterThan(0)
      expect(fx.rates.AUD).toBeGreaterThan(0)
      expect(fx.rates.CHF).toBeGreaterThan(0)

      // Toggle display currency EUR -> USD -> EUR in topbar popover
      const trigger = page.getByTestId('profile-menu-trigger')
      await trigger.click()
      const currencyGroup = page.getByRole('group', { name: /Anzeigewährung|Display currency/ })
      await expect(currencyGroup).toBeVisible()
      const usdBtn = currencyGroup.getByRole('button', { name: 'USD', exact: true })
      const eurBtn = currencyGroup.getByRole('button', { name: 'EUR', exact: true })
      await usdBtn.click()
      await expect(usdBtn).toHaveAttribute('aria-pressed', 'true')
      await eurBtn.click()
      await expect(eurBtn).toHaveAttribute('aria-pressed', 'true')
      await page.keyboard.press('Escape')
    })

    await test.step('Admin creates USD apply-mode course with workday session generator', async () => {
      await page.goto('/courses')
      await expect(page.getByRole('heading', { name: 'Kurse & Vorlagen' })).toBeVisible()
      await page.getByRole('button', { name: 'Kurs anlegen' }).first().click()

      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()

      // Step 1
      await dialog.getByLabel(/Titel/).fill(courseTitle)
      await dialog.getByLabel(/Klasse \/ Kohorte/).fill('W3-OLD')
      await dialog.getByLabel(/Beschreibung/).fill('E2E Wave 3 Operational Safeguards Test')
      await dialog.getByRole('button', { name: 'Weiter', exact: true }).click()

      // Step 2: Workday generator skips Sat Apr 29, Sun Apr 30 & May 1 holiday -> 3 days
      await dialog.getByLabel('Zeitraum von').fill('2028-04-28')
      await dialog.getByLabel('Zeitraum bis').fill('2028-05-03')
      await dialog.getByRole('button', { name: 'Termine erzeugen' }).click()
      await expect(dialog.getByText(/3 Tag\(e\)|3 day\(s\)/)).toBeVisible()
      await dialog.getByRole('button', { name: 'Weiter', exact: true }).click()

      // Step 3: USD + apply mode + published
      await selectOption(page, /^Währung/, 'USD')
      await dialog.getByLabel(/Kurspreis \(Unternehmen\) \(USD\)/).fill('4500')
      await selectOption(page, /Vergabemodus/, /1-Klick-Bewerbung/)
      await selectOption(page, /^Status/, /Direkt veröffentlichen/)
      await dialog.getByRole('button', { name: 'Anlegen', exact: true }).click()
      await expect(dialog).toBeHidden()

      const listRes = await page.request.get(
        `/api/courses?search=${encodeURIComponent(courseTitle)}`,
      )
      expect(listRes.ok()).toBe(true)
      const courses = (await listRes.json()) as Array<{
        id: string
        title: string
        currency: string
        claimMode: string
        totalDays: number
      }>
      const found = courses.find((c) => c.title === courseTitle)
      expect(found).toBeDefined()
      expect(found!.currency).toBe('USD')
      expect(found!.claimMode).toBe('apply')
      expect(found!.totalDays).toBe(3)
      createdCourseId = found!.id

      await signOut(page)
    })

    await test.step('Lecturer verifies ICS popover, creates blackout event & submits 1-click application', async () => {
      await signIn(page, 'dozent@luminovia.de')

      await page.goto('/calendar')
      await page.getByRole('button', { name: 'ICS-Kalender' }).first().click()
      const icsInput = page.getByLabel(/ICS-Abo-URL|ICS subscription URL/)
      await expect(icsInput).toBeVisible()
      await expect(icsInput).toHaveValue(/\/api\/calendar\/ics\?token=/)
      await page.getByRole('button', { name: /URL kopieren|Copy URL/ }).click()
      await page.keyboard.press('Escape')

      // Create blackout event on 2028-06-05
      await page.getByRole('button', { name: '+ Eigener Termin' }).click()
      const evDialog = page.getByRole('dialog')
      await expect(evDialog).toBeVisible()
      await evDialog.getByLabel(/Titel/).fill('Wave3 Sperrzeit')
      await evDialog.getByLabel(/Startdatum/).fill('2028-06-05')
      await evDialog.getByLabel(/Enddatum/).fill('2028-06-05')
      await evDialog.getByLabel(/Sperrzeit \/ Nicht verfügbar/).check()
      await evDialog.getByRole('button', { name: /Speichern|Save/ }).click()
      await expect(evDialog).toBeHidden()

      const evRes = await page.request.get('/api/calendar/events')
      expect(evRes.ok()).toBe(true)
      const evs = (await evRes.json()) as Array<{ id: string; title: string; kind?: string }>
      const blk = evs.find((e) => e.title === 'Wave3 Sperrzeit')
      expect(blk).toBeDefined()
      createdEventId = blk!.id

      // Apply on /board (client billing must stay hidden from lecturer)
      await page.goto('/board')
      await page.getByText(courseTitle).first().click()
      const modal = page.getByRole('dialog')
      await expect(modal).toBeVisible()
      await expect(modal.getByText('Kundenrechnung')).toBeHidden()
      await modal.getByRole('button', { name: '1-Klick bewerben' }).click()
      await expect(
        modal.getByText('Deine Bewerbung liegt beim Management zur Prüfung vor.'),
      ).toBeVisible()
      await page.keyboard.press('Escape')

      await signOut(page)
    })

    await test.step('Admin approves applicant, verifies diff log, toggles billing, checks finance, accounting ZIP & archived clone', async () => {
      await signIn(page, 'admin@luminovia.de')
      expect(createdCourseId).toBeTruthy()

      await page.goto('/courses')
      await page.getByText(courseTitle).first().click()
      const modal = page.getByRole('dialog')
      await expect(modal).toBeVisible()
      await modal.getByRole('button', { name: 'Bestätigen', exact: true }).click()
      await expect(modal.getByText(/Dr\. Elena Vance/)).toBeVisible()
      await page.keyboard.press('Escape')

      // Post-publish edit triggers diff audit log
      const editRes = await page.request.put(`/api/courses/${createdCourseId}`, {
        data: { className: 'W3-NEW' },
      })
      expect(editRes.ok()).toBe(true)

      await page.goto('/logs')
      await expect(page.getByText('className:').first()).toBeVisible()
      await expect(page.getByText('W3-OLD').first()).toBeVisible()
      await expect(page.getByText('W3-NEW').first()).toBeVisible()

      // Toggle Client AR billing status via detail modal -> invoiced -> paid
      await page.goto('/courses')
      await page.getByText(courseTitle).first().click()
      const detail = page.getByRole('dialog')
      await expect(detail).toBeVisible()
      await selectOption(page, 'Kundenrechnung', 'Rechnung gestellt')
      await selectOption(page, 'Kundenrechnung', 'Bezahlt')

      // Clone and storno-archive the clone
      await detail.getByRole('button', { name: 'Duplizieren', exact: true }).click()
      await expect(page.getByText(/als Entwurf dupliziert/).first()).toBeVisible()
      await page.keyboard.press('Escape')

      const allAfterCloneRes = await page.request.get(
        `/api/courses?search=${encodeURIComponent(courseTitle)}`,
      )
      const allAfterClone = (await allAfterCloneRes.json()) as Array<{
        id: string
        status: string
      }>
      const cloneRow = allAfterClone.find((c) => c.id !== createdCourseId && c.status === 'draft')
      expect(cloneRow).toBeDefined()
      clonedCourseId = cloneRow!.id

      const archRes = await page.request.post(`/api/courses/${clonedCourseId}/archive`, {
        data: { stornoMode: 'no_fee', archived: true, reason: 'E2E cleanup archive test' },
      })
      expect(archRes.ok()).toBe(true)

      await page.getByRole('button', { name: 'Archiviert', exact: true }).click()
      await expect(page.getByText(courseTitle).first()).toBeVisible()

      // Verify /finance renders & accounting ZIP endpoint returns zip
      await page.goto('/finance')
      await expect(page.getByRole('heading', { name: /Finanzen/ })).toBeVisible()

      const acctRes = await page.request.get('/api/export/accounting?month=2028-05')
      expect(acctRes.ok()).toBe(true)
      expect(acctRes.headers()['content-type'] ?? '').toContain('application/zip')
    })
  } finally {
    // Cleanup created records and reset currency cookie cleanly
    if (createdEventId) {
      await page.request.post('/api/auth/login', {
        data: { email: 'dozent@luminovia.de', password: DEMO_PASSWORD },
      })
      await page.request.delete(`/api/calendar/events/${createdEventId}`)
      await page.request.post('/api/auth/logout')
    }
    if (clonedCourseId || createdCourseId) {
      await page.request.post('/api/auth/login', {
        data: { email: 'admin@luminovia.de', password: DEMO_PASSWORD },
      })
      if (clonedCourseId) {
        await page.request.delete(`/api/courses/${clonedCourseId}`)
      }
      if (createdCourseId) {
        await page.request.delete(`/api/courses/${createdCourseId}`)
      }
    }
    await page.context().clearCookies()
  }

  expect(consoleErrors).toEqual([])
  expect(pageErrors).toEqual([])
})
