# End-to-End Operational Workflows

Dieses Dokument beschreibt den vollständigen operativen Lebenszyklus im **Luminovia CMS** – von den 5 Rollen (`admin`, `manager`, `company`, `lecturer`, `senior_lecturer`, inkl. Dual-Role), Dozenten-Freischaltung, Werktags-Generator und Themen-Labels über Vergabemodi (`instant` / `apply`), Skill-Matching, Sperrzeiten, Vertretungen mit Honorar-Split, Post-Publish-Lock inkl. Diff-Alerts, Storno-Modi und 1-Klick-Durchführungsvermerk bis zum zweiseitigen Finanzbuch (AR/AP), Multi-Währung (`EUR`/`USD`/`AUD`/`CHF`), Monatsabschluss-ZIP und den **12 zweisprachigen Wiki-Artikeln**.

---

## Überblick (Lifecycle Flowchart)

```mermaid
flowchart TD
  A["1. Dozenten-Bewerbung\n(Profil, CV & Qualifikationen)"] --> B["2. Management-Freigabe\n(canBookCourses = true · Vergütungsregel)"]
  B --> C["3. Kurs anlegen / Vorlage /\nluminovia.v1 JSON- oder ZIP-Import\n(className + Auto-Labels)"]
  C --> D{"Status"}
  D -->|"draft"| C
  D -->|"published (Stellenbörse)"| E["4. Freigabe-, Überschneidungs- &\nSperrlisten-Prüfung"]
  D -->|"assigned (direkt)"| G["6. 7-Tage-Erinnerung & Startmail\n(reminderSentAt · Outbox)"]
  E -->|"confirmTerms = true"| F["5. Atomare Buchung\n(IMMEDIATE Tx + CV-Anhang an Firma)"]
  F --> G
  F -.->|"Storno ≥ 14 Tage vor Start"| D
  E -.->|"Firmen-Löschung ≥ 7 Tage vor Start"| X["Gelöscht / Storniert"]
  G --> H["7. Durchführung & Abschluss\n(status = completed)"]
  H --> I["8. Bewertung (1–5 Sterne)\n+ Anonymisierung + E-Mail"]
  H --> J["9. Rechnungs-PDF-Upload (1 pro Kurs)\n(dueDate · 8-stufige Dringlichkeit)"]
  J --> K{"Management-Prüfung"}
  K -->|"Bezahlt"| L["status = paid\n(paidAt · Audit-Log · E-Mail)"]
  K -->|"Abgelehnt"| M["status = rejected\n(Begründung · Neu-Einreichung möglich)"]
```

> **Hinweis `v2027.6.0`:** Nicht abrechenbare Kurse (`draft`, unzugewiesene `published` und `cancelled` mit `no_fee`) sind im AR-Kundenstatus (`PATCH /api/courses/:id/billing`) gesperrt (`409 NON_BILLABLE_COURSE`). Rechnungsnummern werden pro Dozent unbedingt eindeutig geprüft (`409 DUPLICATE_INVOICE_NUMBER`).

---

## 1. Die 5 Rollen (`admin`, `manager`, `company`, `lecturer`, `senior_lecturer`) & Dual-Role (`isLecturer`)

1. **`admin` vs. `manager` (`management`):**
   - Beide Rollen gehören zum operativen Management (`isManagementRole`) und sehen sämtliche Kurse, Preise, Dozentenhonorare, Margen (`marginCents`), den prozentualen Plattformanteil (`platformSharePercent`), interne Notizen, Audit-Logs und die Mail-Outbox. Sie verwalten Kurse, Vorlagen, Labels, Dozentenprofile, Vergütungsregeln, Buchungsfreigaben (`canBookCourses`), Rechnungsprüfungen, Ticket-Zuweisungen und Wiki-Artikel.
   - Ausschließlich **`admin`** darf systemweite Plattform-Einstellungen (`/api/admin/settings*` inkl. SMTP & `defaultPlatformShareBps`) ändern, den geschützten Datensatz-Reset (`RESET LUMINOVIA`) auslösen, `admin`-/`manager`-Rollen vergeben/ändern sowie kaskadierende Löschungen (`DELETE` auf Benutzer, Firmen, Rechnungen, Support-Tickets/-Nachrichten, Wiki-Artikel und Outbox-Jobs) ausführen.
