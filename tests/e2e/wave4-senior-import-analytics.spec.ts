import { expect, test } from '@playwright/test'

const DEMO_PASSWORD = ['Luminovia', '2027!'].join('')

test('wave 4 senior import report, executive finance insights, directory & materials KPI tiles', async ({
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
  page.on('pageerror', (err) => pageErrors.push(err.message))

  const importedIds: string[] = []
  try {
    await page.goto('/login')
    await page.getByLabel(/E-Mail-Adresse/).fill('admin@luminovia.de')
    await page.getByRole('textbox', { name: /Passwort/ }).fill(DEMO_PASSWORD)
    await page.getByRole('button', { name: 'Anmelden', exact: true }).click()
    await expect(page).toHaveURL(/\/$/)

    // Finance Executive Insights
    await page.goto('/finance')
    await expect(page.getByRole('heading', { name: /Kennzahlen & Quartalsverlauf/ })).toBeVisible()
    await expect(page.getByRole('progressbar').first()).toBeVisible()

    // Directory & Materials top KPI tiles
    await page.goto('/directory')
    await expect(page.getByText('Dozenten & Senior')).toBeVisible()
    await page.goto('/materials')
    await expect(page.getByRole('heading', { name: 'Unterlagen & Skripte' })).toBeVisible()

    // Smart Course Import report panel & JSON report button
    await page.goto('/import-export')
    await page.getByRole('button', { name: /Beispiel-JSON laden/ }).click()
    await page.getByRole('button', { name: 'Weiter', exact: true }).click()
    await page.getByRole('button', { name: 'Weiter', exact: true }).click()
    const [execRes] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes('/api/import/execute') && r.request().method() === 'POST',
      ),
      page.getByRole('button', { name: /Import jetzt ausführen/ }).click(),
    ])
    expect(execRes.ok()).toBe(true)
    const body = (await execRes.json()) as {
      courses?: Array<{ id: string }>
      report?: { entity: string; summary: { imported: number } }
    }
    for (const c of body.courses ?? []) importedIds.push(c.id)
    expect(body.report?.entity).toBe('import_report')
    expect(body.report?.summary.imported).toBeGreaterThanOrEqual(1)
    await expect(
      page.getByRole('button', { name: /Import-Bericht als JSON herunterladen/ }),
    ).toBeVisible()

    expect(pageErrors).toEqual([])
    expect(consoleErrors).toEqual([])
  } finally {
    for (const id of importedIds) {
      await page.request.delete(`/api/courses/${id}`).catch(() => {})
    }
  }
})
