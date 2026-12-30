# JSON & ZIP Schemas (`luminovia.v1`)

Dieses Dokument spezifiziert das Austauschformat **`luminovia.v1`** gemäß [`shared/schemas/import-export.ts`](../shared/schemas/import-export.ts), [`shared/schemas/courses.ts`](../shared/schemas/courses.ts), [`shared/schemas/common.ts`](../shared/schemas/common.ts) und [`shared/utils/zip.ts`](../shared/utils/zip.ts).

---

## 1. Envelope-Format & Entitäten

Jeder Export verwendet einen standardisierten JSON-Umschlag:

```json
{
  "schemaVersion": "luminovia.v1",
  "entity": "courses",
  "exportedAt": "2027-03-01T09:00:00.000Z",
  "items": []
}
```

- **`schemaVersion`**: Konstant `"luminovia.v1"` (`IMPORT_EXPORT_SCHEMA_VERSION`). Beim Import optional, wenn gesetzt aber strikt `"luminovia.v1"`.
- **`entity`**: Eine der `EXPORT_ENTITIES`:
  `courses` | `templates` | `companies` | `lecturers` | `finance` | `invoices` | `logs` | `ratings` | `tickets` | `wiki` | `bundle`
- **`UNIVERSAL_IMPORT_ENTITIES`** (`POST /api/import/entity`):
  `courses` | `templates` | `companies` | `invoices` | `ratings` | `tickets` | `wiki` | `logs` | `bundle` _(Hinweis: `lecturers` und `finance` sind bewusst export-only.)_
- **`items`** (beim Kurs-Import alternativ **`courses`**): Array der Datensätze für Listen-Entitäten.
- **`data`**: Objekt-Payload für strukturierte Entitäten wie `finance`, `logs` (`{ auditLogs, jobs }`) und `bundle`.

### Datenschutz beim Export

Alle Exporte durchlaufen die **3-Rollen-Datenschutzmatrix** aus [AGENTS.md](../AGENTS.md):

- `admin`: vollständige Felder inkl. `companyPriceCents`, `lecturerFeeCents`, `marginCents`, `internalNotes`.
- `company`: eigene Datensätze mit `companyPriceCents`; ohne `lecturerFeeCents`, `marginCents`, `internalNotes`.
- `lecturer`: eigene/nicht gesperrte Datensätze mit `lecturerFeeCents`; ohne `companyPriceCents`, `marginCents`, `internalNotes`.

---

## 2. Kurs-Import (`importCourseItemSchema`)

| Feld                           | Typ              | Pflicht | Standard / Einschränkung                                                         |
| ------------------------------ | ---------------- | :-----: | -------------------------------------------------------------------------------- |
| `clientKey`                    | `string`         |  Nein   | 1–120 Zeichen (UI-/Vorschau-Referenz)                                            |
| `sourceFile`                   | `string`         |  Nein   | max. 260 Zeichen (Pfad innerhalb ZIP)                                            |
| `courseCode`                   | `string`         |  Nein   | max. 40 Zeichen                                                                  |
| `title`                        | `string`         |   Ja    | 2–200 Zeichen                                                                    |
| `description`                  | `string`         |   Ja    | 1–8000 Zeichen                                                                   |
| `companyCode` / `companyId`    | `string`         |  Nein   | Zuordnung per Firmen-Code (z. B. `CBW`) oder ID                                  |
| `lecturerEmail` / `lecturerId` | `string`         |  Nein   | Zuordnung per E-Mail oder ID                                                     |
| `requiresExam`                 | `boolean`        |  Nein   | `false`                                                                          |
| `requiresCertification`        | `boolean`        |  Nein   | `false`                                                                          |
| `accessType`                   | enum             |  Nein   | `'company_credentials'` (default) \| `'meeting_link'`                            |
| `credentialsProvided`          | `boolean`        |  Nein   | `false`                                                                          |
| `meetingLink`                  | `string \| null` |  Nein   | max. 500 Zeichen                                                                 |
| `companyPriceCents`            | `int`            |  Nein   | `0` (`0..500_000_000` Cent)                                                      |
| `lecturerPayoutMode`           | enum             |  Nein   | `'auto'` (default) \| `'percent'` \| `'fixed'` \| `'daily'`                      |
| `lecturerPayoutValue`          | `int \| null`    |  Nein   | `percent`: Basispunkte (`5000` = 50 %); `fixed`/`daily`: Cent (`0..100_000_000`) |
| `internalNotes`                | `string`         |  Nein   | `""` (max. 4000 Zeichen)                                                         |
| `sessions`                     | `Session[]`      |   Ja    | Mindestens 1 Eintrag (`endDate >= startDate`)                                    |
| `targetMode`                   | enum             |  Nein   | `'draft'` \| `'published'` \| `'assigned'` \| `'template'`                       |

### Session-Objekt (`courseSessionSchema`)

