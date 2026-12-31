# End-to-End Operational Workflows

Dieses Dokument beschreibt den vollständigen operativen Lebenszyklus im **Luminovia Management Tool 2027** – von der Dozentenbewerbung über Buchung und Erinnerung bis zur Rechnungszahlung, Support-Abwicklung und Auditierung.

---

## Überblick (Lifecycle Flowchart)

```mermaid
flowchart TD
  A["1. Dozenten-Bewerbung\n(Profil, CV & Qualifikationen)"] --> B["2. Account & Vergütung\n(percent / fixed / daily)"]
  B --> C["3. Kurs anlegen / Vorlage /\nJSON- oder ZIP-Import"]
  C --> D{"Status"}
  D -->|"draft"| C
  D -->|"published (Stellenbörse)"| E["4. Überschneidungs- &\nSperrlisten-Prüfung"]
  D -->|"assigned (direkt)"| G["6. 7-Tage-Erinnerung\n(reminderSentAt · Outbox)"]
  E -->|"confirmTerms = true"| F["5. Atomare Buchung\n(IMMEDIATE Tx + E-Mail)"]
  F --> G
  F -.->|"Storno ≥ 14 Tage vor Start"| D
  E -.->|"Firmen-Löschung ≥ 7 Tage vor Start"| X["Gelöscht / Storniert"]
  G --> H["7. Durchführung & Abschluss\n(status = completed)"]
  H --> I["8. Bewertung (1–5 Sterne)\n+ E-Mail via Outbox"]
  H --> J["9. Rechnungs-PDF-Upload\n(status = open)"]
  J --> K{"Management-Prüfung"}
  K -->|"Bezahlt"| L["status = paid\n(paidAt · Audit-Log · E-Mail)"]
  K -->|"Abgelehnt"| M["status = rejected\n(Begründung · E-Mail)"]
```

---

## 1. Dozenten-Bewerbung & Account-Erstellung

1. **Bewerbungs- & Profilpflege:** Dozenten reichen Unterlagen ein; das Management legt den Benutzeraccount (`role: 'lecturer'`) an (inkl. Passwort-Hashing via **Argon2id** außerhalb der SQLite-Transaktion).
2. **Stammdaten & Dateien:** Im Bereich **Mein Profil** bzw. **Dozenten & Firmen** pflegen Dozenten `headline`, `bio`, `qualificationsText`, `skills`, `phone`, `city` und `website` und laden Lebenslauf (`category: 'cv'`) sowie Zertifikate (`category: 'qualification'`) in den privaten Speicher `/data/files` hoch.
3. **Individuelle Vergütungsregel:** Das Management legt je Dozent die Standardvergütung in `lecturer_profiles` fest:
   - `percent`: Prozentanteil am Kurspreis in **Basispunkten** (`5000` = `50,00 %`, gerundet auf ganze Cent).
   - `fixed`: Fester Betrag in **Cent** pro Kurs (z. B. `120000` = `1.200,00 €`).
   - `daily`: Tagessatz in **Cent** × inklusive Kurstage (`totalDays`, z. B. `65000` × 3 = `1.950,00 €`).

Auf Kursebene kann `lecturerPayoutMode` auf `auto` (nutzt Dozenten-Standard) oder explizit auf `percent`, `fixed` bzw. `daily` überschrieben werden.

---

## 2. Kursanlage, Vorlagen & Import

Kurse (`courses`) bestehen aus mindestens einer Terminsession (`course_sessions` mit `startDate`, `endDate`, `startTime`, `endTime`, `label`).

- **3-Schritt-Wizard:**
  1. _Grunddaten & Vorlage:_ Titel, Beschreibung, Unternehmen, Klausur-/Zertifizierungspflicht oder Übernahme einer `course_templates`-Vorlage.
  2. _Termine & Zugang:_ Ein oder mehrere Terminzeiträume (`YYYY-MM-DD`, `Europe/Berlin`) sowie Zugangsart (`company_credentials` oder `meeting_link`).
  3. _Vergütung & Veröffentlichung:_ Kurspreis (Cent, nur `admin`/`company`), optionale Vergütungs-Überschreibung, interne Notizen (nur `admin`) und Zielstatus (`draft`, `published` oder direkt `assigned`). Optional kann der Kurs direkt als Vorlage gespeichert werden (`saveAsTemplate: true`).
- **Geführter JSON-/ZIP-Import (`luminovia.v1`):** Vorschau, Validierung, Zuordnung zu Unternehmen/Dozent und globaler/individueller Zielmodus (`draft`, `published`, `assigned`, `template`). Details siehe [json-schemas.md](./json-schemas.md).

