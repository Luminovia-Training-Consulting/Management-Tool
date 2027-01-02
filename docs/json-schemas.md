# JSON & ZIP Schemas (`luminovia.v1`)

Dieses Dokument spezifiziert das einheitliche, API-konforme Austauschformat **`luminovia.v1`** gemäß [`shared/schemas/import-export.ts`](../shared/schemas/import-export.ts), [`shared/schemas/courses.ts`](../shared/schemas/courses.ts), [`shared/schemas/common.ts`](../shared/schemas/common.ts) und [`shared/utils/zip.ts`](../shared/utils/zip.ts). Es werden ausschließlich saubere `luminovia.v1`-JSON- und -ZIP-Payloads unterstützt (keine veralteten Fremd- oder Legacy-Formate).

---

## 1. Envelope-Format & Entitäten

Jeder Export und universelle Entitäts-Import verwendet den standardisierten `luminovia.v1` JSON-Umschlag:

```json
{
  "schemaVersion": "luminovia.v1",
  "entity": "courses",
  "exportedAt": "2027-03-01T09:00:00.000Z",
  "items": []
}
```

- **`schemaVersion`**: Konstant `"luminovia.v1"` (`IMPORT_EXPORT_SCHEMA_VERSION`). Beim Import optional, wenn gesetzt aber strikt `"luminovia.v1"`.
- **`entity`**:
  - **`EXPORT_ENTITIES`** (`GET /api/export/:entity`, 11 Entitäten):
    `courses` | `templates` | `companies` | `lecturers` | `finance` | `invoices` | `logs` | `ratings` | `tickets` | `wiki` | `bundle`
  - **`UNIVERSAL_IMPORT_ENTITIES`** (`POST /api/import/entity`, 10 Entitäten):
    `courses` | `templates` | `companies` | `lecturers` | `invoices` | `ratings` | `tickets` | `wiki` | `logs` | `bundle` _(Hinweis: `finance` ist eine aggregierte KPI-Auswertung und daher bewusst export-only.)_
- **`items`** (beim Kurs-Import alternativ **`courses`**): Array der Datensätze für Listen-Entitäten.
- **`data`**: Objekt-Payload für strukturierte Entitäten wie `finance`, `logs` (`{ auditLogs, jobs }`) und `bundle`.

### Datenschutz beim Export

Alle JSON- und ZIP-Exporte durchlaufen exakt dieselbe serverseitige **5-Rollen-Datenschutzmatrix** aus [AGENTS.md](../AGENTS.md) wie die REST-API:

- `admin` & `manager`: vollständige Felder inkl. `companyPriceCents`, `lecturerFeeCents`, `marginCents`, `platformSharePercent`, `internalNotes`.
- `company`: eigene Datensätze mit `companyPriceCents`; ohne `lecturerFeeCents`, `marginCents`, `platformSharePercent`, `internalNotes`.
- `lecturer`: eigene bzw. nicht gesperrte Datensätze mit `lecturerFeeCents`; ohne `companyPriceCents`, `marginCents`, `platformSharePercent`, `internalNotes`.

> **Import-Härtung (`v2027.6.0`):** JSON-Import-Endpunkte nutzen begrenzte Body-Streams (`413 PAYLOAD_TOO_LARGE`, 22 MB) und BOM-sicheres Parsing. Der ZIP-Reader erzwingt max. 65.535 Einträge sowie Dekompressions-Budgetschutz. `skipDuplicates` wird vor der automatischen Unternehmensanlage ausgewertet, und im Modus `published` erfolgt kein automatisches Dozenten-Provisioning.

---

## 2. Kurs-Import (`importCourseItemSchema`) & Automatische Stammdaten-Anlage