| Feld        | Typ      | Pflicht | Format / Standard                                      |
| ----------- | -------- | :-----: | ------------------------------------------------------ |
| `id`        | `string` |  Nein   | Optionaler Schlüssel                                   |
| `startDate` | `string` |   Ja    | `YYYY-MM-DD` (gültiges Kalenderdatum, `Europe/Berlin`) |
| `endDate`   | `string` |   Ja    | `YYYY-MM-DD`, muss `>= startDate` sein                 |
| `startTime` | `string` |  Nein   | `HH:mm` (Standard `'09:00'`)                           |
| `endTime`   | `string` |  Nein   | `HH:mm` (Standard `'17:00'`)                           |
| `label`     | `string` |  Nein   | max. 160 Zeichen (Standard `""`)                       |

---

## 3. Beispiel-Payloads

### 3.1 `courses` (Import- & Export-Beispiel)

Basiert auf `SAMPLE_COURSE_IMPORT_JSON` in `shared/schemas/import-export.ts` (ergänzt um optionales `companyCode`):

```json
{
  "schemaVersion": "luminovia.v1",
  "entity": "courses",
  "items": [
    {
      "title": "TypeScript & Nuxt 4 Architektur",
      "description": "Praxis-Workshop zu Nuxt 4, Tailwind CSS v4, Drizzle ORM und Bun SQLite.",
      "companyCode": "CBW",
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
      "companyId": "comp-cbw",
      "title": "TypeScript & Nuxt 4 Architektur",
      "description": "Standard-Workshop (2 Tage) inkl. Architektur-Prüfung.",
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

Export für `admin` und `company` (für `company` auf das eigene Unternehmen begrenzt; `lecturer` erhält `403 FORBIDDEN`). **Roundtrip-Import ausschließlich für `admin`** (`company` und `lecturer` erhalten `403 FORBIDDEN`):

```json
{
  "schemaVersion": "luminovia.v1",
  "entity": "companies",
  "exportedAt": "2027-03-01T09:00:00.000Z",
  "items": [
    {
      "id": "comp-cbw",
      "code": "CBW",
      "name": "CBW Hamburg",
      "labelTone": "blue",
      "contactPerson": "Laura Meyer",
      "contactEmail": "cbw@luminovia.de",
      "phone": "+49 40 123456",
      "website": "https://cbw.example",
      "address": "Hamburg",
      "defaultHasCredentials": true,
      "courseCount": 5,
      "blockedLecturerIds": []
    }
  ]
}
```

### 3.4 `lecturers` (Export & Roundtrip-Import)

Export (`GET /api/export/lecturers`) für `admin` und `company` (nicht für `lecturer` zugänglich; `403 FORBIDDEN`). Für `company` werden `payoutMode`, `payoutValue` und `blockedByCompanyIds` strikt entfernt. **Roundtrip-Import (`POST /api/import/entity` sowie `bundle`-Import) ausschließlich für `admin`** (ohne `passwordHash` im Export; neu angelegte Dozenten-Konten erhalten ein temporäres Argon2id-Startpasswort):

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

### 3.5 `finance` (Admin-Sicht mit Marge)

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

_(Hinweis: Für `company` liefert `data` ausschließlich `totalSpendCents`, `upcomingCourses` und `monthlySpend` ohne `lecturerFeeCents` oder `marginCents`; für `lecturer` ausschließlich `totalEarnedCents`, `paidCents`, `openInvoicesCents` und `monthlyEarnings`.)_

### 3.6 `invoices` (Rechnungen)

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
      "notes": "Geprüft und überwiesen",
      "paidAt": "2027-03-22T08:30:00.000Z",
      "createdAt": "2027-03-17T14:00:00.000Z"
    }
  ]
}
```

### 3.7 `logs` (Audit-Protokolle & Outbox-Jobs)

Nur für `admin` (`403 FORBIDDEN` für `company` und `lecturer`). Exportiert bis zu 500 Audit-Einträge und 500 Jobs unter `data`:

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

Maximal **500 Items** pro Aufruf (`POST /api/import/execute`). Globale Werte gelten als Fallback für Einträge ohne eigenes `override*`:

