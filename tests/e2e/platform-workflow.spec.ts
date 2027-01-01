import { expect, test, type Page } from '@playwright/test'

const DEMO_PASSWORD = ['Luminovia', '2027!'].join('')

const MINIMAL_PDF_BUFFER = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'utf8')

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

test('multi-role platform workflow from import through claim, rating, and invoice payout', async ({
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

  await test.step('Admin verifies KPIs, imports sample course, checks audit logs, and flushes outbox', async () => {
    await signIn(page, 'admin@luminovia.de')

    // Control Center KPIs (revenue and profit/margin visible)
    await expect(
      page.getByRole('heading', { name: /Guten Tag, Luminovia Management/ }),
    ).toBeVisible()
    await expect(page.getByText('Umsatz gesamt', { exact: true })).toBeVisible()
    await expect(page.getByText('Eigenanteil / Gewinn', { exact: true })).toBeVisible()
    await expect(page.getByText('Aktive Kurse', { exact: true })).toBeVisible()
    await expect(page.getByText('Offene Rechnungen', { exact: true })).toBeVisible()
    await expect(page.getByText(/€/).first()).toBeVisible()

    // Courses page shows seeded courses
    await navigateViaSidebar(page, 'Kurse & Vorlagen', /\/courses$/)
    await expect(page.getByRole('heading', { name: 'Kurse & Vorlagen' })).toBeVisible()
    await expect(page.getByText('KRS-2027-0005')).toBeVisible()
    await expect(page.getByText('KRS-2027-0001')).toBeVisible()

    // 4-step Import Wizard with sample JSON (imported as draft so job board stays focused)
    await navigateViaSidebar(page, 'Import & Export', /\/import-export$/)
    await expect(page.getByRole('heading', { name: 'Import & Export Guide' })).toBeVisible()
    await page.getByRole('button', { name: 'Beispiel-JSON laden' }).click()

    // Step 2: Global defaults
    await expect(page.getByText(/1 Kurs\(e\) erkannt und validiert\./).first()).toBeVisible()
    const globalCompanyCombo = page.getByRole('combobox', { name: /Globales Unternehmen/ })
    await expect(globalCompanyCombo).toBeVisible()
    await expect(globalCompanyCombo).not.toContainText('Aus Datei übernehmen')

    // Step 3: Per-course overrides
    await page.getByRole('button', { name: 'Weiter', exact: true }).click()
    const overridesTable = page.getByRole('region', { name: 'Pro Kurs anpassen' })
    await expect(overridesTable).toBeVisible()
    await expect(overridesTable.getByText('TypeScript & Nuxt 4 Architektur')).toBeVisible()

    // Step 4: Review & execute import
    await page.getByRole('button', { name: 'Weiter', exact: true }).click()
    await expect(page.getByText('Bereit für den Import')).toBeVisible()
    await expect(
      page.getByRole('main').getByRole('listitem').getByText('TypeScript & Nuxt 4 Architektur'),
    ).toBeVisible()
    await page.getByRole('button', { name: 'Import jetzt ausführen' }).click()
    await expect(
      page.getByText(/1 Kurs\(e\) \/ 0 Vorlage\(n\) erfolgreich importiert\./).first(),
    ).toBeVisible()

    // Logs & Outbox flush
    await navigateViaSidebar(page, 'Protokolle', /\/logs$/)
    await expect(page.getByRole('heading', { name: 'Protokolle & Mail-Outbox' })).toBeVisible()
    const auditRegion = page.getByRole('region', { name: 'Audit-Log' })
    await expect(auditRegion.getByText('system.seeded')).toBeVisible()
    await page.getByRole('button', { name: 'Outbox jetzt senden' }).click()
    await expect(page.getByText(/Outbox verarbeitet:/).first()).toBeVisible()

    await signOut(page)
  })

  await test.step('Lecturer verifies privacy, uploads qualification PDF, claims course, inspects calendar, submits invoice and ticket', async () => {
    await signIn(page, 'dozent@luminovia.de')
    await expect(page.getByRole('heading', { name: /Guten Tag, Dr\. Elena Vance/ })).toBeVisible()

    // /logs must be blocked / redirected for lecturers
    const sidebar = page.getByRole('complementary', { name: 'Luminovia CMS' })
    await expect(sidebar.getByRole('link', { name: 'Protokolle', exact: true })).toHaveCount(0)
    await page.goto('/logs')
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByRole('heading', { name: 'Protokolle & Mail-Outbox' })).toHaveCount(0)

    // /board privacy check: company prices and margin must NOT appear
    await navigateViaSidebar(page, 'Stellenbörse', /\/board$/)
    await expect(page.getByRole('heading', { name: 'Stellenbörse' })).toBeVisible()
    await expect(page.getByText('KRS-2027-0005')).toBeVisible()
    await expect(page.getByText('Kurspreis (Unternehmen)')).toHaveCount(0)
    await expect(page.getByText('Gewinn / Eigenanteil')).toHaveCount(0)
    await expect(page.getByText(/4\.400,00/)).toHaveCount(0)
    await expect(page.getByText(/2\.800,00/)).toHaveCount(0)
    await expect(page.getByText('Honorar (Dozent)').first()).toBeVisible()

    // Upload qualification PDF on /profile
    await navigateViaSidebar(page, 'Mein Profil', /\/profile$/)
    await expect(page.getByRole('heading', { name: 'Mein Profil' })).toBeVisible()
    await page.getByRole('combobox', { name: /Kategorie/ }).click()
    await page.getByRole('option', { name: 'Qualifikation / Zertifikat' }).click()
    await page.getByLabel(/Bezeichnung/).fill('IHK E2E Zertifikat 2027')
    await page.locator('#profile-doc-file').setInputFiles({
      name: 'ihk-zertifikat-2027.pdf',
      mimeType: 'application/pdf',
      buffer: MINIMAL_PDF_BUFFER,
    })
    await page.getByRole('button', { name: 'Dokument hochladen' }).click()
    await expect(page.getByText('Datei hochgeladen.').first()).toBeVisible()
    await expect(page.getByText('IHK E2E Zertifikat 2027')).toBeVisible()
    await expect(page.getByText('QUALIFICATION ·')).toBeVisible()

    // Claim open published course KRS-2027-0005 on /board
    await navigateViaSidebar(page, 'Stellenbörse', /\/board$/)
    await page.getByRole('button', { name: /KRS-2027-0005/ }).click()
    const courseDialog = page.getByRole('dialog', {
      name: /Nuxt 4 Full-Stack Architektur \(Job Board\)/,
    })
    await expect(courseDialog).toBeVisible()
    await expect(courseDialog.getByText('Kurspreis (Unternehmen)')).toHaveCount(0)
    await expect(courseDialog.getByText('Gewinn / Eigenanteil')).toHaveCount(0)
    await expect(courseDialog.getByText(/4\.400,00/)).toHaveCount(0)
    await expect(courseDialog.getByText('Honorar (Dozent)')).toBeVisible()

    await courseDialog
      .getByRole('checkbox', {
        name: /Ich bestätige die Kursinhalte, Termine und Vergütungskonditionen verbindlich\./,
      })
      .check()
    await courseDialog
      .getByRole('button', { name: 'Konditionen bestätigen & Kurs übernehmen' })
      .click()
    await expect(
      page
        .getByText(/Kurs erfolgreich übernommen! Unternehmen und Management wurden informiert\./)
        .first(),
    ).toBeVisible()
    await expect(courseDialog).toBeHidden()
    await expect(page.getByText('KRS-2027-0005')).toHaveCount(0)

    // Navigate calendar to the claimed course month and inspect day Slideover
    await navigateViaSidebar(page, 'Kalender', /\/calendar$/)
    await expect(page.getByRole('heading', { name: 'Kalender', exact: true })).toBeVisible()
    await expect(
      page.getByRole('button', { name: /^\d{4}-\d{2}-\d{2} \(\d+\)$/ }).first(),
    ).toBeVisible()

    const courseDayCell = page
      .getByRole('button', { name: /^\d{4}-\d{2}-\d{2} \([1-9]\d*\)$/ })
      .filter({ hasText: 'Nuxt 4 Full-Stack Architektur' })
      .first()
    const monthHeading = page.locator('h2').first()
    for (let stepIdx = 0; stepIdx < 4; stepIdx += 1) {
      if (await courseDayCell.isVisible()) break
      const prevHeading = await monthHeading.textContent()
      await page.getByRole('button', { name: 'Weiter', exact: true }).click()
      await expect(monthHeading).not.toHaveText(prevHeading ?? '')
    }
    await expect(courseDayCell).toBeVisible()
    await courseDayCell.click()

    const daySlideover = page.getByRole('dialog', { name: /Kurse am \d{4}-\d{2}-\d{2}/ })
    await expect(daySlideover).toBeVisible()
    await expect(daySlideover.getByText('KRS-2027-0005')).toBeVisible()
    await expect(daySlideover.getByRole('button', { name: 'Kurs öffnen' })).toBeVisible()
    await daySlideover.getByRole('button', { name: 'Schließen', exact: true }).click()
    await expect(daySlideover).toBeHidden()

    // Upload invoice PDF and create invoice on /finance
    await navigateViaSidebar(page, 'Finanzen & Rechnungen', /\/finance$/)
    await expect(page.getByRole('heading', { name: 'Finanzen & Rechnungen' })).toBeVisible()
    await page.getByRole('button', { name: 'Rechnung hochladen' }).click()

    const invoiceDialog = page.getByRole('dialog', { name: 'Rechnung hochladen' })
    await expect(invoiceDialog).toBeVisible()
    await invoiceDialog.getByLabel(/Rechnungsnummer/).fill('RE-2027-E2E-001')
    await invoiceDialog.getByLabel(/Betrag/).fill('2.200,00')
    await invoiceDialog.getByRole('combobox', { name: /Zugeordneter Kurs/ }).click()
    await page.getByRole('option', { name: /KRS-2027-0005/ }).click()
    await invoiceDialog.locator('input[type="file"]').setInputFiles({
      name: 're-2027-e2e-001.pdf',
      mimeType: 'application/pdf',
      buffer: MINIMAL_PDF_BUFFER,
    })
    await invoiceDialog.getByLabel(/Notizen/).fill('E2E Honorarabrechnung für Nuxt 4 Kurs')
    await invoiceDialog.getByRole('button', { name: 'Hochladen', exact: true }).click()
    await expect(page.getByText('Rechnung eingereicht.').first()).toBeVisible()
    await expect(invoiceDialog).toBeHidden()

    const newInvoiceRow = page.getByRole('row', { name: /RE-2027-E2E-001/ })
    await expect(newInvoiceRow).toBeVisible()
    await expect(newInvoiceRow.getByText('Offen')).toBeVisible()

    // View Wiki articles and create a support ticket on /support
    await navigateViaSidebar(page, 'Support & Wiki', /\/support$/)
    await expect(page.getByRole('heading', { name: 'Support & Wiki' })).toBeVisible()
    const wikiCard = page.getByRole('button', {
      name: /Kurse, Vorlagen, Klassennamen, Materialien & Themen-Labels/,
    })
    await expect(wikiCard).toBeVisible()
    await wikiCard.click()
    const wikiDialog = page.getByRole('dialog', {
      name: 'Kurse, Vorlagen, Klassennamen, Materialien & Themen-Labels',
    })
    await expect(wikiDialog.getByText(/Kursvorlagen, Materialien & Klassennamen/)).toBeVisible()
    await wikiDialog.getByRole('button', { name: 'Schließen', exact: true }).click()
    await expect(wikiDialog).toBeHidden()

    await page.getByRole('button', { name: /^Support-Tickets \(\d+\)/ }).click()
    await page.getByRole('button', { name: 'Ticket öffnen' }).first().click()
    const newTicketDialog = page.getByRole('dialog', { name: 'Ticket öffnen' })
    await expect(newTicketDialog).toBeVisible()
    await newTicketDialog.getByLabel(/Betreff/).fill('E2E Frage zu Kursunterlagen')
    await newTicketDialog
      .getByLabel(/Nachricht/)
      .fill('Bitte bestätigen Sie den Zugang zu den Labor-Umgebungen.')
    await newTicketDialog.getByRole('button', { name: 'Anlegen', exact: true }).click()
    await expect(page.getByText('Support-Ticket eröffnet.').first()).toBeVisible()

    const ticketSlideover = page.getByRole('dialog', { name: 'E2E Frage zu Kursunterlagen' })
    await expect(ticketSlideover).toBeVisible()
    await expect(
      ticketSlideover.getByText('Bitte bestätigen Sie den Zugang zu den Labor-Umgebungen.'),
    ).toBeVisible()
    await ticketSlideover.getByRole('button', { name: 'Schließen', exact: true }).click()
    await expect(ticketSlideover).toBeHidden()
    await expect(page.getByRole('row', { name: /E2E Frage zu Kursunterlagen/ })).toBeVisible()

    await signOut(page)
  })

  await test.step('Company verifies margin privacy on /courses and submits a 5-star lecturer rating', async () => {
    await signIn(page, 'cbw@luminovia.de')
    await expect(page.getByRole('heading', { name: /Guten Tag, CBW Hamburg GmbH/ })).toBeVisible()

    // Courses show CBW price only — no lecturer fee, margin, or other companies' courses
    await navigateViaSidebar(page, 'Kurse & Vorlagen', /\/courses$/)
    await expect(page.getByRole('heading', { name: 'Kurse & Vorlagen' })).toBeVisible()
    await expect(page.getByText('KRS-2027-0001')).toBeVisible()
    await expect(page.getByText('KRS-2027-0005')).toBeVisible()
    await expect(page.getByText('KRS-2027-0002')).toHaveCount(0)
    await expect(page.getByText('KRS-2027-0007')).toHaveCount(0)
    await expect(page.getByText('Kurspreis (Unternehmen)').first()).toBeVisible()
    await expect(page.getByText(/5\.000,00/)).toBeVisible()
    await expect(page.getByText(/4\.400,00/)).toBeVisible()
    await expect(page.getByText('Honorar (Dozent)')).toHaveCount(0)
    await expect(page.getByText('Gewinn / Eigenanteil')).toHaveCount(0)
    await expect(page.getByText(/2\.500,00/)).toHaveCount(0)
    await expect(page.getByText(/2\.200,00/)).toHaveCount(0)

    // Directory slideover: confirm qualification PDF is visible, payout/invoices hidden, add 5-star rating
    await navigateViaSidebar(page, 'Dozenten & Firmen', /\/directory$/)
    await expect(page.getByRole('heading', { name: 'Dozenten & Unternehmen' })).toBeVisible()
    await page.getByRole('button', { name: /Dr\. Elena Vance/ }).click()

    const lecturerSlideover = page.getByRole('dialog', { name: 'Dr. Elena Vance' })
    await expect(lecturerSlideover).toBeVisible()
    await expect(lecturerSlideover.getByText('IHK E2E Zertifikat 2027')).toBeVisible()
    await expect(lecturerSlideover.getByText('Individuelle Vergütung')).toHaveCount(0)
    await expect(lecturerSlideover.getByText('RE-2027-E2E-001')).toHaveCount(0)

    await lecturerSlideover.getByRole('slider', { name: 'Sterne (1–5)' }).fill('5')
    const comment = 'Exzellente Nuxt 4 Expertise im E2E-Testverlauf.'
    await lecturerSlideover.getByPlaceholder('Kommentar').fill(comment)
    await lecturerSlideover.getByRole('button', { name: 'Bewertung abgeben' }).click()
    await expect(page.getByText('Bewertung gespeichert.').first()).toBeVisible()
    await expect(lecturerSlideover.getByText(comment)).toBeVisible()
    await lecturerSlideover.getByRole('button', { name: 'Schließen', exact: true }).click()
    await expect(lecturerSlideover).toBeHidden()

    await signOut(page)
  })

  await test.step('Admin marks the newly uploaded lecturer invoice as paid', async () => {
    await signIn(page, 'admin@luminovia.de')
    await navigateViaSidebar(page, 'Finanzen & Rechnungen', /\/finance$/)
    await expect(page.getByRole('heading', { name: 'Finanzen & Rechnungen' })).toBeVisible()

    const invoiceRow = page.getByRole('row', { name: /RE-2027-E2E-001/ })
    await expect(invoiceRow).toBeVisible()
    await expect(invoiceRow.getByText('Offen')).toBeVisible()

    await page.getByRole('button', { name: 'RE-2027-E2E-001' }).click()
    const invoiceSlideover = page.getByRole('dialog', { name: 'RE-2027-E2E-001' })
    await expect(invoiceSlideover).toBeVisible()
    await expect(invoiceSlideover.getByRole('link', { name: 'Herunterladen' })).toBeVisible()

    await invoiceSlideover.getByRole('button', { name: 'Als bezahlt markieren' }).click()
    await expect(page.getByText('Rechnung als bezahlt markiert.').first()).toBeVisible()
    await expect(invoiceSlideover).toBeHidden()

    await expect(invoiceRow.getByText('Bezahlt')).toBeVisible()
    await expect(invoiceRow.getByText('Offen')).toHaveCount(0)
  })

  expect(consoleErrors).toEqual([])
  expect(pageErrors).toEqual([])
})
