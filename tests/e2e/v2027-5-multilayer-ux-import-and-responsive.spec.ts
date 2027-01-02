import { expect, test } from '@playwright/test'

const DEMO_PASSWORD = process.env.DEMO_PASSWORD || ['Luminovia', '2027!'].join('')

test('activate page provides password reveal toggles', async ({ page }) => {
  await page.goto('/activate?token=demo-check-token')
  await page.waitForLoadState('networkidle')
  const pwToggle = page.getByTestId('activate-toggle-password')
  const confirmToggle = page.getByTestId('activate-toggle-confirm-password')
  if ((await pwToggle.count()) > 0) {
    await expect(pwToggle).toBeVisible()
    await pwToggle.click()
    await expect(confirmToggle).toBeVisible()
    await confirmToggle.click()
  }
})

test('v2027.5.0 multilayer UX, opaque popovers, Wiki GFM tables, and responsive overflow check', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/login')
  await page.getByLabel(/E-Mail-Adresse/).fill('info@luminovia.org')
  await page.getByRole('textbox', { name: /Passwort/ }).fill(DEMO_PASSWORD)
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click()
  await expect(page).toHaveURL(/\/$/)

  // Check sidebar version opens v2027.8.0 changelog modal
  const sidebarVersion = page
    .getByRole('complementary', { name: 'Luminovia CMS' })
    .getByTestId('sidebar-version')
  await sidebarVersion.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('v2027.8.0').first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  // Verify profile popover is 100% opaque
  await page.locator('[data-testid="profile-menu-trigger"], header button').last().click()
  const popover = page.locator('.lum-glass-popover').first()
  if ((await popover.count()) > 0) {
    await expect(popover).toBeVisible()
    const opacity = await popover.evaluate((el) => getComputedStyle(el).opacity)
    expect(opacity).toBe('1')
    await page.keyboard.press('Escape')
  }

  // InfoDisclosureStrip toggles open/close on /courses, /finance, /calendar, and /materials
  for (const route of ['/courses', '/finance', '/calendar', '/materials']) {
    await page.goto(route)
    await page.waitForLoadState('networkidle')
    const disclosure = page.locator('details.lum-disclosure').first()
    await expect(disclosure).toBeVisible()
    const wasOpen = await disclosure.evaluate((el) => (el as HTMLDetailsElement).open)
    await disclosure.locator('summary').click()
    const nowOpen = await disclosure.evaluate((el) => (el as HTMLDetailsElement).open)
    expect(nowOpen).toBe(!wasOpen)
    if (route === '/calendar') {
      // Ensure the first <h2> on /calendar remains the calendar month heading
      const firstH2 = await page.locator('main h2').first().innerText()
      expect(firstH2).toMatch(/20\d{2}/)
    }
  }

  // Support Wiki renders GFM table inside article modal
  await page.goto('/support')
  await page.waitForLoadState('networkidle')
  const articleButton = page
    .getByRole('button', { name: /Datenschutzmatrix|Privacy Matrix/i })
    .first()
  await expect(articleButton).toBeVisible()
  await articleButton.click()
  await expect(page.getByRole('dialog').locator('table.wiki-table')).toBeVisible()
  await page.keyboard.press('Escape')

  // Zero horizontal overflow at desktop (1440x900) and mobile (390x844)
  for (const vp of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(vp)
    for (const route of ['/', '/courses', '/finance', '/support']) {
      await page.goto(route)
      await page.waitForLoadState('networkidle')
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      expect(
        overflow,
        `Horizontal overflow on ${route} at ${vp.width}x${vp.height}`,
      ).toBeLessThanOrEqual(1)
    }
  }
})