```json
{
  "globalTargetMode": "draft",
  "globalCompanyId": "comp-cbw",
  "globalLecturerId": null,
  "items": [
    {
      "clientKey": "zip-row-1",
      "sourceFile": "courses/2027-q1.json",
      "selected": true,
      "overrideTargetMode": "published",
      "title": "TypeScript & Nuxt 4 Architektur",
      "description": "Praxis-Workshop zu Nuxt 4, Tailwind CSS v4, Drizzle ORM und Bun SQLite.",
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

Akzeptiert entweder **`multipart/form-data`** (`file` als `.json`, max. **20 MB**) oder **`application/json`** (direkt als `universalEntityImportSchema`-Envelope oder gewrappt in `{ "json": ... }`). Schema: `schemaVersion: "luminovia.v1"` optional, `entity`, optional `exportedAt`, sowie `items` für Listen-Entitäten bzw. `data` für `logs` und `bundle`. Die gesamte Operation läuft in einer synchronen `IMMEDIATE`-Transaktion und schreibt einen Audit-Log-Eintrag (`import.entity_executed`):

| `entity`    | Quellfeld | Rollenrechte / Verhalten                                                                                                                                                                |
| ----------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `courses`   | `items`   | `admin`, `company` (`lecturer` → `403 FORBIDDEN`) — legt Kurse an (inkl. Terminsessions & Firmen-/Dozentenauflösung)                                                                    |
| `templates` | `items`   | `admin`, `company` (`lecturer` → `403 FORBIDDEN`) — legt Kursvorlagen an                                                                                                                |
| `companies` | `items`   | `admin` (`company`/`lecturer` → `403 FORBIDDEN`) — legt/aktualisiert Partnerunternehmen per `code` (`createCompanySchema`)                                                              |
| `invoices`  | `items`   | `admin`, `lecturer` (`company` → `403 FORBIDDEN`) — importiert Rechnungsdatensätze (`status`: `open` \| `paid` \| `rejected`)                                                           |
| `ratings`   | `items`   | `admin`, `company` (`lecturer` → `403 FORBIDDEN`) — importiert Dozentenbewertungen (1–5 Sterne)                                                                                         |
| `tickets`   | `items`   | Alle Rollen (`admin`, `company`, `lecturer`) — importiert Support-Tickets inkl. Nachrichten                                                                                             |
| `wiki`      | `items`   | `admin` (`company`/`lecturer` → `403 FORBIDDEN`) — Upsert zweisprachiger Wiki-Artikel per `slug` (`wikiArticleSchema`)                                                                  |
| `logs`      | `data`    | `admin` (`company`/`lecturer` → `403 FORBIDDEN`) — akzeptiert `items[]`, `data[]` oder `data.auditLogs[]` (append-only)                                                                 |
| `bundle`    | `data`    | Alle Rollen — importiert jede in `data` enthaltene Entität, für die der Aufrufer berechtigt ist (`companies`, `wiki`, `templates`, `courses`, `invoices`, `ratings`, `tickets`, `logs`) |

Beispiel-Anfrage (`wiki`):

```json
{
  "schemaVersion": "luminovia.v1",
  "entity": "wiki",
  "items": [
    {
      "slug": "schnellstart-universeller-import",
      "category": "import_export",
      "tone": "peach",
      "titleDe": "Schnellstart: Universeller JSON-Import",
      "titleEn": "Quickstart: Universal JSON Import",
      "summaryDe": "So importierst du luminovia.v1 JSON-Dateien rollenbasiert.",
      "summaryEn": "How to import luminovia.v1 JSON envelopes with role checks.",
      "bodyDe": "Lade eine exportierte JSON-Datei hoch oder füge sie direkt ein.",
      "bodyEn": "Upload an exported JSON file or paste it directly.",
      "sortOrder": 90
    }
  ]
}
```

Antwort (`201 Created`):

```json
{
  "entity": "wiki",
  "importedCount": 1,
  "details": {
    "wiki": 1
  }
}
```

---

## 4. ZIP-Batch-Import, Export-Bundle & Beispiel-Archiv

Der reine TypeScript-ZIP-Handler in [`shared/utils/zip.ts`](../shared/utils/zip.ts) nutzt `node:zlib` (Methoden **Stored `0`** und **Deflate `8`**) mit UTF-8-Dateinamen.

- **`GET /api/export/courses?format=zip`:** Exportiert alle sichtbaren Kurse als ZIP (`manifest.json` + `courses/<CODE>.json`).
- **`GET /api/import/sample-zip`:** Authentifizierter Endpunkt (`requireActor`), liefert `luminovia-sample-courses.zip` (`application/zip`) mit 3 gültigen Beispiel-Kursdateien (`courses/course-1.json`, `courses/course-2.json`, `courses/course-3.json`) zum sofortigen Testen des geführten Import-Wizards (`POST /api/import/parse` → `POST /api/import/execute`).

### Empfohlene Bundle-Struktur

```text
luminovia-bundle-2027-03-01.zip
├── manifest.json
├── courses/
│   └── KRS-2027-0001.json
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

Beliebige Unterordner (z. B. `courses/batch-a.json`) werden beim Import rekursiv eingescannt; `manifest.json` ohne `items`/`courses`/`sessions` wird automatisch übersprungen.

### Sicherheits- & Größenlimits beim ZIP-Import

| Schutzregel                      | Wert / Verhalten                                                                          |
| -------------------------------- | ----------------------------------------------------------------------------------------- |
| Pfad-Traversal (`..`)            | Einträge mit `..` werden übersprungen (Backslashes werden zu `/` normalisiert)            |
| Ignorierte Pfade                 | Verzeichnisse (`/`), `__MACOSX/`, Dotfiles (`.DS_Store`, `._*`) und Nicht-`.json`-Dateien |
| Kompressionsmethoden             | Ausschließlich Stored (`0`) und Deflate (`8`)                                             |
| Max. Größe pro `.json`-Eintrag   | **10 MB** (erzwungen via `inflateRawSync(..., { maxOutputLength })`)                      |
| Max. entpackte Gesamtgröße       | **50 MB** pro Archiv                                                                      |
| Max. Upload-Größe (Parse-Route)  | **20 MB** (`POST /api/import/parse`)                                                      |
| Max. Kurse pro Import-Ausführung | **500 Einträge** (`executeImportRequestSchema`)                                           |
