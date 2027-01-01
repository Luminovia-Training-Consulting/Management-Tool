import { expect, test } from '@playwright/test'

test.describe('Compact storage, audit.jsonl, change-requests & template materials E2E', () => {
  test('OpenAPI exposes 100 operations, /logs shows audit.jsonl pill, and change-request resolves cleanly', async ({
    page,
  }) => {
    const openapiRes = await page.request.get('/api/openapi.json')
    expect(openapiRes.ok()).toBe(true)
    const spec = (await openapiRes.json()) as {
      paths: Record<string, Record<string, unknown>>
    }
    const opCount = Object.values(spec.paths).reduce(
      (sum, item) => sum + Object.keys(item).length,
      0,
    )
    expect(opCount).toBe(100)

    // Login as admin and check /logs shows file-backed audit.jsonl pill
    await page.goto('/login')
    await page.getByLabel(/E-Mail|Email/i).fill('admin@luminovia.de')
    await page.getByRole('textbox', { name: /Passwort|Password/i }).fill('Luminovia2027!')
    await page.getByRole('button', { name: /Anmelden|Sign in/i }).click()
    await page.waitForURL('/')

    await page.goto('/logs')
    await expect(page.getByText('/data/logs/audit.jsonl')).toBeVisible()

    // Admin fetches existing company/course context
    const coursesRes = await page.request.get('/api/courses')
    expect(coursesRes.ok()).toBe(true)
    const courses = (await coursesRes.json()) as Array<{ id: string; companyId: string }>
    expect(courses.length).toBeGreaterThan(0)

    // Sign in as company to submit a change request
    await page.request.post('/api/auth/logout')
    const compLogin = await page.request.post('/api/auth/login', {
      data: { email: 'cbw@luminovia.de', password: 'Luminovia2027!' },
    })
    expect(compLogin.ok()).toBe(true)

    const compCoursesRes = await page.request.get('/api/courses')
    expect(compCoursesRes.ok()).toBe(true)
    const compCourses = (await compCoursesRes.json()) as Array<{ id: string }>
    expect(compCourses.length).toBeGreaterThan(0)

    const createReq = await page.request.post('/api/change-requests', {
      data: {
        courseId: compCourses[0]!.id,
        requestType: 'update_course',
        reason: 'E2E Test Änderungsantrag für kompakten Workflow',
        patch: { className: 'E2E-CR' },
      },
    })
    expect(createReq.status()).toBe(201)
    const reqDto = (await createReq.json()) as { id: string }

    // Upload a template material if CBW owns a template
    const tplRes = await page.request.get('/api/templates')
    expect(tplRes.ok()).toBe(true)
    const tpls = (await tplRes.json()) as Array<{ id: string }>
    if (tpls[0]) {
      const uploadRes = await page.request.post('/api/files/upload', {
        multipart: {
          category: 'material',
          templateId: tpls[0].id,
          label: 'E2E Template Script',
          file: {
            name: 'e2e-template-script.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF'),
          },
        },
      })
      expect(uploadRes.status()).toBe(201)
      const uploaded = (await uploadRes.json()) as {
        id: string
        templateId: string | null
        storedName: string
      }
      expect(uploaded.templateId).toBe(tpls[0].id)
      expect(uploaded.storedName.startsWith('companies/')).toBe(true)
      const delFile = await page.request.delete(`/api/files/${uploaded.id}`)
      expect(delFile.ok()).toBe(true)
    }

    // Re-login as admin and resolve (reject) the test change request so queue returns clean
    await page.request.post('/api/auth/logout')
    const adminLogin = await page.request.post('/api/auth/login', {
      data: { email: 'admin@luminovia.de', password: 'Luminovia2027!' },
    })
    expect(adminLogin.ok()).toBe(true)

    const resolveRes = await page.request.post(`/api/change-requests/${reqDto.id}/resolve`, {
      data: { decision: 'reject', resolutionNote: 'E2E completed' },
    })
    expect(resolveRes.ok()).toBe(true)

    const remainingRes = await page.request.get('/api/change-requests')
    const remaining = (await remainingRes.json()) as Array<{ id: string }>
    expect(remaining.some((r) => r.id === reqDto.id)).toBe(false)

    const logsRes = await page.request.get('/api/admin/logs')
    expect(logsRes.ok()).toBe(true)
    const logsBody = (await logsRes.json()) as { logs: Array<{ action: string }> }
    expect(logsBody.logs.some((l) => l.action === 'change_request.rejected')).toBe(true)
  })

  test('courses multi-select exports selected JSON and bulk-deletes selected draft courses', async ({
    page,
  }) => {
    await page.goto('/login')
    await page.getByLabel(/E-Mail|Email/i).fill('admin@luminovia.de')
    await page.getByRole('textbox', { name: /Passwort|Password/i }).fill('Luminovia2027!')
    await page.getByRole('button', { name: /Anmelden|Sign in/i }).click()
    await page.waitForURL('/')

    const companiesRes = await page.request.get('/api/companies')
    expect(companiesRes.ok()).toBe(true)
    const companies = (await companiesRes.json()) as Array<{ id: string }>
    expect(companies.length).toBeGreaterThan(0)
    const companyId = companies[0]!.id

    const makeDraft = async (title: string) => {
      const res = await page.request.post('/api/courses', {
        data: {
          companyId,
          title,
          description: 'E2E Bulk Test Draft',
          status: 'draft',
          companyPriceCents: 150000,
          sessions: [
            {
              startDate: '2027-11-10',
              endDate: '2027-11-10',
              startTime: '09:00',
              endTime: '17:00',
              label: 'Tag 1',
            },
          ],
        },
      })
      expect(res.status()).toBe(201)
      return (await res.json()) as { id: string; courseCode: string; title: string }
    }

    const d1 = await makeDraft('E2E Bulk Draft Alpha')
    const d2 = await makeDraft('E2E Bulk Draft Beta')

    await page.goto('/courses')
    await expect(page.getByText(d1.courseCode)).toBeVisible()
    await expect(page.getByText(d2.courseCode)).toBeVisible()

    // Select both draft cards via their checkboxes
    const card1 = page.locator('article').filter({ hasText: d1.courseCode })
    const card2 = page.locator('article').filter({ hasText: d2.courseCode })
    await card1.getByRole('checkbox').click()
    await card2.getByRole('checkbox').click()

    const bulkBar = page.getByRole('region', { name: /Mehrfachauswahl Kurse|Bulk course actions/i })
    await expect(bulkBar).toBeVisible()
    await expect(bulkBar.getByText(/2 ausgewählt|2 selected/i)).toBeVisible()

    // Verify filtered JSON export endpoint returns exactly the two selected courses
    const expRes = await page.request.get(`/api/export/courses?ids=${d1.id},${d2.id}`)
    expect(expRes.ok()).toBe(true)
    const expBody = (await expRes.json()) as { items: Array<{ id: string }> }
    expect(expBody.items.map((i) => i.id).sort()).toEqual([d1.id, d2.id].sort())

    // Bulk-delete both draft courses via the bulk action bar
    await bulkBar.getByRole('button', { name: /Löschen \(2\)|Delete \(2\)/i }).click()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /Bestätigen|Confirm|Löschen|Delete/i })
      .last()
      .click()

    await expect(page.getByText(d1.courseCode)).toHaveCount(0)
    await expect(page.getByText(d2.courseCode)).toHaveCount(0)
  })
})