| Feld                                            | Typ              | Pflicht | Standard / Einschränkung                                                         |
| ----------------------------------------------- | ---------------- | :-----: | -------------------------------------------------------------------------------- |
| `clientKey`                                     | `string`         |  Nein   | 1–120 Zeichen (UI-/Vorschau-Referenz)                                            |
| `sourceFile`                                    | `string`         |  Nein   | max. 260 Zeichen (Pfad innerhalb eines ZIP-Archivs)                              |
| `courseCode`                                    | `string`         |  Nein   | max. 40 Zeichen (wird sonst automatisch als `KRS-YYYY-XXXX` vergeben)            |
| `title`                                         | `string`         |   Ja    | 2–200 Zeichen                                                                    |
| `description`                                   | `string`         |   Ja    | 1–8000 Zeichen                                                                   |
| `className`                                     | `string`         |  Nein   | `""` (max. 120 Zeichen, z. B. Kohorten- oder Klassenkürzel)                      |
| `labels`                                        | `string[]`       |  Nein   | `[]` (bis zu 20 Themen-Tags à 1–60 Zeichen; fehlende Labels werden angelegt)     |
| `companyCode` / `companyName` / `companyId`     | `string`         |  Nein   | Zuordnung per Code, Name oder ID (Management-Importe legen neue Firmen auto. an) |
| `lecturerEmail` / `lecturerName` / `lecturerId` | `string`         |  Nein   | Zuordnung zu aktivem Dozenten per E-Mail, Name oder ID                           |
| `requiresExam`                                  | `boolean`        |  Nein   | `false`                                                                          |
| `requiresCertification`                         | `boolean`        |  Nein   | `false`                                                                          |
| `accessType`                                    | enum             |  Nein   | `'company_credentials'` (default) \| `'meeting_link'`                            |
| `credentialsProvided`                           | `boolean`        |  Nein   | `false`                                                                          |
| `meetingLink`                                   | `string \| null` |  Nein   | max. 500 Zeichen                                                                 |
| `companyPriceCents`                             | `int`            |  Nein   | `0` (`0..500_000_000` Cent)                                                      |
| `lecturerPayoutMode`                            | enum             |  Nein   | `'auto'` (default) \| `'percent'` \| `'fixed'` \| `'daily'`                      |
| `lecturerPayoutValue`                           | `int \| null`    |  Nein   | `percent`: Basispunkte (`5000` = 50 %); `fixed`/`daily`: Cent (`0..100_000_000`) |
| `seniorLecturerPayoutValue`                     | `int \| null`    |  Nein   | Optionale Vergütung für `senior_lecturer` (Standard `6250` = 62,5 % bzw. Fix)    |
| `companyContactPerson` / `companyContactEmail`  | `string`         |  Nein   | Optionale Ansprechpartner-/E-Mail-Metadaten (inkl. Companion-Enrichment)         |
| `lecturerRole`                                  | enum             |  Nein   | `'lecturer'` \| `'senior_lecturer'` (für automatische Account-Anlage)            |
| `internalNotes`                                 | `string`         |  Nein   | `""` (max. 4000 Zeichen)                                                         |
| `sessions`                                      | `Session[]`      |   Ja    | Mindestens 1 Eintrag (`endDate >= startDate`)                                    |
| `currency`                                      | enum             |  Nein   | `'EUR'` (default) \| `'USD'` \| `'AUD'` \| `'CHF'`                               |
| `claimMode`                                     | enum             |  Nein   | `'instant'` (default) \| `'apply'` (1-Klick-Bewerbung, Admin bestätigt)          |
| `freeCancellationUntil`                         | `string \| null` |  Nein   | Optionales `YYYY-MM-DD`-Datum für kostenfreie Stornierung                        |
| `clientBillingStatus` _(Export)_                | enum             |  Nein   | `'unbilled'` \| `'invoiced'` \| `'paid'` (strikt vor Dozenten verborgen)         |
| `cancellationBilling` _(Export)_                | enum             |  Nein   | `'none'` \| `'billable'` \| `'no_fee'`                                           |
| `deliveryNote` _(Export)_                       | `string`         |  Nein   | Optionaler Durchführungsvermerk beim 1-Klick-Abschluss                           |
| `archivedAt` _(Export)_                         | `string \| null` |  Nein   | UTC-ISO-Zeitstempel bei Soft-Archivierung (`includeArchived: true` im Export)    |
| `targetMode`                                    | enum             |  Nein   | `'draft'` \| `'published'` \| `'assigned'` \| `'template'`                       |

### Automatische Label-, Firmen- & Account-Anlage + Import-Bericht (`import_report`)

