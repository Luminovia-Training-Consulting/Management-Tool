import { expect, test, type Page } from '@playwright/test'
import { createZipArchive } from '../../shared/utils/zip'

const DEMO_PASSWORD = ['Luminovia', '2027!'].join('')

const MINIMAL_PDF_BUFFER = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'utf8')

interface CourseSummaryRecord {
  id: string
  courseCode: string
  companyId: string
  title: string
  firstStartDate: string
  lastEndDate: string
}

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

async function navigateViaSidebar(page: Page, linkName: string, expectedUrl: RegExp) {
  const sidebar = page.getByRole('complementary', { name: 'Luminovia CMS' })
  if (linkName === 'Mein Profil') {
    await sidebar.locator('a[href="/profile"]').click()
  } else {
    await sidebar.getByRole('link', { name: linkName, exact: true }).click()
  }
  await expect(page).toHaveURL(expectedUrl)
}

test('full feature coverage across OpenAPI, wizard, templates, ZIP/JSON import, overlap, cancellation, completion, rating, blocks, files, and command palette', async ({
  page,
}) => {
  test.setTimeout(150_000)

  const consoleErrors: string[] = []
  const pageErrors: string[] = []
  let expectingConflict409 = false

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const url = msg.location().url ?? ''
      if (url.endsWith('/favicon.ico')) return
      if (expectingConflict409 && /409|Conflict/i.test(msg.text())) return
      consoleErrors.push(msg.text())
    }
  })
  page.on('pageerror', (err) => {
    pageErrors.push(err.message)
  })

  let overlapCourseId = ''
  const overlapCourseTitle = 'E2E Overlap Konflikt Kurs'
  const cancelCourseTitle = 'E2E Storno 14 Tage Kurs'
  let completionCourseId = ''
  let completionCourseCode = ''
  const completionCourseTitle = 'E2E Abschluss & Bewertung Kurs'
  const blockCheckCourseTitle = 'E2E CBW Block Check Kurs'

  await test.step('Phase 1: OpenAPI 3.1 and sample ZIP HTTP contracts', async () => {
    await signIn(page, 'admin@luminovia.de')

    const openapiRes = await page.request.get('/api/openapi.json')
    expect(openapiRes.status()).toBe(200)
    const spec = (await openapiRes.json()) as { openapi?: string; paths?: Record<string, unknown> }
    expect(spec.openapi).toBe('3.1.0')
    expect(spec.paths).toBeTruthy()
    expect(Object.keys(spec.paths ?? {}).length).toBeGreaterThan(0)

    const sampleZipRes = await page.request.get('/api/import/sample-zip')
    expect(sampleZipRes.status()).toBe(200)
    expect(sampleZipRes.headers()['content-type'] ?? '').toContain('application/zip')
    const sampleZipBytes = await sampleZipRes.body()
    expect(sampleZipBytes.byteLength).toBeGreaterThan(100)

    await signOut(page)
  })

  await test.step('Phase 2: 3-step guided Course Wizard and templates as company', async () => {
    await signIn(page, 'cbw@luminovia.de')
    await navigateViaSidebar(page, 'Kurse & Vorlagen', /\/courses$/)
    await expect(page.getByRole('heading', { name: 'Kurse & Vorlagen' })).toBeVisible()

    // Open guided wizard
    await page.getByRole('button', { name: 'Kurs anlegen' }).click()
    const wizardDialog = page.getByRole('dialog', { name: 'Kurs anlegen' })
    await expect(wizardDialog).toBeVisible()

    // Step 1: Basics
    await wizardDialog.getByLabel(/^Titel/).fill('E2E Wizard Cloud Architektur')
    await wizardDialog
      .getByLabel(/^Beschreibung/)
      .fill('Zweiteiliger Architektur-Workshop erstellt über den 3-Schritt-Wizard.')
    await wizardDialog.getByRole('button', { name: 'Weiter', exact: true }).click()

    // Step 2: Sessions (add 2nd session in 2027-09-*), Exam + Certification, Meeting-Link
    await wizardDialog
      .getByLabel(/^Startdatum/)
      .nth(0)
      .fill('2027-09-06')
    await wizardDialog
      .getByLabel(/^Enddatum/)
      .nth(0)
      .fill('2027-09-07')
    await wizardDialog.getByRole('button', { name: 'Termin hinzufügen' }).click()
    await wizardDialog
      .getByLabel(/^Startdatum/)
      .nth(1)
      .fill('2027-09-13')
    await wizardDialog
      .getByLabel(/^Enddatum/)
      .nth(1)
      .fill('2027-09-14')

    await wizardDialog.getByRole('checkbox', { name: 'Klausur erforderlich' }).check()
    await wizardDialog.getByRole('checkbox', { name: 'Zertifizierung erforderlich' }).check()

    await wizardDialog.getByRole('combobox', { name: /Zugangsart/ }).click()
    await page.getByRole('option', { name: 'Meeting-Link', exact: true }).click()
    await wizardDialog
      .getByLabel(/Meeting-Link URL/)
      .fill('https://meet.luminovia.example/e2e-cloud-arch')

    await wizardDialog.getByRole('button', { name: 'Weiter', exact: true }).click()

    // Step 3: Price 3600,00, Save as template, Publish
    await wizardDialog.getByLabel(/Kurspreis \(Unternehmen\)/).fill('3600,00')
    await wizardDialog.getByRole('checkbox', { name: 'Als Vorlage speichern' }).check()
    await wizardDialog.getByRole('button', { name: 'Anlegen', exact: true }).click()

    await expect(page.getByText('Kurs angelegt.').first()).toBeVisible()
    await expect(wizardDialog).toBeHidden()
    await expect(page.getByText('E2E Wizard Cloud Architektur')).toBeVisible()

    // Switch to Templates tab and reuse the newly saved template
    await page.getByRole('button', { name: 'Vorlagen', exact: true }).click()
    const savedTemplateCard = page
      .locator('article')
      .filter({ hasText: 'E2E Wizard Cloud Architektur' })
      .first()
    await expect(savedTemplateCard).toBeVisible()
    await savedTemplateCard.getByRole('button', { name: 'Vorlage übernehmen' }).click()

    await expect(wizardDialog).toBeVisible()
    await expect(wizardDialog.getByLabel(/^Titel/)).toHaveValue('E2E Wizard Cloud Architektur')
    await wizardDialog.getByLabel(/^Titel/).fill('E2E Wizard Cloud Architektur (Aus Vorlage)')
    await wizardDialog.getByRole('button', { name: 'Weiter', exact: true }).click()

    await wizardDialog
      .getByLabel(/^Startdatum/)
      .nth(0)
      .fill('2027-09-20')
    await wizardDialog
      .getByLabel(/^Enddatum/)
      .nth(0)
      .fill('2027-09-21')
    await wizardDialog
      .getByLabel(/^Startdatum/)
      .nth(1)
      .fill('2027-09-27')
    await wizardDialog
      .getByLabel(/^Enddatum/)
      .nth(1)
      .fill('2027-09-28')
    await wizardDialog.getByRole('button', { name: 'Weiter', exact: true }).click()

    await wizardDialog.getByRole('combobox', { name: /^Status/ }).click()
    await page.getByRole('option', { name: 'Als Entwurf speichern', exact: true }).click()
    await wizardDialog.getByRole('button', { name: 'Anlegen', exact: true }).click()

    await expect(page.getByText('Kurs angelegt.').first()).toBeVisible()
    await expect(wizardDialog).toBeHidden()

    await page.getByRole('button', { name: 'Entwürfe', exact: true }).click()
    await expect(page.getByText('E2E Wizard Cloud Architektur (Aus Vorlage)')).toBeVisible()

    await signOut(page)
  })

  await test.step('Phase 3: Multi-course ZIP import with per-course overrides and universal JSON wiki import', async () => {
    await signIn(page, 'admin@luminovia.de')
    await navigateViaSidebar(page, 'Import & Export', /\/import-export$/)
    await expect(page.getByRole('heading', { name: 'Import & Export Guide' })).toBeVisible()

    const zipBytes = createZipArchive([
      {
        name: 'courses/e2e-zip-draft.json',
        data: JSON.stringify({
          schemaVersion: 'luminovia.v1',
          entity: 'course',
          title: 'E2E ZIP Kurs Entwurf',
          description: 'Erster Kurs aus dem E2E-ZIP-Archiv (Entwurf).',
          requiresExam: false,
          requiresCertification: true,
          accessType: 'company_credentials',
          credentialsProvided: true,
          companyPriceCents: 310000,
          lecturerPayoutMode: 'auto',
          sessions: [
            {
              startDate: '2027-10-04',
              endDate: '2027-10-05',
              startTime: '09:00',
              endTime: '17:00',
              label: 'ZIP Modul 1',
            },
          ],
        }),
      },
      {
        name: 'courses/e2e-zip-published.json',
        data: JSON.stringify({
          schemaVersion: 'luminovia.v1',
          entity: 'course',
          title: 'E2E ZIP Kurs Veröffentlicht',
          description: 'Zweiter Kurs aus dem E2E-ZIP-Archiv (Job Board).',
          requiresExam: true,
          requiresCertification: true,
          accessType: 'meeting_link',
          credentialsProvided: false,
          meetingLink: 'https://meet.luminovia.example/e2e-zip-pub',
          companyPriceCents: 420000,
          lecturerPayoutMode: 'auto',
          sessions: [
            {
              startDate: '2027-10-11',
              endDate: '2027-10-12',
              startTime: '09:30',
              endTime: '16:30',
              label: 'ZIP Modul 2',
            },
          ],
        }),
      },
      {
        name: 'courses/e2e-zip-template.json',
        data: JSON.stringify({
          schemaVersion: 'luminovia.v1',
          entity: 'course',
          title: 'E2E ZIP Kurs Vorlage',
          description: 'Dritter Eintrag aus dem E2E-ZIP-Archiv (Vorlage).',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'meeting_link',
          credentialsProvided: false,
          meetingLink: 'https://meet.luminovia.example/e2e-zip-tpl',
          companyPriceCents: 290000,
          lecturerPayoutMode: 'auto',
          sessions: [
            {
              startDate: '2027-11-02',
              endDate: '2027-11-03',
              startTime: '09:00',
              endTime: '16:00',
              label: 'ZIP Modul 3',
            },
          ],
        }),
      },
    ])

    // Step 1: Upload generated ZIP archive
    await page.locator('input[type="file"]').setInputFiles({
      name: 'e2e-multi-courses.zip',
      mimeType: 'application/zip',
      buffer: Buffer.from(zipBytes),
    })

    // Step 2: Global defaults (Entwurf)
    await expect(page.getByText(/3 Kurs\(e\) erkannt und validiert\./).first()).toBeVisible()
    await page.getByRole('combobox', { name: /Zielmodus/ }).click()
    await page.getByRole('option', { name: 'Als Entwurf speichern', exact: true }).click()

    await page.getByRole('combobox', { name: /Globales Unternehmen/ }).click()
    await page.getByRole('option', { name: /CBW/ }).click()

    // Step 3: Per-course overrides (draft, published, template)
    await page.getByRole('button', { name: 'Weiter', exact: true }).click()
    const overridesTable = page.getByRole('region', { name: 'Pro Kurs anpassen' })
    await expect(overridesTable).toBeVisible()

    const draftRow = overridesTable.getByRole('row', { name: /E2E ZIP Kurs Entwurf/ })
    await draftRow.getByRole('combobox').nth(2).click()
    await page.getByRole('option', { name: 'Als Entwurf speichern', exact: true }).click()

    const publishedRow = overridesTable.getByRole('row', { name: /E2E ZIP Kurs Veröffentlicht/ })
    await publishedRow.getByRole('combobox').nth(2).click()
    await page
      .getByRole('option', { name: 'Direkt in Stellenbörse veröffentlichen', exact: true })
      .click()

    const templateRow = overridesTable.getByRole('row', { name: /E2E ZIP Kurs Vorlage/ })
    await templateRow.getByRole('combobox').nth(2).click()
    await page.getByRole('option', { name: 'Nur als Vorlage speichern', exact: true }).click()

    // Step 4: Review and execute
    await page.getByRole('button', { name: 'Weiter', exact: true }).click()
    await expect(page.getByText('Bereit für den Import')).toBeVisible()
    const summaryList = page.getByRole('main').getByRole('list').filter({
      hasText: 'E2E ZIP Kurs Entwurf',
    })
    await expect(summaryList.getByText('E2E ZIP Kurs Entwurf')).toBeVisible()
    await expect(summaryList.getByText('E2E ZIP Kurs Veröffentlicht')).toBeVisible()
    await expect(summaryList.getByText('E2E ZIP Kurs Vorlage')).toBeVisible()

    await page.getByRole('button', { name: 'Import jetzt ausführen' }).click()
    await expect(
      page.getByText(/2 Kurs\(e\) \/ 1 Vorlage\(n\) erfolgreich importiert\./).first(),
    ).toBeVisible()

    // Universal JSON Import -> Wiki sample
    await page.getByRole('button', { name: 'Universeller JSON-Import', exact: true }).click()
    await page.getByRole('button', { name: 'Wiki-Beispiel', exact: true }).click()
    await expect(page.getByText('Entität: wiki')).toBeVisible()
    await page.getByRole('button', { name: 'Import jetzt ausführen' }).click()
    await expect(
      page.getByText(/1 Datensätze \(wiki\) erfolgreich importiert\./).first(),
    ).toBeVisible()

    // Verify imported Wiki article renders in DE and EN on /support
    await navigateViaSidebar(page, 'Support & Wiki', /\/support$/)
    await expect(page.getByRole('heading', { name: 'Support & Wiki' })).toBeVisible()
    await expect(page.getByText('Schnellstart: Universeller JSON-Import')).toBeVisible()

    await page.getByTestId('profile-menu-trigger').click()
    await page.getByRole('button', { name: 'English' }).click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(page.getByText('Quickstart: Universal JSON Import')).toBeVisible()

    const profileTrigger = page.getByTestId('profile-menu-trigger')
    if ((await profileTrigger.getAttribute('aria-expanded')) !== 'true') {
      await profileTrigger.click()
    }
    await page.getByRole('button', { name: 'Deutsch' }).click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'de')
    await expect(page.getByText('Schnellstart: Universeller JSON-Import')).toBeVisible()

    await signOut(page)
  })

  await test.step('Phase 4: Calendar overlap protection (409) and 14-day lecturer cancellation', async () => {
    await signIn(page, 'admin@luminovia.de')

    const coursesRes = await page.request.get('/api/courses')
    expect(coursesRes.ok()).toBeTruthy()
    const existingCourses = (await coursesRes.json()) as CourseSummaryRecord[]
    const krs0003 = existingCourses.find((c) => c.courseCode === 'KRS-2027-0003')
    expect(krs0003).toBeTruthy()

    // Create published overlapping course under Nordlicht (to keep CBW block isolation clean)
    const overlapCreateRes = await page.request.post('/api/courses', {
      data: {
        companyId: 'comp-nordlicht-ag',
        title: overlapCourseTitle,
        description: 'Kurs mit identischen Terminen wie KRS-2027-0003 für 409-Überprüfung.',
        status: 'published',
        requiresExam: false,
        requiresCertification: false,
        accessType: 'meeting_link',
        credentialsProvided: false,
        meetingLink: 'https://meet.luminovia.example/e2e-overlap',
        companyPriceCents: 280000,
        lecturerPayoutMode: 'auto',
        sessions: [
          {
            startDate: krs0003!.firstStartDate,
            endDate: krs0003!.lastEndDate,
            startTime: '09:00',
            endTime: '17:00',
            label: 'Konflikt-Termin',
          },
        ],
      },
    })
    expect(overlapCreateRes.status()).toBe(201)
    const overlapCreated = (await overlapCreateRes.json()) as CourseSummaryRecord
    overlapCourseId = overlapCreated.id

    // Create assigned course far in the future (>= 14 days) so Elena can cancel it
    const cancelCreateRes = await page.request.post('/api/courses', {
      data: {
        companyId: 'comp-nordlicht-ag',
        lecturerId: 'usr-lecturer-elena',
        title: cancelCourseTitle,
        description: 'Zugewiesener Kurs im Dezember 2027 zum Test der 14-Tage-Absage.',
        status: 'assigned',
        requiresExam: false,
        requiresCertification: false,
        accessType: 'meeting_link',
        credentialsProvided: false,
        meetingLink: 'https://meet.luminovia.example/e2e-cancel',
        companyPriceCents: 260000,
        lecturerPayoutMode: 'auto',
        sessions: [
          {
            startDate: '2027-12-01',
            endDate: '2027-12-02',
            startTime: '09:00',
            endTime: '17:00',
            label: 'Storno-Testtermin',
          },
        ],
      },
    })
    expect(cancelCreateRes.status()).toBe(201)

    await signOut(page)

    // Lecturer attempts to claim overlapping course -> 409 error alert
    await signIn(page, 'dozent@luminovia.de')
    await navigateViaSidebar(page, 'Stellenbörse', /\/board$/)
    const overlapCard = page.getByRole('button', { name: new RegExp(overlapCourseTitle) })
    await expect(overlapCard).toBeVisible()
    await overlapCard.click()

    const overlapDialog = page.getByRole('dialog', { name: new RegExp(overlapCourseTitle) })
    await expect(overlapDialog).toBeVisible()
    await expect(overlapDialog.getByText('Mögliche Terminüberschneidung erkannt')).toBeVisible()

    await overlapDialog
      .getByRole('checkbox', {
        name: /Ich bestätige die Kursinhalte, Termine und Vergütungskonditionen verbindlich\./,
      })
      .check()

    expectingConflict409 = true
    try {
      const claimResponsePromise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/courses/${overlapCourseId}/claim`) &&
          res.request().method() === 'POST',
      )
      await overlapDialog
        .getByRole('button', { name: 'Konditionen bestätigen & Kurs übernehmen' })
        .click()
      const claimRes = await claimResponsePromise
      expect(claimRes.status()).toBe(409)
      await expect(overlapDialog.getByText(/Terminüberschneidung/).first()).toBeVisible()
    } finally {
      expectingConflict409 = false
    }

    await overlapDialog.getByRole('button', { name: 'Schließen', exact: true }).click()
    await expect(overlapDialog).toBeHidden()

    // Lecturer cancels assigned course >= 14 days before start
    await navigateViaSidebar(page, 'Kurse & Vorlagen', /\/courses$/)
    const cancelCard = page.getByRole('button', { name: new RegExp(cancelCourseTitle) })
    await expect(cancelCard).toBeVisible()
    await cancelCard.click()

    const cancelDialog = page.getByRole('dialog', { name: new RegExp(cancelCourseTitle) })
    await expect(cancelDialog).toBeVisible()
    await cancelDialog.getByRole('button', { name: 'Kurs absagen (min. 14 Tage vorher)' }).click()
    await cancelDialog.getByLabel('Begründung').fill('E2E Test-Absage rechtzeitig vor Kursbeginn')
    await cancelDialog.getByRole('button', { name: 'Bestätigen', exact: true }).click()

    await expect(
      page.getByText(/Kurs wurde abgesagt und wieder in der Stellenbörse veröffentlicht\./).first(),
    ).toBeVisible()
    await expect(cancelDialog).toBeHidden()
    await expect(page.getByRole('button', { name: new RegExp(cancelCourseTitle) })).toHaveCount(0)

    // Returned to Job Board
    await navigateViaSidebar(page, 'Stellenbörse', /\/board$/)
    await expect(page.getByRole('button', { name: new RegExp(cancelCourseTitle) })).toBeVisible()

    await signOut(page)
  })

  await test.step('Phase 5: Course completion, prefilled invoice shortcut, and inline course rating', async () => {
    await signIn(page, 'admin@luminovia.de')

    const completionRes = await page.request.post('/api/courses', {
      data: {
        companyId: 'comp-cbw-hamburg',
        lecturerId: 'usr-lecturer-elena',
        title: completionCourseTitle,
        description: 'Kurs für Abschluss, vorausgefüllte Rechnung und Kursbewertung.',
        status: 'assigned',
        requiresExam: false,
        requiresCertification: true,
        accessType: 'company_credentials',
        credentialsProvided: true,
        companyPriceCents: 300000,
        lecturerPayoutMode: 'auto',
        sessions: [
          {
            startDate: '2027-11-20',
            endDate: '2027-11-21',
            startTime: '09:00',
            endTime: '17:00',
            label: 'Abschluss-Wochenende',
          },
        ],
      },
    })
    expect(completionRes.status()).toBe(201)
    const completionCreated = (await completionRes.json()) as CourseSummaryRecord
    completionCourseId = completionCreated.id
    completionCourseCode = completionCreated.courseCode

    await signOut(page)

    // Lecturer marks course completed and follows prefilled invoice shortcut
    await signIn(page, 'dozent@luminovia.de')
    await navigateViaSidebar(page, 'Kurse & Vorlagen', /\/courses$/)
    const completionCard = page.getByRole('button', { name: new RegExp(completionCourseTitle) })
    await expect(completionCard).toBeVisible()
    await completionCard.click()

    const courseDialog = page.getByRole('dialog', { name: new RegExp(completionCourseTitle) })
    await expect(courseDialog).toBeVisible()
    await courseDialog.getByRole('button', { name: 'Als durchgeführt markieren' }).click()
    await expect(page.getByText('Kurs als abgeschlossen markiert.').first()).toBeVisible()
    await expect(courseDialog).toBeHidden()

    const completionArticle = page.getByRole('article').filter({ hasText: completionCourseTitle })
    await expect(completionArticle.getByText('Abgeschlossen')).toBeVisible()
    await completionCard.click()
    await expect(courseDialog).toBeVisible()
    await expect(courseDialog.getByText('Abgeschlossen')).toBeVisible()

    await courseDialog.getByRole('link', { name: 'Rechnung zu diesem Kurs einreichen' }).click()
    await expect(page).toHaveURL(new RegExp(`/finance\\?invoiceCourseId=${completionCourseId}$`))

    const invoiceDialog = page.getByRole('dialog', { name: 'Rechnung hochladen' })
    await expect(invoiceDialog).toBeVisible()
    await expect(invoiceDialog.getByRole('combobox', { name: /Zugeordneter Kurs/ })).toContainText(
      completionCourseCode,
    )
    await expect(invoiceDialog.getByLabel(/Betrag/)).toHaveValue('1500,00')

    await invoiceDialog.getByLabel(/Rechnungsnummer/).fill('RE-2027-FULL-001')
    await invoiceDialog.locator('input[type="file"]').setInputFiles({
      name: 're-2027-full-001.pdf',
      mimeType: 'application/pdf',
      buffer: MINIMAL_PDF_BUFFER,
    })
    await invoiceDialog.getByLabel(/Notizen/).fill('E2E Prefilled Invoice Submission')
    await invoiceDialog.getByRole('button', { name: 'Hochladen', exact: true }).click()

    await expect(page.getByText('Rechnung eingereicht.').first()).toBeVisible()
    await expect(invoiceDialog).toBeHidden()
    await expect(page.getByRole('row', { name: /RE-2027-FULL-001/ })).toBeVisible()

    await signOut(page)

    // Company submits inline 5-star course rating
    await signIn(page, 'cbw@luminovia.de')
    await navigateViaSidebar(page, 'Kurse & Vorlagen', /\/courses$/)
    const cbwCompletedCard = page.getByRole('button', { name: new RegExp(completionCourseTitle) })
    await expect(cbwCompletedCard).toBeVisible()
    await cbwCompletedCard.click()

    await expect(courseDialog).toBeVisible()
    await expect(courseDialog.getByText('Dozent für diesen Kurs bewerten')).toBeVisible()
    await courseDialog.getByRole('button', { name: 'Bewertung abgeben' }).click()

    await courseDialog.getByRole('slider', { name: 'Sterne (1–5)' }).fill('5')
    await courseDialog.getByLabel(/^Kommentar/).fill('Top E2E Kursdurchführung')
    await courseDialog.getByRole('button', { name: 'Bewertung abgeben' }).click()

    await expect(page.getByText('Bewertung gespeichert.').first()).toBeVisible()
    await courseDialog.getByRole('button', { name: 'Schließen', exact: true }).click()
    await expect(courseDialog).toBeHidden()

    await signOut(page)

    // Lecturer verifies received rating on /profile
    await signIn(page, 'dozent@luminovia.de')
    await navigateViaSidebar(page, 'Mein Profil', /\/profile$/)
    await expect(page.getByRole('heading', { name: 'Meine erhaltenen Bewertungen' })).toBeVisible()
    await expect(page.getByText('Top E2E Kursdurchführung')).toBeVisible()

    await signOut(page)
  })

  await test.step('Phase 6: Company block/unblock isolation, admin central file manager, user creation, and Command Palette', async () => {
    // Company creates an open CBW course to verify visibility flips on block/unblock, then blocks Marcus
    await signIn(page, 'cbw@luminovia.de')

    const blockCourseRes = await page.request.post('/api/courses', {
      data: {
        title: blockCheckCourseTitle,
        description: 'Offener CBW-Kurs zum Prüfen der Dozenten-Sperre.',
        status: 'published',
        requiresExam: false,
        requiresCertification: false,
        accessType: 'meeting_link',
        credentialsProvided: false,
        meetingLink: 'https://meet.luminovia.example/e2e-block-check',
        companyPriceCents: 270000,
        sessions: [
          {
            startDate: '2027-12-10',
            endDate: '2027-12-11',
            startTime: '09:00',
            endTime: '17:00',
            label: 'Block-Check Termin',
          },
        ],
      },
    })
    expect(blockCourseRes.status()).toBe(201)

    await navigateViaSidebar(page, 'Dozenten & Firmen', /\/directory$/)
    await page.getByRole('button', { name: /Marcus Weber/ }).click()

    const marcusSlideover = page.getByRole('dialog', { name: 'Marcus Weber' })
    await expect(marcusSlideover).toBeVisible()
    await marcusSlideover.getByPlaceholder('Grund (optional)…').fill('E2E Pause')
    await marcusSlideover.getByRole('button', { name: 'Für Unternehmen sperren' }).click()

    await expect(page.getByText('Dozent für Unternehmen gesperrt.').first()).toBeVisible()
    await expect(marcusSlideover.getByText('Gesperrt')).toBeVisible()
    await expect(marcusSlideover.getByText('E2E Pause')).toBeVisible()
    await marcusSlideover.getByRole('button', { name: 'Schließen', exact: true }).click()
    await expect(marcusSlideover).toBeHidden()

    await signOut(page)

    // Marcus verifies zero CBW courses appear on /board and /courses while blocked
    await signIn(page, 'marcus@luminovia.de')
    const boardCoursesLoaded = page.waitForResponse(
      (res) =>
        res.url().includes('/api/courses') &&
        res.url().includes('scope=job_board') &&
        res.status() === 200,
    )
    await navigateViaSidebar(page, 'Stellenbörse', /\/board$/)
    await boardCoursesLoaded
    await expect(page.getByRole('heading', { name: 'Stellenbörse' })).toBeVisible()
    await expect(page.getByText('CBW Hamburg')).toHaveCount(0)
    await expect(page.getByText(blockCheckCourseTitle)).toHaveCount(0)
    await expect(page.getByText('KRS-2027-0001')).toHaveCount(0)

    const myCoursesLoaded = page.waitForResponse(
      (res) =>
        res.url().includes('/api/courses') &&
        res.url().includes('scope=mine') &&
        res.status() === 200,
    )
    await navigateViaSidebar(page, 'Kurse & Vorlagen', /\/courses$/)
    await myCoursesLoaded
    await expect(page.getByText('KRS-2027-0002')).toBeVisible()
    await expect(page.getByText('CBW Hamburg')).toHaveCount(0)
    await expect(page.getByText(blockCheckCourseTitle)).toHaveCount(0)
    await expect(page.getByText('KRS-2027-0001')).toHaveCount(0)

    await signOut(page)

    // Admin checks All Files tab, unblocks Marcus, creates new lecturer account, and opens Command Palette
    await signIn(page, 'admin@luminovia.de')
    await navigateViaSidebar(page, 'Dozenten & Firmen', /\/directory$/)
    await page.getByRole('button', { name: /^Alle Dateien/ }).click()

    const filesRegion = page.getByRole('region', { name: 'Alle Dateien' })
    await expect(filesRegion).toBeVisible()
    await expect(filesRegion.getByText('RE-2027-FULL-001', { exact: true })).toBeVisible()

    await page.getByRole('button', { name: /^Dozenten \(/ }).click()
    await page.getByRole('button', { name: /Marcus Weber/ }).click()
    await expect(marcusSlideover).toBeVisible()
    await expect(marcusSlideover.getByText('E2E Pause')).toBeVisible()
    await marcusSlideover.getByRole('button', { name: 'Sperre aufheben' }).click()
    await expect(page.getByText('Sperre aufgehoben.').first()).toBeVisible()
    await expect(marcusSlideover.getByText('E2E Pause')).toHaveCount(0)
    await marcusSlideover.getByRole('button', { name: 'Schließen', exact: true }).click()
    await expect(marcusSlideover).toBeHidden()

    await page.getByRole('button', { name: 'Account anlegen', exact: true }).click()
    const userDialog = page.getByRole('dialog', { name: 'Account anlegen' })
    await expect(userDialog).toBeVisible()
    await userDialog.getByLabel(/^Name/).fill('E2E Neuer Dozent')
    await userDialog.getByLabel(/^E-Mail/).fill('e2e-neu@luminovia.de')
    await userDialog.getByLabel(/^Passwort/).fill(DEMO_PASSWORD)
    await userDialog.getByLabel(/Titel \/ Spezialisierung/).fill('E2E Cloud & Security Trainer')
    await userDialog.getByRole('button', { name: 'Anlegen', exact: true }).click()

    await expect(page.getByText('Account angelegt.').first()).toBeVisible()
    await expect(userDialog).toBeHidden()
    await expect(page.getByText('e2e-neu@luminovia.de')).toBeVisible()

    // Open Command Palette via Control+k
    await page.keyboard.press('Control+k')
    const paletteDialog = page.getByRole('dialog', { name: 'Suche / Sprung…' })
    await expect(paletteDialog).toBeVisible()
    const paletteInput = paletteDialog.getByPlaceholder('Suchen oder Seite wählen…')
    await expect(paletteInput).toBeVisible()
    await paletteInput.fill('Finanzen')
    await expect(paletteDialog.getByRole('option', { name: /Finanzen & Rechnungen/ })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(paletteDialog).toBeHidden()

    await signOut(page)

    // Verify Marcus sees the CBW open course again after Admin lifted the block
    await signIn(page, 'marcus@luminovia.de')
    const boardReloaded = page.waitForResponse(
      (res) =>
        res.url().includes('/api/courses') &&
        res.url().includes('scope=job_board') &&
        res.status() === 200,
    )
    await navigateViaSidebar(page, 'Stellenbörse', /\/board$/)
    await boardReloaded
    await expect(
      page.getByRole('button', { name: new RegExp(blockCheckCourseTitle) }),
    ).toBeVisible()

    await signOut(page)
  })

  await test.step('Phase 7: Timeline tabs, save existing course as template, edit template, cross-company rating redaction, company guided import, and read-only lecturer calendar scope', async () => {
    await signIn(page, 'nordlicht@luminovia.de')

    // Verify anonymized cross-company lecturer rating in directory slideover
    await navigateViaSidebar(page, 'Dozenten & Firmen', /\/directory$/)
    await page.getByRole('button', { name: /Dr\. Elena Vance/ }).click()
    const elenaSlideover = page.getByRole('dialog', { name: /Dr\. Elena Vance/ })
    await expect(elenaSlideover).toBeVisible()
    await expect(elenaSlideover.getByText('Top E2E Kursdurchführung')).toBeVisible()
    await expect(elenaSlideover.getByText('Verifiziertes Unternehmen').first()).toBeVisible()
    await elenaSlideover.getByRole('button', { name: 'Schließen', exact: true }).click()
    await expect(elenaSlideover).toBeHidden()

    // Company runs 4-step Guided Import Wizard locked to own company
    await navigateViaSidebar(page, 'Import & Export', /\/import-export$/)
    await page.getByRole('button', { name: 'Beispiel-JSON laden', exact: true }).click()
    await expect(page.getByText(/1 Kurs\(e\) erkannt und validiert\./).first()).toBeVisible()
    await page.getByRole('button', { name: 'Weiter', exact: true }).click()
    await page.getByRole('button', { name: 'Weiter', exact: true }).click()
    await page.getByRole('button', { name: 'Import jetzt ausführen', exact: true }).click()
    await expect(
      page.getByText(/1 Kurs\(e\) \/ 0 Vorlage\(n\) erfolgreich importiert\./).first(),
    ).toBeVisible()

    // Verify timeline tabs, save existing course as template, and edit template
    await navigateViaSidebar(page, 'Kurse & Vorlagen', /\/courses$/)
    for (const label of ['Aktuelle', 'Kommende', 'Vergangene', 'Entwürfe', 'Alle', 'Vorlagen']) {
      await expect(page.getByRole('button', { name: label, exact: true })).toBeVisible()
    }
    await page.getByRole('button', { name: 'Kommende', exact: true }).click()
    await page.getByRole('button', { name: 'Alle', exact: true }).click()

    await page
      .getByRole('button', { name: /TypeScript & Nuxt 4 Architektur/ })
      .first()
      .click()
    const nordDialog = page.getByRole('dialog', { name: /TypeScript & Nuxt 4 Architektur/ })
    await expect(nordDialog).toBeVisible()
    await nordDialog.getByRole('button', { name: 'Als Vorlage speichern', exact: true }).click()
    await expect(page.getByText('Kurs als Vorlage gespeichert.').first()).toBeVisible()
    await nordDialog.getByRole('button', { name: 'Schließen', exact: true }).click()
    await expect(nordDialog).toBeHidden()

    await page.getByRole('button', { name: 'Vorlagen', exact: true }).click()
    const savedTplCard = page
      .locator('article')
      .filter({ hasText: 'TypeScript & Nuxt 4 Architektur' })
      .first()
    await expect(savedTplCard).toBeVisible()
    await savedTplCard.getByRole('button', { name: 'Vorlage bearbeiten' }).click()
    const editTplDialog = page.getByRole('dialog', { name: /Vorlage bearbeiten/ })
    await expect(editTplDialog).toBeVisible()
    await editTplDialog.getByLabel(/^Titel/).fill('E2E Nordlicht Vorlage Bearbeitet')
    await editTplDialog.getByRole('button', { name: 'Weiter', exact: true }).click()
    await editTplDialog.getByRole('button', { name: 'Weiter', exact: true }).click()
    await editTplDialog.getByRole('button', { name: 'Speichern', exact: true }).click()
    await expect(page.getByText('Vorlage aktualisiert.').first()).toBeVisible()
    await expect(
      page.locator('article').filter({ hasText: 'E2E Nordlicht Vorlage Bearbeitet' }),
    ).toBeVisible()

    await signOut(page)

    // Verify strictly read-only & personal-scoped /calendar for lecturer
    await signIn(page, 'marcus@luminovia.de')
    const myCalLoaded = page.waitForResponse(
      (res) =>
        res.url().includes('/api/courses') &&
        res.url().includes('scope=mine') &&
        res.status() === 200,
    )
    await navigateViaSidebar(page, 'Kalender', /\/calendar$/)
    await myCalLoaded
    await expect(page.getByRole('heading', { name: 'Kalender', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: /Neuer Kurs|Kurs anlegen/i })).toHaveCount(0)
    await expect(page.getByText(blockCheckCourseTitle)).toHaveCount(0)

    await page.getByRole('button', { name: /Eigener Termin/ }).click()
    const personalEventDialog = page.getByRole('dialog', { name: 'Eigener Termin' })
    await expect(personalEventDialog).toBeVisible()
    await personalEventDialog.getByLabel(/^Titel/).fill('E2E Eigener Vorbereitungstermin')
    await personalEventDialog.getByRole('button', { name: 'Speichern', exact: true }).click()
    await expect(page.getByText('Eigener Termin gespeichert.').first()).toBeVisible()
    await expect(personalEventDialog).toBeHidden()
    await expect(page.getByText('E2E Eigener Vorbereitungstermin').first()).toBeVisible()

    await signOut(page)
  })

  await test.step('Phase 9: Profile bio, /materials upload & preview, and account lock/cascading delete', async () => {
    await signIn(page, 'admin@luminovia.de')

    // Admin profile bio save
    await navigateViaSidebar(page, 'Mein Profil', /\/profile$/)
    await expect(page.getByRole('heading', { name: 'Mein Profil' })).toBeVisible()
    await page.getByLabel(/Kurzbeschreibung/).fill('E2E Management Bio 2027')
    await page.getByRole('button', { name: 'Profil speichern' }).click()
    await expect(page.getByText('Profil wurde aktualisiert.').first()).toBeVisible()

    // Upload and preview a course material on /materials
    await navigateViaSidebar(page, 'Unterlagen & Skripte', /\/materials$/)
    await expect(page.getByRole('heading', { name: 'Unterlagen & Skripte' })).toBeVisible()
    await page.getByLabel(/^Bezeichnung/).fill('E2E Skript Leitfaden')
    await page.locator('input[type="file"]').setInputFiles({
      name: 'e2e-script.pdf',
      mimeType: 'application/pdf',
      buffer: MINIMAL_PDF_BUFFER,
    })
    await page.getByRole('button', { name: 'Dokument hochladen' }).click()
    await expect(page.getByText('Kursunterlage hochgeladen.').first()).toBeVisible()
    const matCard = page.locator('article').filter({ hasText: 'E2E Skript Leitfaden' }).first()
    await expect(matCard).toBeVisible()
    await matCard.getByRole('button', { name: 'Vorschau' }).click()
    const previewDialog = page.getByRole('dialog', { name: /E2E Skript Leitfaden/ })
    await expect(previewDialog).toBeVisible()
    await expect(previewDialog.locator('iframe')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(previewDialog).toBeHidden()

    // Create temporary user, lock, unlock, and cascadingly delete on /directory Accounts tab
    const tempEmail = 'e2e-temp-lock@luminovia.de'
    const createRes = await page.request.post('/api/users', {
      data: {
        name: 'E2E Temp Account',
        email: tempEmail,
        role: 'lecturer',
        password: DEMO_PASSWORD,
      },
    })
    expect(createRes.status()).toBe(201)

    await navigateViaSidebar(page, 'Dozenten & Firmen', /\/directory$/)
    await page.getByRole('button', { name: /^Konten \(/ }).click()
    const accCard = page.locator('article').filter({ hasText: tempEmail }).first()
    await expect(accCard).toBeVisible()
    await accCard.getByRole('button', { name: 'Sperren' }).click()
    await expect(accCard.getByText('Gesperrt')).toBeVisible()
    await accCard.getByRole('button', { name: 'Löschen' }).click()
    const delDialog = page.getByRole('dialog', { name: 'Eintrag wirklich löschen?' })
    await expect(delDialog).toBeVisible()
    await delDialog.getByRole('button', { name: 'Endgültig löschen' }).click()
    await expect(page.locator('article').filter({ hasText: tempEmail })).toHaveCount(0)

    await signOut(page)
  })

  expect(consoleErrors).toEqual([])
  expect(pageErrors).toEqual([])
})