2. **Dual-Role-Dozent (`isLecturer: true`):**
   - Ein `admin`- oder `manager`-Konto mit `isLecturer: true` behält alle Management-Rechte und wird gleichzeitig im Dozentenverzeichnis sowie in der Stellenbörse geführt.
   - Standardmäßig wird für Dual-Role-Konten **`payoutMode: 'fixed'`, `payoutValue: 0`** (`0,00 €` Dozentenhonorar → **`100 %` Plattformanteil / Marge**) hinterlegt, sofern nicht explizit ein abweichendes Honorar konfiguriert wird.
3. **Dozenten-Freischaltung (`canBookCourses`) & Vergütungsmodelle:**
   - Dozenten pflegen unter **Mein Profil** Spezialisierung (`headline`), `bio`, `qualificationsText`, `skills`, Kontaktdaten sowie Lebenslauf (`category: 'cv'`) und Zertifikate (`category: 'qualification'`) unter `/data/files`.
   - Neue Dozentenkonten können die Stellenbörse einsehen, Kurse aber erst verbindlich buchen, sobald `admin` oder `manager` **`canBookCourses: true`** freigeschaltet hat (sonst `403 BOOKING_NOT_APPROVED`).
   - Standardvergütung je Dozent in `lecturer_profiles` (Fallback für `percent`: `10000 - defaultPlatformShareBps`):
     - `percent`: Prozentanteil am Kurspreis in **Basispunkten** (`5000` = `50,00 %`).
     - `fixed`: Fester Betrag in **Cent** pro Kurs (`120000` = `1.200,00 €`).
     - `daily`: Tagessatz in **Cent** × inklusive Kurstage (`totalDays`).
   - Auf Kursebene kann `lecturerPayoutMode` auf `auto` (nutzt Dozenten-Standard) oder explizit auf `percent`, `fixed` bzw. `daily` überschrieben werden.

---

## 2. Kursanlage, Klassennamen, Themen-Labels, Vorlagen & `luminovia.v1`-Import

Kurse (`courses`) bestehen aus mindestens einer Terminsession (`course_sessions` mit `startDate`, `endDate`, `startTime`, `endTime`, `label`) und unterstützen zusätzlich ein optionales Klassenkürzel (`className`) sowie bis zu 20 Themen-Labels (`labels`).

- **Themen-Labels (`course_labels`):** Farbcodierte Tags in den 8 redaktionellen Tönen (`/api/labels`). Noch nicht vorhandene Labels werden beim Anlegen, Bearbeiten oder Importieren von Kursen und Vorlagen automatisch (case-insensitiv dedupliziert) mit deterministischem Farbton angelegt.
- **3-Schritt-Wizard:**
  1. _Grunddaten & Vorlage:_ Titel, Beschreibung, Klassenname (`className`), Themen-Labels (`labels`), Unternehmen (inkl. Schnell-Anlage), Klausur-/Zertifizierungspflicht oder Übernahme einer `course_templates`-Vorlage.
  2. _Termine & Zugang:_ Ein oder mehrere Terminzeiträume (`YYYY-MM-DD`, `Europe/Berlin`) sowie Zugangsart (`company_credentials` oder `meeting_link`).
  3. _Vergütung & Veröffentlichung:_ Kurspreis (Cent, nur Management/`company`), optionale Vergütungs-Überschreibung, interne Notizen (nur Management) und Zielstatus (`draft`, `published` oder direkt `assigned`) inkl. `saveAsTemplate`.
- **Moderner JSON-/ZIP-Import (`luminovia.v1`):** Vorschau, Validierung, Zuordnung zu Unternehmen/Dozent und Zielmodus (`draft`, `published`, `assigned`, `template`) für Einzel-JSON, Multi-JSON-ZIP und verschachtelte ZIP-in-ZIP-Archive (inkl. Auto-Anlage fehlender Labels und Firmen). Details siehe [json-schemas.md](./json-schemas.md).

---

## 3. Stellenbörse, Buchungsfreigabe, Überschneidungsprüfung & CV-Anhang

1. **Sichtbarkeit & Sperrliste:** Veröffentlichte Kurse (`status = 'published'`, `lecturerId = null`) erscheinen in der Stellenbörse, sofern kein Eintrag in `company_lecturer_blocks` (`companyId`, `lecturerId`) vorliegt.
2. **Buchungsfreigabe (`canBookCourses`):** Nicht freigeschaltete Dozenten erhalten beim Buchungsversuch `403 BOOKING_NOT_APPROVED`.
3. **Kalender-Überschneidungsprüfung (`sessionsOverlap`):**
   - Mehrtägige Sessions kollidieren bei überlappenden Datumsbereichen (`YYYY-MM-DD`).
   - Eintägige Sessions am selben Tag vergleichen zusätzlich ihre Uhrzeitintervalle (`HH:mm`).