1. **Themen-Labels (`ensureLabelsExistInTx`):** Alle in `labels` übergebenen Tags werden getrimmt, case-insensitiv dedupliziert und automatisch mit konsistentem Farbton in `course_labels` angelegt.
2. **Partnerunternehmen & Konten (`course-import.dao.ts`):** Companion-Dateien (`companies`, `lecturers`, `bundle`) in Multi-JSON-ZIPs reichern Kurse vorab an (`enrichCoursesWithCompanionEntities`). Beim Management-Import können fehlende Unternehmen, Unternehmens-Logins (`role: 'company'`) sowie Dozenten-/`senior_lecturer`-Accounts (`autoCreateCompanies`, `autoCreateCompanyAccounts`, `autoCreateLecturers`) atomar angelegt oder per `ignoreFileLecturers: true` übersprungen werden.
3. **Savepoint-Fehlerisolation, `courseCode`-Verknüpfung & `import_report`:** Mit `continueOnError: true` läuft jeder Datensatz im eigenen Drizzle-Savepoint (`tx.transaction((sp) => ...)`). Duplikate lassen sich über `skipDuplicates: true` überspringen; UTF-8-BOM wird vor dem Parsen automatisch entfernt (`parse.post.ts`, `entity.post.ts`, `auto-import.dao.ts`, `scripts/cms.ts`). Im Bundle-Import verknüpfen Rechnungen und Bewertungen Kurse zusätzlich per `courseCode`-Fallback; Nicht-Admins können keine `admin`/`manager`-Konten erzeugen. Jeder Durchlauf liefert ein herunterladbares `luminovia.v1`-Objekt (`entity: "import_report"`) mit `summary` (`imported`, `skipped`, `failed`, `createdCompanies`, `createdAccounts`) und Einzelgründen je Kurs inkl. Schema-Parse-Fehlern.

### Session-Objekt (`courseSessionSchema`)

| Feld         | Typ              | Pflicht | Format / Standard                                      |
| ------------ | ---------------- | :-----: | ------------------------------------------------------ |
| `id`         | `string`         |  Nein   | Optionaler Schlüssel                                   |
| `startDate`  | `string`         |   Ja    | `YYYY-MM-DD` (gültiges Kalenderdatum, `Europe/Berlin`) |
| `endDate`    | `string`         |   Ja    | `YYYY-MM-DD`, muss `>= startDate` sein                 |
| `startTime`  | `string`         |  Nein   | `HH:mm` (Standard `'09:00'`)                           |
| `endTime`    | `string`         |  Nein   | `HH:mm` (Standard `'17:00'`)                           |
| `label`      | `string`         |  Nein   | max. 160 Zeichen (Standard `""`)                       |
| `lecturerId` | `string \| null` |  Nein   | Optionaler Vertretungsdozent für diesen Einzeltermin   |

### Monatsabschluss-Export (`GET /api/export/accounting?month=YYYY-MM`)

Liefert ein ZIP-Archiv (`application/zip`, ausschließlich `management`) mit:

- `courses-ledger-YYYY-MM.csv` (UTF-8 mit BOM `\uFEFF`, debitorenseitiger Kurs- & Margen-Überblick)
- `lecturer-invoices-YYYY-MM.csv` (UTF-8 mit BOM `\uFEFF`, kreditorenseitige Dozentenrechnungen inkl. Prüfstatus & Abweichungs-Flag)
- `manifest.json` (Export-Zeitstempel, Zeitraum, Summen & Metadaten)
- `invoices/*.pdf` (alle im Zeitraum angehängten Rechnungs-PDFs)

---

## 3. Beispiel-Payloads (`luminovia.v1`)

### 3.1 `courses` (Import- & Export-Beispiel)

```json
{
  "schemaVersion": "luminovia.v1",
  "entity": "courses",
  "items": [
    {
      "title": "TypeScript & Nuxt 4 Architektur",
      "description": "Praxis-Workshop zu Nuxt 4, Tailwind CSS v4, Drizzle ORM und Bun SQLite.",
      "className": "TS-2027-A",
      "labels": ["TypeScript", "Nuxt 4", "SQLite"],
      "companyCode": "MUSTER",
      "requiresExam": true,
      "requiresCertification": true,
      "accessType": "meeting_link",
      "credentialsProvided": false,
      "meetingLink": "https://meet.luminovia.example/ts-nuxt4",
      "companyPriceCents": 400000,
      "lecturerPayoutMode": "auto",
      "sessions": [
        {
          "startDate": "2027-03-15",
          "endDate": "2027-03-16",
          "startTime": "09:00",
          "endTime": "16:30",
          "label": "Modul 1 & 2"
        }
      ]
    }
  ]
}
```

### 3.2 `templates` (Kursvorlagen)