---

## 3. Stellenbörse, Überschneidungs- & Sperrlisten-Prüfung

1. **Sichtbarkeit:** Veröffentlichte Kurse (`status = 'published'`) erscheinen in der Stellenbörse.
2. **Unternehmens-Dozenten-Sperre:** Einträge in `company_lecturer_blocks` (`companyId`, `lecturerId`) blenden sämtliche offenen Kurse dieses Unternehmens für den gesperrten Dozenten aus und verhindern eine Buchung serverseitig.
3. **Kalender-Überschneidungsprüfung (`sessionsOverlap`):**
   - Mehrtägige Sessions kollidieren, sobald sich ihre Datumsbereiche (`YYYY-MM-DD`) überschneiden.
   - Eintägige Sessions am selben Tag vergleichen zusätzlich ihre Uhrzeitintervalle (`HH:mm`).
4. **Verbindliche Übernahme (`claimCourseSchema`):**
   - Der Dozent muss explizit **`confirmTerms: true`** setzen.
   - Die Zuweisung läuft in einer **synchronen `IMMEDIATE`-SQLite-Transaktion**: Status wechselt auf `assigned`, `lecturerId` und `termsConfirmedAt` werden gesetzt, `lecturerFeeCents` wird in Cent berechnet, ein `audit_logs`-Eintrag sowie Outbox-E-Mails (`jobs`) für Management und Unternehmen werden atomar erzeugt.

---

## 4. Fristen: Stornierung, Löschung & Ablehnung

Die Fristen sind zentral in [`shared/utils/dates.ts`](../shared/utils/dates.ts) definiert und werden relativ zum aktuellen Datum in **`Europe/Berlin`** gegen `courses.firstStartDate` berechnet:

| Aktion                          | Frist / Konstante                                                    | Regel                                                                                                                                                                   |
| ------------------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Dozent sagt Kurs ab**         | **`14 Tage`** vor Kursstart (`LECTURER_CANCEL_MIN_DAYS_BEFORE = 14`) | Dozenten können zugewiesene Kurse nur bis mindestens 14 Kalendertage vor `firstStartDate` stornieren/freigeben.                                                         |
| **Unternehmen löscht Kurs**     | **`7 Tage`** vor Kursstart (`COMPANY_DELETE_MIN_DAYS_BEFORE = 7`)    | Unternehmen können veröffentlichte Kurse nur bis mindestens 7 Kalendertage vor `firstStartDate` löschen.                                                                |
| **Dozent ablehnen (& sperren)** | Jederzeit durch `admin` / berechtigtes `company`                     | Über `rejectLecturerSchema` mit optionaler Begründung (`reason`) und Schalter `blockLecturer: true`, der automatisch einen Eintrag in `company_lecturer_blocks` anlegt. |

---

## 5. Automatische 7-Tage-Vorab-Erinnerung & Kursstart-Mail

Der Scheduler (`jobs:flush` / 30s-Laufzeitprüfung) identifiziert zugewiesene Kurse (`status = 'assigned'`), deren `firstStartDate` in `Europe/Berlin` erreicht oder innerhalb der nächsten **7 Tage** liegt:

1. **7-Tage-Vorab-Erinnerung (`1–7 Tage` vor Start, `reminderSentAt` noch `null`):** In einer `IMMEDIATE`-Transaktion wird eine E-Mail (`email:send`) inkl. Vorbereitungshinweis, Terminen, Zugangsart/Meeting-Link und Kursdetails ausschließlich an den Dozenten (nicht an das Unternehmen) in `jobs` eingestellt und `courses.reminderSentAt` gesetzt.
2. **Kursstart-E-Mail (`0 Tage`, also am `firstStartDate`):** Am Starttag wird eine separate, idempotente `Kursstart heute`-Mail ausschließlich an den zugewiesenen Dozenten in `jobs` eingestellt (`audit_logs`-Aktion `course.start_notification_enqueued` verhindert Doppelversand pro `{lecturerId, firstStartDate}`).
3. Die Zustellung erfolgt asynchron via `nodemailer` mit exponentiellem Backoff bei temporären SMTP-Fehlern.

---

## 6. Abschluss & Bewertung (1–5 Sterne)