4. **Verbindliche Übernahme & automatischer CV-Anhang (`POST /api/courses/:id/claim`):**
   - Der Dozent bestätigt **`confirmTerms: true`**.
   - In einer **synchronen `IMMEDIATE`-SQLite-Transaktion** wechselt der Kurs auf `assigned`, `lecturerId`, `termsConfirmedAt` und das berechnete `lecturerFeeCents` werden fixiert, ein Eintrag in `/data/logs/audit.jsonl` vorgemerkt (erst nach Commit geschrieben) und Outbox-E-Mails (`jobs`) erzeugt:
     - Buchungsbestätigung an den Dozenten inkl. Honorar, Terminen und Zugangshinweis.
     - Benachrichtigungs-E-Mail an das Partnerunternehmen (`company.contactEmail`) mit vollständigen Kontaktdaten des Dozenten **sowie dem aktuellsten hochgeladenen Lebenslauf (`category: 'cv'`) als direktem E-Mail-Anhang** aus `/data/files`.
     - Informationsmail an das aktive Management.

---

## 4. Fristen: Stornierung, Löschung & Ablehnung

Die Fristen sind zentral in [`shared/utils/dates.ts`](../shared/utils/dates.ts) definiert und werden relativ zum aktuellen Datum in **`Europe/Berlin`** gegen `courses.firstStartDate` berechnet:

| Aktion                          | Frist / Konstante                                                    | Regel                                                                                                                                                                   |
| ------------------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Dozent sagt Kurs ab**         | **`14 Tage`** vor Kursstart (`LECTURER_CANCEL_MIN_DAYS_BEFORE = 14`) | Dozenten können zugewiesene Kurse nur bis mindestens 14 Kalendertage vor `firstStartDate` stornieren/freigeben (`409 CANCEL_DEADLINE_PASSED`).                          |
| **Unternehmen löscht Kurs**     | Nur im Status **`draft`** (`POST_PUBLISH_LOCKED`)                    | Veröffentlichte/zugewiesene Kurse können von Unternehmen nicht mehr direkt gelöscht werden (`409 POST_PUBLISH_LOCKED`; Änderungen über `/api/change-requests`).         |
| **Dozent ablehnen (& sperren)** | Jederzeit durch `management` / berechtigtes `company`                | Über `rejectLecturerSchema` mit optionaler Begründung (`reason`) und Schalter `blockLecturer: true`, der automatisch einen Eintrag in `company_lecturer_blocks` anlegt. |

---

## 5. Persönlicher Kalender, ICS-Abo & 7-Tage-Vorab-Erinnerung

1. **Persönliche Kalendereinträge (`calendar_events`):** Alle angemeldeten Benutzer können eigene Termine, Blocker oder Vorbereitungszeiten (`title`, `description`, `startDate`, `endDate`, `startTime`, `endTime`, `tone`) über `/api/calendar/events*` direkt im Monats-/Wochenkalender und Tagesinspektor pflegen.
2. **Token-geschützter ICS-Feed (`/api/calendar/ics`):** Exportiert sowohl die rollensichtbaren Kurstermine als auch die eigenen persönlichen Kalendereinträge in `Europe/Berlin`; der Feed-Token lässt sich jederzeit über `POST /api/calendar/ics-token` rotieren.
3. **Automatische 7-Tage-Vorab-Erinnerung, T-3-Zugangsdaten-Erinnerung & Kursstart-Mail (`jobs:flush` / 30s-Scheduler):**
   - **7-Tage-Vorab-Erinnerung (`1–7 Tage` vor Start, `reminderSentAt == null`):** Reiht eine Erinnerungs-E-Mail ausschließlich an den zugewiesenen Dozenten in `jobs` ein und setzt `courses.reminderSentAt`.
   - **T-3-Zugangsdaten-Erinnerung (RAM + `/data/logs/access-reminders.json`, 0 SQLite-Spalten):** Wenn ein Kurs im Status `assigned` in `<= 3` Tagen startet und noch `credentialsProvided = false` (bei `company_credentials`) oder kein `meetingLink` (bei `meeting_link`) vorliegt, sendet der Scheduler genau eine Erinnerung an das Unternehmen und das Management. Der Status wird ausschließlich im Arbeitsspeicher und in `/data/logs/access-reminders.json` gespeichert und nach Abschluss/Erledigung automatisch bereinigt (bei Terminverschiebung wird erneut erinnert).
   - **Kursstart-E-Mail (`0 Tage`, am `firstStartDate`):** Idempotente Start-Benachrichtigung an den Dozenten (`course.start_notification_enqueued`).
   - **Mehrfachauswahl auf `/courses`:** Über Checkboxen lassen sich mehrere Kurse gemeinsam als JSON/ZIP exportieren (`GET /api/export/courses?ids=...`), als Entwürfe veröffentlichen (`PUT /api/courses/bulk`) oder löschen (`DELETE /api/courses/bulk`, inkl. 7-Tage-Firmenprüfung).

