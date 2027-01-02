import { expect, test } from '@playwright/test'

const DEMO_PASSWORD = process.env.DEMO_PASSWORD || ['Luminovia', '2027!'].join('')

function futureYmd(daysAhead: number): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() + daysAhead)
  return d.toISOString().slice(0, 10)
}

test('v2027.4 multi-role RBAC margin stripping, post-publish change request, material preview & mobile smoke', async ({
  browser,
}) => {
  test.setTimeout(120_000)
  const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  const testPassword = `Audit!${suffix}9`

  const adminCtx = await browser.newContext()
  const adminPage = await adminCtx.newPage()

  let createdCompanyId: string | null = null
  let createdCompanyUserId: string | null = null
  let createdSeniorId: string | null = null
  let createdManagerId: string | null = null
  let createdCourseId: string | null = null
  let uploadedFileId: string | null = null

  try {
    // 1. Sign in as Admin
    await adminPage.goto('/login')
    await expect(adminPage.getByText('Luminovia CMS').first()).toBeVisible()
    await adminPage.getByLabel(/E-Mail-Adresse/).fill('admin@luminovia.de')
    await adminPage.getByRole('textbox', { name: /Passwort/ }).fill(DEMO_PASSWORD)
    await adminPage.getByRole('button', { name: 'Anmelden', exact: true }).click()
    await expect(adminPage).toHaveURL(/\/$/)

    // 2. Provision ephemeral company, company user, senior lecturer, manager & published course
    const compRes = await adminPage.request.post('/api/companies', {
      data: {
        code: `AUD${suffix.slice(0, 4).toUpperCase()}`,
        name: `Audit Firma ${suffix}`,
        contactPerson: 'Audit Kontakt',
        contactEmail: `contact-${suffix}@audit.example`,
        phone: '+49 40 123456',
      },
    })
    expect(compRes.ok()).toBe(true)
    const company = (await compRes.json()) as { id: string }
    createdCompanyId = company.id

    const compUserEmail = `company-${suffix}@audit.example`
    const compUserRes = await adminPage.request.post('/api/users', {
      data: {
        email: compUserEmail,
        name: `Company User ${suffix}`,
        role: 'company',
        companyId: company.id,
        password: testPassword,
        sendInvite: false,
      },
    })
    expect(compUserRes.ok()).toBe(true)
    createdCompanyUserId = ((await compUserRes.json()) as { id: string }).id

    const seniorEmail = `senior-${suffix}@audit.example`
    const seniorRes = await adminPage.request.post('/api/users', {
      data: {
        email: seniorEmail,
        name: `Senior Dozent ${suffix}`,
        role: 'senior_lecturer',
        canBookCourses: true,
        password: testPassword,
        sendInvite: false,
      },
    })
    expect(seniorRes.ok()).toBe(true)
    createdSeniorId = ((await seniorRes.json()) as { id: string }).id

    const managerEmail = `manager-${suffix}@audit.example`
    const mgrRes = await adminPage.request.post('/api/users', {
      data: {
        email: managerEmail,
        name: `Manager ${suffix}`,
        role: 'manager',
        password: testPassword,
        sendInvite: false,
      },
    })
    expect(mgrRes.ok()).toBe(true)
    createdManagerId = ((await mgrRes.json()) as { id: string }).id

    const start = futureYmd(25)
    const end = futureYmd(26)
    const courseRes = await adminPage.request.post('/api/courses', {
      data: {
        companyId: company.id,
        title: `Audit Kurs ${suffix}`,
        description: 'E2E RBAC und Change-Request-Prüfung.',
        companyPriceCents: 400000,
        currency: 'EUR',
        claimMode: 'instant',
        status: 'published',
        sessions: [{ startDate: start, endDate: end, startTime: '09:00', endTime: '17:00' }],
      },
    })
    expect(courseRes.ok()).toBe(true)
    const course = (await courseRes.json()) as { id: string; courseCode: string }
    createdCourseId = course.id

    // 3. Company RBAC & margin stripping + post-publish lock & change request
    const companyCtx = await browser.newContext()
    const companyPage = await companyCtx.newPage()
    try {
      await companyPage.goto('/login')
      await companyPage.getByLabel(/E-Mail-Adresse/).fill(compUserEmail)
      await companyPage.getByRole('textbox', { name: /Passwort/ }).fill(testPassword)
      await companyPage.getByRole('button', { name: 'Anmelden', exact: true }).click()
      await expect(companyPage).toHaveURL(/\/$/)

      const companyCourseRes = await companyPage.request.get(`/api/courses/${course.id}`)
      expect(companyCourseRes.ok()).toBe(true)
      const companyCourse = (await companyCourseRes.json()) as Record<string, unknown>
      expect(companyCourse.companyPriceCents).toBe(400000)
      expect(companyCourse.lecturerFeeCents).toBeUndefined()
      expect(companyCourse.marginCents).toBeUndefined()
      expect(companyCourse.platformSharePercent).toBeUndefined()
      expect(companyCourse.internalNotes).toBeUndefined()

      // Direct edit of published course is locked (409 POST_PUBLISH_LOCKED)
      const lockRes = await companyPage.request.put(`/api/courses/${course.id}`, {
        data: { title: 'Unerlaubte Direktänderung' },
      })
      expect(lockRes.status()).toBe(409)

      // Submitting a change request succeeds
      const crRes = await companyPage.request.post('/api/change-requests', {
        data: {
          courseId: course.id,
          requestType: 'update_course',
          reason: 'Terminwunsch angepasst für E2E-Test.',
          patch: { title: `Audit Kurs Update ${suffix}` },
        },
      })
      expect(crRes.ok()).toBe(true)
    } finally {
      await companyCtx.close()
    }

    // 4. Senior Lecturer RBAC, claim, material upload -> preview HTTP 200 -> delete
    const seniorCtx = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const seniorPage = await seniorCtx.newPage()
    try {
      await seniorPage.goto('/login')
      await expect(seniorPage.getByText('Luminovia CMS').first()).toBeVisible()
      await seniorPage.getByLabel(/E-Mail-Adresse/).fill(seniorEmail)
      await seniorPage.getByRole('textbox', { name: /Passwort/ }).fill(testPassword)
      await seniorPage.getByRole('button', { name: 'Anmelden', exact: true }).click()
      await expect(seniorPage).toHaveURL(/\/$/)

      // Verify no horizontal overflow on mobile 390x844
      const overflow = await seniorPage.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      expect(overflow).toBeLessThanOrEqual(2)

      // Margin protection on published course
      const lecCourseRes = await seniorPage.request.get(`/api/courses/${course.id}`)
      expect(lecCourseRes.ok()).toBe(true)
      const lecCourse = (await lecCourseRes.json()) as Record<string, unknown>
      expect(lecCourse.companyPriceCents).toBeUndefined()
      expect(lecCourse.marginCents).toBeUndefined()
      expect(lecCourse.platformSharePercent).toBeUndefined()
      expect(lecCourse.internalNotes).toBeUndefined()
      expect(typeof lecCourse.lecturerFeeCents).toBe('number')

      // Claim course
      const claimRes = await seniorPage.request.post(`/api/courses/${course.id}/claim`, {
        data: { confirmTerms: true },
      })
      expect(claimRes.ok()).toBe(true)

      // Upload PDF material -> inline preview HTTP 200 -> delete
      const fakePdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n')
      const upRes = await seniorPage.request.post('/api/files/upload', {
        multipart: {
          file: { name: `audit-${suffix}.pdf`, mimeType: 'application/pdf', buffer: fakePdf },
          category: 'material',
          label: `Skript ${suffix}`,
          courseId: course.id,
        },
      })
      expect(upRes.ok()).toBe(true)
      const uploaded = (await upRes.json()) as { id: string }
      uploadedFileId = uploaded.id

      const previewRes = await seniorPage.request.get(`/api/files/${uploaded.id}?inline=1`)
      expect(previewRes.status()).toBe(200)
      expect(previewRes.headers()['content-type'] ?? '').toContain('application/pdf')

      const delFileRes = await seniorPage.request.delete(`/api/files/${uploaded.id}`)
      expect(delFileRes.ok()).toBe(true)
      uploadedFileId = null
    } finally {
      await seniorCtx.close()
    }

    // 5. Manager cannot execute dataset reset (403)
    const mgrCtx = await browser.newContext()
    const mgrPage = await mgrCtx.newPage()
    try {
      await mgrPage.goto('/login')
      await mgrPage.getByLabel(/E-Mail-Adresse/).fill(managerEmail)
      await mgrPage.getByRole('textbox', { name: /Passwort/ }).fill(testPassword)
      await mgrPage.getByRole('button', { name: 'Anmelden', exact: true }).click()
      await expect(mgrPage).toHaveURL(/\/$/)

      const resetRes = await mgrPage.request.post('/api/admin/dataset/reset', {
        data: { confirmation: 'RESET LUMINOVIA' },
      })
      expect(resetRes.status()).toBe(403)
    } finally {
      await mgrCtx.close()
    }
  } finally {
    if (uploadedFileId) {
      await adminPage.request.delete(`/api/files/${uploadedFileId}`).catch(() => {})
    }
    if (createdCourseId) {
      await adminPage.request.delete(`/api/courses/${createdCourseId}`).catch(() => {})
    }
    for (const uid of [createdCompanyUserId, createdSeniorId, createdManagerId]) {
      if (uid) await adminPage.request.delete(`/api/users/${uid}`).catch(() => {})
    }
    if (createdCompanyId) {
      await adminPage.request.delete(`/api/companies/${createdCompanyId}`).catch(() => {})
    }
    await adminCtx.close()
  }
})
