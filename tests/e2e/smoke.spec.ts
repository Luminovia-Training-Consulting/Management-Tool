import { expect, test } from '@playwright/test'

test('health endpoint and baseline dashboard render SQLite WAL status', async ({
  page,
  request,
}) => {
  const healthRes = await request.get('/api/health')
  expect(healthRes.ok()).toBeTruthy()
  const health = await healthRes.json()
  expect(health.ok).toBe(true)
  expect(health.database.journalMode).toBe('wal')
  expect(health.database.foreignKeys).toBe(1)
  expect(health.timezone).toBe('Europe/Berlin')

  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Luminovia Management Tool' })).toBeVisible()
  await expect(page.getByText(/SQLite \d+\.\d+\.\d+ \(WAL\)/)).toBeVisible()
})