```json
{
  "schemaVersion": "luminovia.v1",
  "entity": "templates",
  "exportedAt": "2027-03-01T09:00:00.000Z",
  "items": [
    {
      "id": "tpl-ts-arch-01",
      "companyId": "comp-muster",
      "title": "TypeScript & Nuxt 4 Architektur",
      "description": "Standard-Workshop (2 Tage) inkl. Architektur-Prüfung.",
      "className": "TS-CORE",
      "labels": ["TypeScript", "Architecture"],
      "requiresExam": true,
      "requiresCertification": true,
      "accessType": "meeting_link",
      "credentialsProvided": false,
      "meetingLink": "https://meet.luminovia.example/ts-nuxt4",
      "companyPriceCents": 400000,
      "lecturerPayoutOverrideMode": "daily",
      "lecturerPayoutOverrideValue": 90000,
      "defaultSessions": [
        {
          "startDate": "2027-04-12",
          "endDate": "2027-04-13",
          "startTime": "09:00",
          "endTime": "16:30",
          "label": "Tag 1 & 2"
        }
      ],
      "internalNotes": "Vorab-Repo 48h vorher teilen."
    }
  ]
}
```

### 3.3 `companies` (Export & Roundtrip-Import)

Export für `management` und `company` (für `company` auf das eigene Unternehmen begrenzt; `lecturer` erhält `403 FORBIDDEN`). **Roundtrip-Import für `management`** (`admin` & `manager`):

```json
{
  "schemaVersion": "luminovia.v1",
  "entity": "companies",
  "exportedAt": "2027-03-01T09:00:00.000Z",
  "items": [
    {
      "id": "comp-muster",
      "code": "MUSTER",
      "name": "Musterunternehmen GmbH",
      "labelTone": "blue",
      "contactPerson": "Max Mustermann",
      "contactEmail": "unternehmen@luminovia.de",
      "phone": "+49 40 123456",
      "website": "https://musterfirma.example",
      "address": "Hamburg",
      "defaultHasCredentials": true,
      "courseCount": 5,
      "blockedLecturerIds": []
    }
  ]
}
```

### 3.4 `lecturers` (Export & Roundtrip-Import)

Export (`GET /api/export/lecturers`) ausschließlich für `management` (`company`/`lecturer`/`senior_lecturer` → `403 FORBIDDEN`). **Roundtrip-Import (`POST /api/import/entity` sowie `bundle`) für `management`** (ohne `passwordHash` im Export; neu angelegte Dozenten-Konten erhalten ein sicheres Argon2id-Startpasswort):

```json
{
  "schemaVersion": "luminovia.v1",
  "entity": "lecturers",
  "exportedAt": "2027-03-01T09:00:00.000Z",
  "items": [
    {
      "id": "usr-dozent-1",
      "email": "dozent@luminovia.de",
      "name": "Dr. Anna Weber",
      "isActive": true,
      "canBookCourses": true,
      "headline": "Senior Cloud & TypeScript Trainerin",
      "bio": "Langjährige Praxis in Nuxt 4 und SQLite.",
      "qualificationsText": "M.Sc. Informatik",
      "skills": ["TypeScript", "Nuxt 4", "SQLite"],
      "phone": "+49 40 987654",
      "city": "Hamburg",
      "website": "https://anna-weber.example",
      "payoutMode": "percent",
      "payoutValue": 5000,
      "avgRating": 4.9,
      "ratingCount": 7,
      "assignedCoursesCount": 4,
      "blockedByCompanyIds": []
    }
  ]
}
```

### 3.5 `finance` (Export-Only KPI-Zusammenfassung)

`GET /api/export/finance` liefert das rollenspezifische Zusammenfassungsobjekt unter `data` (`AdminFinanceSummaryDto`, `CompanyFinanceSummaryDto` oder `LecturerFinanceSummaryDto`):

```json
{
  "schemaVersion": "luminovia.v1",
  "entity": "finance",
  "exportedAt": "2027-03-01T09:00:00.000Z",
  "data": {
    "role": "admin",
    "year": null,
    "totalRevenueCents": 1200000,
    "totalLecturerFeesCents": 600000,
    "totalProfitCents": 600000,
    "totalCourses": 3,
    "openInvoicesCount": 1,
    "openInvoicesCents": 200000,
    "paidInvoicesCents": 400000,
    "avgRating": 4.9,
    "perLecturer": [],
    "perCompany": [],
    "monthlySeries": []
  }
}
```

### 3.6 `invoices` (Rechnungen inkl. `dueDate` & `urgency`)

