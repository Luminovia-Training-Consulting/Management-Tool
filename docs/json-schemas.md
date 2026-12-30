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
  `courses` | `templates` | `finance` | `invoices` | `logs` | `ratings` | `tickets` | `wiki` | `bundle`
- **`items`** (beim Kurs-Import alternativ **`courses`**): Array der Datensätze.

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

### 3.3 `finance` (Admin-Sicht mit Marge)

```json
{
  "schemaVersion": "luminovia.v1",
  "entity": "finance",
  "exportedAt": "2027-03-01T09:00:00.000Z",
  "items": [
    {
      "courseId": "crs-2027-014",
      "courseCode": "LUM-2027-014",
      "title": "TypeScript & Nuxt 4 Architektur",
      "companyCode": "CBW",
      "lecturerEmail": "dozent@luminovia.de",
      "status": "completed",
      "firstStartDate": "2027-03-15",
      "lastEndDate": "2027-03-16",
      "totalDays": 2,
      "companyPriceCents": 400000,
      "lecturerFeeCents": 200000,
      "marginCents": 200000
    }
  ]
}
```

_(Hinweis: Für `company` entfallen `lecturerFeeCents` und `marginCents`; für `lecturer` entfallen `companyPriceCents` und `marginCents`.)_

### 3.4 `invoices` (Rechnungen)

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

### 3.5 `logs` (Audit-Protokolle)

```json
{
  "schemaVersion": "luminovia.v1",
  "entity": "logs",
  "exportedAt": "2027-03-22T09:00:00.000Z",
  "items": [
    {
      "id": "log-0192",
      "actorUserId": "usr-admin-1",
      "actorEmail": "admin@luminovia.de",
      "actorRole": "admin",
      "action": "invoice.paid",
      "entityType": "invoice",
      "entityId": "inv-2027-009",
      "summary": "Rechnung RE-2027-0042 als bezahlt markiert (2.000,00 €)",
      "detailsJson": "{\"previousStatus\":\"open\",\"status\":\"paid\"}",
      "createdAt": "2027-03-22T08:30:00.000Z"
    }
  ]
}
```

### 3.6 Guided Import Execution Request (`executeImportRequestSchema`)

Maximal **500 Items** pro Aufruf. Globale Werte gelten als Fallback für Einträge ohne eigenes `override*`:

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

---

## 4. ZIP-Batch-Import & Export-Bundle

Der reine TypeScript-ZIP-Handler in [`shared/utils/zip.ts`](../shared/utils/zip.ts) nutzt `node:zlib` (Methoden **Stored `0`** und **Deflate `8`**) mit UTF-8-Dateinamen.

### Empfohlene Bundle-Struktur

```text
luminovia-bundle-2027-03-01.zip
├── courses.json
├── templates.json
├── finance.json
├── invoices.json
├── ratings.json
├── tickets.json
├── wiki.json
└── logs.json
```

Beliebige Unterordner (z. B. `courses/batch-a.json`) werden beim Import rekursiv eingescannt.

### Sicherheits- & Größenlimits beim ZIP-Import

| Schutzregel                      | Wert / Verhalten                                                                          |
| -------------------------------- | ----------------------------------------------------------------------------------------- |
| Pfad-Traversal (`..`)            | Einträge mit `..` werden übersprungen (Backslashes werden zu `/` normalisiert)            |
| Ignorierte Pfade                 | Verzeichnisse (`/`), `__MACOSX/`, Dotfiles (`.DS_Store`, `._*`) und Nicht-`.json`-Dateien |
| Kompressionsmethoden             | Ausschließlich Stored (`0`) und Deflate (`8`)                                             |
| Max. Größe pro `.json`-Eintrag   | **10 MB** (erzwungen via `inflateRawSync(..., { maxOutputLength })`)                      |
| Max. entpackte Gesamtgröße       | **50 MB** pro Archiv                                                                      |
| Max. Kurse pro Import-Ausführung | **500 Einträge** (`executeImportRequestSchema`)                                           |