---

## 6. Abschluss & Bewertung (1–5 Sterne)

1. **Kursabschluss (`POST /api/courses/:id/complete`):** Ein Kurs im Status `assigned` kann vom zugewiesenen Dozenten, dem Partnerunternehmen oder dem Management auf `completed` gesetzt werden (`IMMEDIATE`-Transaktion, Audit-Log `course.completed`, Outbox-E-Mails).
2. **Inline-Kursbewertung & Anonymisierung:** Management und eigenes Unternehmen geben Bewertungen (`1–5` Sterne + Kommentar) ab. Über `GET /api/ratings?lecturerId=:id` und `GET /api/lecturers/:id` sehen Unternehmen alle Bewertungen eines Dozenten, wobei fremde Unternehmen strikt als `"Verifiziertes Unternehmen"` anonymisiert werden.

---

## 7. 1-Rechnung-pro-Kurs & 8-stufige Fälligkeits-Dringlichkeit

1. **1-Rechnung-pro-Kurs-Regel (`409 COURSE_ALREADY_INVOICED`):**
   - Über **`/finance?invoiceCourseId=<courseId>`** reicht der Dozent eine Rechnungs-PDF (`files.category = 'invoice'`) mit `invoiceNumber`, `amountCents`, optionalem Fälligkeitsdatum (`dueDate`, `YYYY-MM-DD`) und `notes` ein.
   - Pro `courseId` darf höchstens **eine aktive (nicht abgelehnte) Rechnung** (`status` `open` oder `paid`) existieren. Erst wenn eine Rechnung auf `rejected` gesetzt oder gelöscht wurde, kann für denselben Kurs eine korrigierte Rechnung eingereicht werden.
2. **8-stufige Fälligkeits-Dringlichkeit (`computeInvoiceUrgency` in `Europe/Berlin`):**
   - `paid`: Bereits bezahlt (`status = 'paid'`).
   - `rejected`: Abgelehnt (`status = 'rejected'`).
   - `overdue`: Fälligkeitsdatum überschritten (`days < 0`).
   - `immediate`: Heute oder morgen fällig (`0..1` Tage).
   - `very_important`: In `2..3` Tagen fällig.
   - `due_soon`: In `4..7` Tagen fällig.
   - `important`: In `8..14` Tagen fällig.
   - `normal`: In mehr als `14` Tagen fällig oder ohne `dueDate`.
3. **Prüfung & Datenschutz:** `admin` und `manager` markieren Rechnungen als `paid` (`paidAt`, `paidByUserId`) oder `rejected` (mit Prüfnotiz und E-Mail via Outbox). Unternehmen haben keinerlei Zugriff auf Dozentenrechnungen, Honorare oder Margen.

---

## 8. Dateimanager, Ticket-Zuweisung, 12 zweisprachige Wiki-Artikel & Benachrichtigungen