```json
{
  "schemaVersion": "luminovia.v1",
  "entity": "invoices",
  "exportedAt": "2027-03-20T10:15:00.000Z",
  "items": [
    {
      "id": "inv-2027-009",
      "invoiceNumber": "RE-2027-0042",
      "lecturerId": "usr-dozent-1",
      "courseId": "crs-2027-014",
      "fileId": "file-inv-pdf-009",
      "amountCents": 200000,
      "status": "paid",
      "dueDate": "2027-03-31",
      "urgency": "paid",
      "notes": "Geprüft und überwiesen",
      "paidAt": "2027-03-22T08:30:00.000Z",
      "createdAt": "2027-03-17T14:00:00.000Z"
    }
  ]
}
```

### 3.7 `logs` (Audit-Protokolle & Outbox-Jobs)

Nur für `management` (`403 FORBIDDEN` für `company` und `lecturer`). Exportiert bis zu 500 Audit-Einträge und 500 Jobs unter `data`:

```json
{
  "schemaVersion": "luminovia.v1",
  "entity": "logs",
  "exportedAt": "2027-03-22T09:00:00.000Z",
  "data": {
    "auditLogs": [
      {
        "id": "log-0192",
        "actorUserId": "usr-admin-1",
        "actorEmail": "admin@luminovia.de",
        "actorRole": "admin",
        "action": "invoice.status_updated",
        "entityType": "invoice",
        "entityId": "inv-2027-009",
        "summary": "Updated invoice RE-2027-0042 to paid",
        "details": { "status": "paid", "paidAt": "2027-03-22T08:30:00.000Z" },
        "createdAt": "2027-03-22T08:30:00.000Z"
      }
    ],
    "jobs": []
  }
}
```

### 3.8 Guided Import Execution Request (`executeImportRequestSchema`)

Maximal **500 Items** pro Aufruf (`POST /api/import/execute`). Dreistufige Überschreibungs-Priorität: `item.override*` → `global*` → Dateiwert:

```json
{
  "globalTargetMode": "draft",
  "globalCompanyId": "comp-muster",
  "globalLecturerId": null,
  "items": [
    {
      "clientKey": "zip-row-1",
      "sourceFile": "courses/2027-q1.json",
      "selected": true,
      "overrideTargetMode": "published",
      "title": "TypeScript & Nuxt 4 Architektur",
      "description": "Praxis-Workshop zu Nuxt 4, Tailwind CSS v4, Drizzle ORM und Bun SQLite.",
      "className": "TS-2027-A",
      "labels": ["TypeScript", "Nuxt 4"],
      "companyPriceCents": 400000,
      "lecturerPayoutMode": "auto",
      "sessions": [
        {
          "startDate": "2027-03-15",
          "endDate": "2027-03-16",
          "startTime": "09:00",
          "endTime": "16:30",
          "label": "Modul 1 & 2"
        }
      ]
    }
  ]
}
```

### 3.9 Universeller Roundtrip-Import (`POST /api/import/entity`)

Akzeptiert entweder **`multipart/form-data`** (`file` als `.json`, max. **20 MB**) oder **`application/json`** (direkt als `universalEntityImportSchema`-Envelope oder gewrappt in `{ "json": ... }`). Die gesamte Operation läuft in einer synchronen `IMMEDIATE`-Transaktion und schreibt einen Audit-Log-Eintrag (`import.entity_executed`):