1. **Kursabschluss (`POST /api/courses/:id/complete`):** Ein Kurs im Status `assigned` kann vom **zugewiesenen Dozenten (`lecturer`)**, dem **eigentlichen Partnerunternehmen (`company`)** oder dem **Management (`admin`)** auf `status = 'completed'` gesetzt werden (sichtbar in Auslastungs- und Finanzkennzahlen). Der Vorgang läuft in einer `IMMEDIATE`-Transaktion, erzeugt einen `audit_logs`-Eintrag (`course.completed`) und benachrichtigt Unternehmen sowie aktive Admins per Outbox-E-Mail.
2. **Inline-Kursbewertung:** Berechtigte Rollen (`admin`, eigenes `company`) können eine **Bewertung** (`ratings`: `stars` 1–5, `comment`, zugehöriger `lecturerId`, optional `courseId`) direkt inline am abgeschlossenen Kurs bzw. im Verzeichnis abgeben.
3. **Bewertungssichtbarkeit & Firmen-Anonymisierung:**
   - Über `GET /api/ratings?lecturerId=:id` und `GET /api/lecturers/:id` sehen Unternehmen **sämtliche Bewertungen und Durchschnittswerte** eines Dozenten zur fundierten Qualitätsbeurteilung.
   - Bewertungen **fremder Unternehmen** werden dabei auf DAO-Ebene strikt anonymisiert (`companyId: null`, `companyName: "Verifiziertes Unternehmen"`, `courseId: null`, `courseCode: null`, `authorUserId: null`, `authorName: "Verifiziertes Unternehmen"`). Ohne `lecturerId`-Filter (`GET /api/ratings`) sieht ein Unternehmen ausschließlich eigene Bewertungen.
4. Jede neue Bewertung löst atomar eine E-Mail-Benachrichtigung an den Dozenten über die Outbox (`jobs`) sowie einen Audit-Log-Eintrag aus.

---

## 7. Rechnungs-PDF-Upload & „Bezahlt“-Workflow

1. **Direkt-Shortcut & Einreichung (Dozent):** Aus einem Kurs heraus führt der Shortcut **`/finance?invoiceCourseId=<courseId>`** direkt in den Bereich **Finanzen & Rechnungen** mit vorausgewählter Kursverknüpfung (`courseId`). Dort lädt der Dozent eine Rechnungs-PDF (`files.category = 'invoice'`) hoch und verknüpft sie mit `invoiceNumber`, `amountCents`, optional `courseId` und `notes`. Der Startstatus ist **`open`**.
2. **Prüfung (Management / `admin`):**
   - **Bezahlt markieren (`status = 'paid'`):** Setzt `paidAt` (UTC ISO-8601) und `paidByUserId`, protokolliert den Vorgang in `audit_logs` und reiht eine Bestätigungs-E-Mail an den Dozenten in `jobs` ein.
   - **Ablehnen (`status = 'rejected'`):** Speichert Prüfnotiz (`notes`), protokolliert im Audit-Log und informiert den Dozenten asynchron per E-Mail.
3. **Datenschutz:** Unternehmen sehen weder Dozentenrechnungen noch `lecturerFeeCents` oder die Luminovia-Marge (`marginCents`).

---

## 8. Zentraler Admin-Dateimanager, Support-Tickets, Wiki & Audit-Logs

- **Zentraler Dateimanager (Admin-Tab):** Das Management verfügt über einen zentralen Dateimanager-Tab, der sämtliche hochgeladenen Dateien aus `/data/files` (`cv`, `qualification`, `invoice`, `material`) über `GET /api/files` filterbar auflistet sowie Uploads (`POST /api/files/upload`), RBAC-geschützte Downloads (`GET /api/files/:id`) und Löschungen (`DELETE /api/files/:id`) bündelt.
- **Support-Tickets (`support_tickets` / `support_messages`):**
  - Kategorien: `course`, `billing`, `technical`, `account`.
  - Prioritäten: `normal`, `high`.
  - Status-Workflow: `open` → `in_progress` → `resolved` → `closed`.
  - Rückmeldungen und Statuswechsel laufen im Thread und benachrichtigen per Outbox-E-Mail.