- **Zentraler Dateimanager:** Bündelt `cv`, `qualification`, `invoice`, `material` und `avatar` aus `/data/files` mit Inline-Vorschau (`?inline=1`) und kursübergreifender Materialfreigabe (`sameCourseForId`).
- **Support-Tickets mit Bearbeiter-Zuweisung (`assignedToUserId`):** Tickets (`course`, `billing`, `technical`, `account`; Priorität `normal` / `high`; Status `open` → `in_progress` → `resolved` → `closed`) können von `admin` und `manager` gezielt einem Management-Bearbeiter zugewiesen werden (`assignedToUserId`, sichtbar mit Namen und Avatar).
- **12 zweisprachige Standard-Wiki-Artikel (`DE`/`EN`):** Beim Start (sowie nach einem Dataset-Reset mit `keepWiki: true`) stellt `ensureDefaultWikiArticles` idempotent **12 zweisprachige Leitfäden** über alle 5 Kategorien bereit:
  1. `getting-started-roles` (_Erste Schritte & die 4 Rollen inkl. Dual-Role_)
  2. `lecturer-onboarding-booking` (_Dozenten-Onboarding, Freischaltung & Kursbuchung_)
  3. `courses-templates-labels` (_Kurse, Vorlagen, Klassennamen, Materialien & Themen-Labels_)
  4. `deadlines-blocks-privacy` (_Fristen, Änderungsanträge, Firmensperren & Datenschutzmatrix_)
  5. `calendar-personal-events` (_Kalender, persönliche Termine & ICS-Abo_)
  6. `finance-invoices-due-dates` (_Finanzen, Honorare, 1 Rechnung pro Kurs & Fälligkeiten_)
  7. `import-export-json-zip` (_JSON- & ZIP-Import / Export `luminovia.v1`_)
  8. `support-notifications-settings` (_Support-Tickets, Benachrichtigungen, SMTP & Reset_)
  9. `security-audit-compliance` (_Sicherheit, Audit-Logs & KVM-2-Betrieb_)
  10. `two-sided-ledger-multi-currency` (_Zweiseitiges Finanzbuch AR/AP, Multi-Währung & Monatsabschluss-Export_)
  11. `claim-modes-skills-substitution` (_Vergabemodus, Skill-Matching, Vertretung, Split-Honorar & Sperrzeiten_)
  12. `blueprints-post-publish-lock-storno` (_Kurs-Klonen, Werktags-Generator, Diff-Alarme, Storno & Archiv_)
- **Admin-Einstellungen (`/settings`), RAM-Einladungslinks (`/activate`) & In-App-Glocke (`notifications`):**
  - `admin` verwaltet SMTP inkl. Testmail, `defaultPlatformShareBps`, Standard-Locale/-Theme, Startpasswort und den Datensatz-Reset (`RESET LUMINOVIA`).
  - Einmalige 72h-RAM-Einladungslinks (`/activate?token=...`) ermöglichen passwortfreies Onboarding.
  - Alle Outbox-Ereignisse werden atomar in `notifications` für die Topbar-Glocke gespiegelt.

---

## Rollen × Aktionen (Kurzmatrix)

| Aktion                                             |          `admin`           |        `manager`        |         `company`          |                  `lecturer`                   |
| -------------------------------------------------- | :------------------------: | :---------------------: | :------------------------: | :-------------------------------------------: |
| Kurse, Vorlagen & Themen-Labels verwalten          |      Ja (alle Firmen)      |    Ja (alle Firmen)     |     Ja (eigene Firma)      |            Nur lesen (freigegeb.)             |
| Stellenbörse buchen (`canBookCourses = true`)      |  Mit `isLecturer = true`   | Mit `isLecturer = true` |            Nein            | Ja (freigeschaltet, ungesperrt, konfliktfrei) |
| Persönliche Kalendereinträge & ICS-Feed            |             Ja             |           Ja            |             Ja             |                      Ja                       |
| Kurs absagen (≥ 14 Tage) / abschließen             |      Abschließen: Ja       |     Abschließen: Ja     |  Abschließen (eig. Firma)  |               Ja (eigene Kurse)               |
| Dozent freischalten (`canBookCourses`) & Vergütung |             Ja             |           Ja            |            Nein            |              Nur lesen (eigene)               |
| Bewertungen abgeben / einsehen                     |         Ja (alle)          |        Ja (alle)        | Ja (fremde Firmen anonym.) |                  Ja (eigene)                  |
| Rechnung einreichen (1 aktiv pro Kurs)             |     Ja (für Dozenten)      |    Ja (für Dozenten)    |            Nein            |          Ja (inkl. Fälligkeitsdatum)          |
| Rechnung prüfen (`paid` / `rejected`) / löschen    | Prüfen & Löschen (`admin`) |       Nur prüfen        |            Nein            |                     Nein                      |
| Support-Tickets zuweisen & Wiki bearbeiten         |    Ja (inkl. `DELETE`)     |   Ja (ohne `DELETE`)    |     Nur eigene Tickets     |              Nur eigene Tickets               |
| `/settings`, SMTP, Plattformanteil & Dataset-Reset |             Ja             |          Nein           |            Nein            |                     Nein                      |