| `entity`    | Quellfeld | Rollenrechte / Verhalten                                                                                                                                                                             |
| ----------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `courses`   | `items`   | `management`, `company` (`lecturer` → `403 FORBIDDEN`) — legt Kurse inkl. Sessions, `className`, Auto-Labels & Firmen-/Dozentenauflösung an                                                          |
| `templates` | `items`   | `management`, `company` (`lecturer` → `403 FORBIDDEN`) — legt Kursvorlagen inkl. `className` & Auto-Labels an                                                                                        |
| `companies` | `items`   | `management` (`company`/`lecturer` → `403 FORBIDDEN`) — legt/aktualisiert Partnerunternehmen per `code` (`createCompanySchema`)                                                                      |
| `lecturers` | `items`   | `management` (`company`/`lecturer` → `403 FORBIDDEN`) — legt/aktualisiert Dozentenkonten & Profile per `email`                                                                                       |
| `invoices`  | `items`   | `management`, `lecturer` (`company` → `403 FORBIDDEN`) — importiert Rechnungsdatensätze (`status`, `dueDate`, 1 aktive Rechnung pro Kurs)                                                            |
| `ratings`   | `items`   | `management`, `company` (`lecturer` → `403 FORBIDDEN`) — importiert Dozentenbewertungen (1–5 Sterne)                                                                                                 |
| `tickets`   | `items`   | Alle Rollen (`admin`, `manager`, `company`, `lecturer`) — importiert Support-Tickets inkl. `assignedToUserId` & Nachrichten                                                                          |
| `wiki`      | `items`   | `management` (`company`/`lecturer` → `403 FORBIDDEN`) — Upsert zweisprachiger Wiki-Artikel per `slug` (`wikiArticleSchema`)                                                                          |
| `logs`      | `data`    | **`admin`** (`manager`/`company`/`lecturer` → `403 FORBIDDEN`) — akzeptiert `items[]`, `data[]` oder `data.auditLogs[]` (append-only)                                                                |
| `bundle`    | `data`    | Alle Rollen — importiert jede in `data` enthaltene Entität, für die der Aufrufer berechtigt ist (`companies`, `lecturers`, `wiki`, `templates`, `courses`, `invoices`, `ratings`, `tickets`, `logs`) |

---

## 4. Multi-JSON-ZIP, Nested-ZIP & Sicherheitslimits

Der reine TypeScript-ZIP-Handler in [`shared/utils/zip.ts`](../shared/utils/zip.ts) nutzt `node:zlib` (Methoden **Stored `0`** und **Deflate `8`**) mit UTF-8-Dateinamen und unterstützt sowohl **Multi-JSON-ZIP-Archive** über beliebige Unterordner als auch **verschachtelte ZIP-in-ZIP-Archive (Nested ZIP)**.

- **`GET /api/export/courses?format=zip`:** Exportiert alle sichtbaren Kurse als `luminovia.v1` ZIP (`manifest.json` + `courses/<CODE>.json`).
- **`GET /api/import/sample-zip`:** Authentifizierter Endpunkt (`requireActor`), liefert `luminovia-sample-courses.zip` (`application/zip`) mit 3 gültigen `luminovia.v1`-Beispielkursen (`courses/course-1.json`..`course-3.json`) zum Testen des geführten Import-Wizards (`POST /api/import/parse` → `POST /api/import/execute`).

### Empfohlene Bundle-Struktur

```text
luminovia-bundle-2027-03-01.zip
├── manifest.json
├── courses/
│   ├── KRS-2027-0001.json
│   └── q2-batch.zip          # Verschachteltes ZIP-Archiv (bis Tiefe 2)
├── templates.json
├── companies.json
├── lecturers.json
├── finance.json
├── invoices.json
├── ratings.json
├── tickets.json
├── wiki.json
└── logs.json
```

`manifest.json` ohne `items`/`courses`/`sessions` wird beim Kurs-Import automatisch übersprungen; verschachtelte Pfade werden als `outer.zip::inner/course.json` nachvollziehbar in `sourceFile` ausgewiesen.

### Sicherheits- & Größenlimits beim ZIP-Import

| Schutzregel                            | Wert / Verhalten                                                                      |
| -------------------------------------- | ------------------------------------------------------------------------------------- |
| Pfad-Traversal (`..`)                  | Einträge mit `..` werden übersprungen (Backslashes werden zu `/` normalisiert)        |
| Ignorierte Pfade                       | Verzeichnisse (`/`), `__MACOSX/`, Dotfiles (`.DS_Store`, `._*`) und fremde Dateitypen |
| Verschachtelte ZIP-Tiefe               | Rekursive Entpackung von `.zip`-Einträgen bis **Tiefe 2** mit kumulativem Byte-Zähler |
| Kompressionsmethoden                   | Ausschließlich Stored (`0`) und Deflate (`8`)                                         |
| Max. Größe pro Archiv-Eintrag          | **10 MB** (erzwungen via `inflateRawSync(..., { maxOutputLength })`)                  |
| Max. entpackte Gesamtgröße (kumulativ) | **50 MB** über Haupt- und Nested-ZIP-Archive hinweg                                   |
| Max. Upload-Größe (Parse-Route)        | **20 MB** (`POST /api/import/parse`)                                                  |
| Max. Kurse pro Import-Ausführung       | **500 Einträge** (`executeImportRequestSchema`)                                       |