- **Zweisprachiges Wiki (`wiki_articles`):** Artikel besitzen parallele `DE`/`EN`-Felder (`titleDe`/`titleEn`, `summaryDe`/`summaryEn`, `bodyDe`/`bodyEn`) in den Kategorien `workflow`, `lecturers`, `companies`, `billing` und `import_export`.
- **Admin-Einstellungen (`/settings`), RAM-Einladungslinks (`/activate`) & Passwortwechsel (`/profile`):**
  - Unter **`/settings`** pflegt das Management `system_settings` (SMTP-Relay inkl. Live-Testmail `POST /api/admin/settings/smtp-test`, Standard-Sprache/`colorMode`, optionales Startpasswort) sowie den geschützten Datensatz-Reset (`POST /api/admin/dataset/reset`, exakte Eingabe **`RESET LUMINOVIA`**).
  - Neue Benutzer können ohne Passwort angelegt oder über **`POST /api/users/:id/invite`** erneut eingeladen werden: Ein **einmaliger, 72 Stunden gültiger RAM-Einladungstoken** führt auf **`/activate?token=...`**, wo das Passwort per Argon2id gesetzt und die Session automatisch eröffnet wird.
  - Angemeldete Benutzer aller Rollen ändern ihr eigenes Passwort unter **`/profile`** (`POST /api/profile/password`), wobei `sessionVersion` erhöht und das aktive Cookie neu versiegelt wird.
  - Das TypeScript-CLI **`bun run cms`** ([`scripts/cms.ts`](../scripts/cms.ts)) unterstützt `--json` sowie lokalen DAO- und Remote-HTTP-Modus (`--url`).
- **In-App-Benachrichtigungsglocke (`notifications`):** Alle transaktionalen E-Mail-Outbox-Ereignisse (`jobs` — inkl. Ausschreibungen/Job-Board-Meldungen, Kursbuchungen, Re-Openings nach Absage/Ablehnung, Erinnerungen, Bewertungen, Rechnungen und Support-Tickets) werden atomar in der kompakten Tabelle `notifications` für betroffene aktive Benutzer gespiegelt (inkl. Mapping von `company.contactEmail` auf zugehörige Firmen-Accounts und Deduplizierung pro Transaktion). Die Topbar-Glocke (`NotificationBellSlideover.vue`) zeigt den Live-Unread-Badge, Filter (`Alle`/`Ungelesen`), Einzel-Toggle (Gelesen/Ungelesen), `Alle als gelesen markieren` und `Gelesene löschen`.
- **Unveränderliche Audit-Logs (`audit_logs`):** Alle Buchungen, Kursabschlüsse, Stornos, Sperren, Vergütungsänderungen, Rechnungsstatuswechsel, Einstellungsänderungen, Datensatz-Resets, Importe/Exporte und Benutzerverwaltungsaktionen werden append-only mit Akteur, Rolle, Entität, Zusammenfassung und UTC-Zeitstempel gespeichert.

---

## Rollen × Aktionen (Kurzmatrix)

| Aktion                                         |       `admin`        |          `company`          |                `lecturer`                |
| ---------------------------------------------- | :------------------: | :-------------------------: | :--------------------------------------: |
| Kurse anlegen / Vorlagen verwalten             |   Ja (alle Firmen)   |      Ja (eigene Firma)      |                   Nein                   |
| Stellenbörse einsehen & Kurs übernehmen        |          —           |            Nein             | Ja (nicht gesperrt, überschneidungsfrei) |
| Kurs absagen (≥ 14 Tage vorher)                |          —           |              —              |            Ja (eigene Kurse)             |
| Kurs als abgeschlossen markieren               |          Ja          |      Ja (eigene Firma)      |            Ja (eigene Kurse)             |
| Kurs löschen (≥ 7 Tage vorher)                 |          Ja          | Ja (eigene veröffentlichte) |                   Nein                   |
| Dozent für Firma sperren                       |          Ja          |      Ja (eigene Firma)      |                   Nein                   |
| Individuelle Vergütung pflegen                 |          Ja          |            Nein             |            Nur lesen (eigene)            |
| Bewertungen abgeben (1–5 Sterne, inline)       |          Ja          |      Ja (eigene Kurse)      |                   Nein                   |
| Bewertungen eines Dozenten einsehen            |      Ja (alle)       | Ja (fremde Firmen anonym.)  |               Ja (eigene)                |
| Rechnungs-PDF hochladen                        |  Ja (für Dozenten)   |            Nein             |  Ja (inkl. `/finance?invoiceCourseId`)   |
| Rechnung als „Bezahlt“ / „Abgelehnt“ markieren |          Ja          |            Nein             |                   Nein                   |
| Zentraler Dateimanager (alle Kategorien)       |          Ja          |   Nur CVs/Zert./eig. Mat.   |      Eigene Dateien & Kursmaterial       |
| JSON/ZIP Import & Audit-Logs                   |          Ja          |  Rollengefilterter Export   |         Rollengefilterter Export         |
| Support-Tickets & Wiki lesen                   | Ja (Wiki editierbar) |     Ja (eigene Tickets)     |           Ja (eigene Tickets)            |
