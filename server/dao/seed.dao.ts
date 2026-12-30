import { randomUUID } from 'node:crypto'
import { count, eq } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import {
  auditLogs,
  companies,
  courses,
  courseSessions,
  courseTemplates,
  invoices,
  lecturerProfiles,
  ratings,
  supportMessages,
  supportTickets,
  users,
  wikiArticles,
} from '../db/schema'
import {
  addBerlinDays,
  countInclusiveDays,
  formatBerlinDate,
  nowUtcIso,
} from '../../shared/utils/dates'
import { computeLecturerFeeCents } from '../../shared/utils/money'

export interface SeedPasswordHashes {
  admin: string
  lecturer: string
  lecturer2: string
  company: string
  company2: string
}

export interface EnsureDefaultAdminInput {
  email: string
  name?: string
  passwordHash: string
  updateExistingPassword?: boolean
}

export function isDatabaseEmpty(db: AppDatabase = getDb().db): boolean {
  const row = db.select({ count: count() }).from(users).get()
  return Number(row?.count ?? 0) === 0
}

function makeIcsToken(): string {
  return randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '').slice(0, 8)
}

export const DEFAULT_WIKI_ARTICLES = [
  {
    id: 'wiki-workflow',
    slug: 'course-workflow-lifecycle',
    category: 'workflow' as const,
    tone: 'blue' as const,
    titleDe: 'Kurs-Lebenszyklus & Übernahmeregeln',
    titleEn: 'Course Lifecycle & Claiming Rules',
    summaryDe:
      'Überblick von Entwurf über Job Board, Zuweisung und Erinnerungen bis zur Abschlussbewertung.',
    summaryEn:
      'Overview from draft through job board, assignment, reminders, and completion reviews.',
    bodyDe:
      '## Status-Ablauf\n\n1. **Entwurf (draft):** Nur für Unternehmen und Management sichtbar.\n2. **Veröffentlicht (published):** Im Job Board für nicht gesperrte Dozenten buchbar.\n3. **Zugewiesen (assigned):** Dozent hat Bedingungen bestätigt; Kalender-Überschneidungen sind serverseitig blockiert.\n4. **Abgeschlossen (completed):** Grundlage für Abrechnung und Bewertungen.\n\n## Fristen\n\n- Dozenten-Absage: mindestens **14 Tage** vor Kursbeginn.\n- Löschen durch Unternehmen (nicht-Entwurf): mindestens **7 Tage** vor Kursbeginn.\n- Automatische Erinnerung: **7 Tage** vor Start ausschließlich an die zugewiesene Dozentin / den Dozenten.',
    bodyEn:
      '## Status Lifecycle\n\n1. **Draft:** Visible only to the owning company and Management.\n2. **Published:** Open on the Job Board for non-blocked lecturers.\n3. **Assigned:** Lecturer confirmed course terms; overlapping sessions are strictly blocked on the server.\n4. **Completed:** Eligible for payout invoices and ratings.\n\n## Deadlines\n\n- Lecturer cancellation: at least **14 days** prior to start date.\n- Company deletion (non-draft): at least **7 days** prior to start date.\n- Automated reminder: sent **7 days** before start strictly to the assigned lecturer.',
    sortOrder: 1,
  },
  {
    id: 'wiki-lecturers',
    slug: 'lecturer-profile-and-calendar',
    category: 'lecturers' as const,
    tone: 'mint' as const,
    titleDe: 'Dozentenprofil, Dokumente & ICS-Kalender',
    titleEn: 'Lecturer Profile, Documents & ICS Calendar',
    summaryDe:
      'So pflegen Sie Qualifikationen, Lebensläufe und synchronisieren Ihren persönlichen Kalender.',
    summaryEn:
      'How to maintain qualifications, CVs, and sync your personal course calendar via ICS.',
    bodyDe:
      '## Sichtbarkeit von Dokumenten\n\nUnternehmen können ausschließlich **Lebensläufe (cv)** und **Qualifikationsnachweise (qualification)** einsehen. **Rechnungen (invoice)** bleiben streng vertraulich zwischen Ihnen und dem Management.\n\n## ICS-Abo-Feed\n\nIm Profil können Sie einen persönlichen ICS-Feed aktivieren und jederzeit neu rotieren. Änderungen an Ihren Kursen erscheinen automatisch in Outlook, Apple Kalender oder Google Calendar.',
    bodyEn:
      '## Document Privacy\n\nCompanies can only view **CV** and **Qualification** files. **Invoices** remain strictly private between the lecturer and Management.\n\n## ICS Subscription Feed\n\nGenerate and rotate your personal ICS feed link from your profile page to subscribe from Outlook, Apple Calendar, or Google Calendar.',
    sortOrder: 2,
  },
  {
    id: 'wiki-billing',
    slug: 'billing-and-payout-privacy',
    category: 'billing' as const,
    tone: 'lilac' as const,
    titleDe: 'Honorare, Rechnungen & Margenschutz',
    titleEn: 'Compensation, Invoices & Margin Privacy',
    summaryDe:
      'Wie prozentuale, feste und tägliche Vergütungen berechnet und Rollen-Daten getrennt werden.',
    summaryEn:
      'How percentage, fixed, and daily payouts are calculated with strict role-level isolation.',
    bodyDe:
      '## Vergütungsmodelle\n\nAlle Beträge werden exakt in **Cent-Ganzzahlen** gespeichert:\n\n- **Prozentual (percent):** Basispunkte (z. B. 5000 = 50 %) vom Unternehmenspreis.\n- **Tagessatz (daily):** Tagessatz × eindeutige Kurstage.\n- **Festpreis (fixed):** Fester Gesamtbetrag.\n\n## Rollen-Datenschutz\n\nUnternehmen sehen niemals Dozentenhonorare oder interne Margen. Dozenten sehen niemals den Unternehmenspreis oder interne Management-Notizen.',
    bodyEn:
      '## Payout Models\n\nAll currency values are stored as exact **integer cents**:\n\n- **Percent:** Basis points (e.g. 5000 = 50%) of the company price.\n- **Daily:** Daily rate multiplied by unique course days.\n- **Fixed:** Fixed total fee.\n\n## Role-Based Privacy\n\nCompanies never see lecturer fees or profit margins. Lecturers never see company prices or internal management notes.',
    sortOrder: 3,
  },
  {
    id: 'wiki-import-export',
    slug: 'import-export-json-zip',
    category: 'import_export' as const,
    tone: 'peach' as const,
    titleDe: 'JSON- & ZIP-Import / Export (luminovia.v1)',
    titleEn: 'JSON & ZIP Import / Export (luminovia.v1)',
    summaryDe:
      'Anleitung zum Massenimport von Kursen, Vorlagen und rollenbasierten Sicherungsexporten.',
    summaryEn: 'Guide for bulk-importing courses and templates and exporting role-scoped backups.',
    bodyDe:
      '## Import-Format\n\nDas Portal unterstützt einzelne JSON-Dateien sowie ZIP-Archive mit mehreren `.json`-Dateien im Schema `luminovia.v1`. Beim Import gilt folgende Priorität:\n\n1. Überschreibung pro Eintrag\n2. Globale Import-Vorgabe\n3. Ursprungswert aus der Datei\n\n## Export\n\nAlle Exporte (JSON oder Kurs-ZIP) durchlaufen die identische Rollenfilterung wie die API.',
    bodyEn:
      '## Import Format\n\nUpload single JSON envelopes or ZIP archives containing multiple `.json` files in `luminovia.v1` format. Field resolution order:\n\n1. Per-item override\n2. Global import setting\n3. Original value from the file\n\n## Export\n\nAll exports (JSON or course ZIP) run through the exact same role-scoped privacy filters as the API.',
    sortOrder: 4,
  },
] as const

export function ensureDefaultWikiArticles(db: AppDatabase = getDb().db): { inserted: number } {
  return db.transaction(
    (tx) => {
      const nowIso = nowUtcIso()
      let inserted = 0
      for (const article of DEFAULT_WIKI_ARTICLES) {
        const existing = tx.query.wikiArticles
          .findFirst({ where: eq(wikiArticles.slug, article.slug), columns: { id: true } })
          .sync()
        if (!existing) {
          const idTaken = tx.query.wikiArticles
            .findFirst({ where: eq(wikiArticles.id, article.id), columns: { id: true } })
            .sync()
          tx.insert(wikiArticles)
            .values({
              ...article,
              id: idTaken ? randomUUID() : article.id,
              updatedAt: nowIso,
            })
            .run()
          inserted += 1
        }
      }
      return { inserted }
    },
    { behavior: 'immediate' },
  )
}

export function ensureDefaultAdminUser(
  input: EnsureDefaultAdminInput,
  db: AppDatabase = getDb().db,
): { created: boolean; updated: boolean; userId: string } {
  const email = input.email.trim().toLowerCase()
  const name = (input.name ?? 'Luminovia Administration').trim() || 'Luminovia Administration'

  return db.transaction(
    (tx) => {
      const nowIso = nowUtcIso()
      const existing = tx.query.users.findFirst({ where: eq(users.email, email) }).sync()

      if (!existing) {
        const preferredIdTaken = tx.query.users
          .findFirst({ where: eq(users.id, 'usr-admin-default'), columns: { id: true } })
          .sync()
        const userId = preferredIdTaken ? randomUUID() : 'usr-admin-default'
        tx.insert(users)
          .values({
            id: userId,
            email,
            name,
            role: 'admin',
            companyId: null,
            passwordHash: input.passwordHash,
            isActive: true,
            sessionVersion: 1,
            icsToken: makeIcsToken(),
            createdAt: nowIso,
            updatedAt: nowIso,
          })
          .run()

        tx.insert(auditLogs)
          .values({
            id: randomUUID(),
            actorUserId: userId,
            actorEmail: email,
            actorRole: 'admin',
            action: 'system.default_admin_created',
            entityType: 'user',
            entityId: userId,
            summary: `Ensured default admin account ${email}`,
            detailsJson: JSON.stringify({ email }),
            createdAt: nowIso,
          })
          .run()

        return { created: true, updated: false, userId }
      }

      const needsUpdate =
        existing.role !== 'admin' || !existing.isActive || Boolean(input.updateExistingPassword)

      if (needsUpdate) {
        const nextPasswordHash = input.updateExistingPassword
          ? input.passwordHash
          : existing.passwordHash
        const nextSessionVersion = input.updateExistingPassword
          ? existing.sessionVersion + 1
          : existing.sessionVersion
        tx.update(users)
          .set({
            role: 'admin',
            isActive: true,
            companyId: null,
            passwordHash: nextPasswordHash,
            sessionVersion: nextSessionVersion,
            updatedAt: nowIso,
          })
          .where(eq(users.id, existing.id))
          .run()
        return { created: false, updated: true, userId: existing.id }
      }

      return { created: false, updated: false, userId: existing.id }
    },
    { behavior: 'immediate' },
  )
}

export function seedInitialDatabase(
  hashes: SeedPasswordHashes,
  db: AppDatabase = getDb().db,
): { seeded: boolean } {
  if (!isDatabaseEmpty(db)) {
    return { seeded: false }
  }

  return db.transaction(
    (tx) => {
      const existingCount = tx.select({ count: count() }).from(users).get()
      if (Number(existingCount?.count ?? 0) > 0) {
        return { seeded: false }
      }

      const nowIso = nowUtcIso()
      const today = formatBerlinDate()

      // 1. Companies
      const cbwId = 'comp-cbw-hamburg'
      const nordId = 'comp-nordlicht-ag'
      const htaId = 'comp-hanseatic-academy'

      tx.insert(companies)
        .values([
          {
            id: cbwId,
            code: 'CBW',
            name: 'CBW Hamburg',
            labelTone: 'blue',
            contactPerson: 'Sabine Krüger',
            contactEmail: 'cbw@luminovia.de',
            phone: '+49 40 5550101',
            website: 'https://cbw-hamburg.example',
            address: 'Mönckebergstraße 12, 20095 Hamburg',
            defaultHasCredentials: true,
            createdAt: nowIso,
            updatedAt: nowIso,
          },
          {
            id: nordId,
            code: 'NORD',
            name: 'Nordlicht Consulting AG',
            labelTone: 'mint',
            contactPerson: 'Thomas Lindner',
            contactEmail: 'nordlicht@luminovia.de',
            phone: '+49 40 5550202',
            website: 'https://nordlicht-consulting.example',
            address: 'Alter Wall 22, 20457 Hamburg',
            defaultHasCredentials: false,
            createdAt: nowIso,
            updatedAt: nowIso,
          },
          {
            id: htaId,
            code: 'HTA',
            name: 'Hanseatic Tech Academy',
            labelTone: 'lilac',
            contactPerson: 'Katrin Bergmann',
            contactEmail: 'academy@luminovia.de',
            phone: '+49 421 5550303',
            website: 'https://hanseatic-academy.example',
            address: 'Bahnhofsplatz 8, 28195 Bremen',
            defaultHasCredentials: false,
            createdAt: nowIso,
            updatedAt: nowIso,
          },
        ])
        .run()

      // 2. Users (5 demo accounts)
      const adminId = 'usr-admin-luminovia'
      const lecturer1Id = 'usr-lecturer-elena'
      const lecturer2Id = 'usr-lecturer-marcus'
      const company1UserId = 'usr-company-cbw'
      const company2UserId = 'usr-company-nordlicht'

      tx.insert(users)
        .values([
          {
            id: adminId,
            email: 'admin@luminovia.de',
            name: 'Luminovia Management',
            role: 'admin',
            companyId: null,
            passwordHash: hashes.admin,
            isActive: true,
            sessionVersion: 1,
            icsToken: makeIcsToken(),
            createdAt: nowIso,
            updatedAt: nowIso,
          },
          {
            id: lecturer1Id,
            email: 'dozent@luminovia.de',
            name: 'Dr. Elena Vance',
            role: 'lecturer',
            companyId: null,
            passwordHash: hashes.lecturer,
            isActive: true,
            sessionVersion: 1,
            icsToken: makeIcsToken(),
            createdAt: nowIso,
            updatedAt: nowIso,
          },
          {
            id: lecturer2Id,
            email: 'marcus@luminovia.de',
            name: 'Marcus Weber',
            role: 'lecturer',
            companyId: null,
            passwordHash: hashes.lecturer2,
            isActive: true,
            sessionVersion: 1,
            icsToken: makeIcsToken(),
            createdAt: nowIso,
            updatedAt: nowIso,
          },
          {
            id: company1UserId,
            email: 'cbw@luminovia.de',
            name: 'CBW Hamburg GmbH',
            role: 'company',
            companyId: cbwId,
            passwordHash: hashes.company,
            isActive: true,
            sessionVersion: 1,
            icsToken: makeIcsToken(),
            createdAt: nowIso,
            updatedAt: nowIso,
          },
          {
            id: company2UserId,
            email: 'nordlicht@luminovia.de',
            name: 'Nordlicht Consulting AG',
            role: 'company',
            companyId: nordId,
            passwordHash: hashes.company2,
            isActive: true,
            sessionVersion: 1,
            icsToken: makeIcsToken(),
            createdAt: nowIso,
            updatedAt: nowIso,
          },
        ])
        .run()

      // 3. Lecturer Profiles
      tx.insert(lecturerProfiles)
        .values([
          {
            userId: lecturer1Id,
            headline: 'Senior Cloud & Full-Stack Dozentin',
            bio: 'Spezialisiert auf TypeScript, moderne Web-Architekturen (Vue/Nuxt), KI-Workflows und praxisnahe Entwickler-Bootcamps.',
            qualificationsText:
              'Dr. rer. nat. Informatik · AWS Certified Solutions Architect · IHK-Ausbildereignung',
            skillsJson: JSON.stringify([
              'TypeScript',
              'Vue / Nuxt',
              'Cloud Architecture',
              'KI & Prompting',
            ]),
            phone: '+49 170 5550111',
            city: 'Hamburg',
            website: 'https://elenavance.example',
            payoutMode: 'percent',
            payoutValue: 5000, // 50%
            createdAt: nowIso,
            updatedAt: nowIso,
          },
          {
            userId: lecturer2Id,
            headline: 'DevSecOps & Linux Infrastructure Trainer',
            bio: 'Über 12 Jahre Erfahrung in Container-Sicherheit, Kubernetes, Linux-Administration und hochverfügbaren SQLite/Postgres-Systemen.',
            qualificationsText: 'CKS · RHCE · ISO-27001 Lead Implementer',
            skillsJson: JSON.stringify(['Linux', 'Docker', 'Kubernetes', 'DevSecOps', 'SQLite']),
            phone: '+49 171 5550222',
            city: 'Berlin',
            website: 'https://marcusweber-training.example',
            payoutMode: 'daily',
            payoutValue: 75000, // €750 / day
            createdAt: nowIso,
            updatedAt: nowIso,
          },
        ])
        .run()

      // 4. Course Templates (2)
      const tpl1Id = 'tpl-cbw-nuxt-bootcamp'
      const tpl2Id = 'tpl-nord-ai-workshop'

      tx.insert(courseTemplates)
        .values([
          {
            id: tpl1Id,
            companyId: cbwId,
            createdByUserId: adminId,
            title: 'Full-Stack TypeScript & Nuxt 4 Bootcamp',
            description:
              'Intensivkurs zu TypeScript, Nuxt 4, Tailwind CSS v4, Drizzle ORM und Bun SQLite mit Praxisprojekt.',
            requiresExam: true,
            requiresCertification: true,
            accessType: 'company_credentials',
            credentialsProvided: true,
            meetingLink: null,
            companyPriceCents: 480000,
            lecturerPayoutOverrideMode: 'auto',
            lecturerPayoutOverrideValue: null,
            defaultSessionsJson: JSON.stringify([
              {
                startDate: addBerlinDays(today, 30),
                endDate: addBerlinDays(today, 33),
                startTime: '09:00',
                endTime: '16:30',
                label: 'Bootcamp Woche',
              },
            ]),
            internalNotes: 'Bewährte CBW-Standardvorlage inkl. Abschlussprüfung.',
            createdAt: nowIso,
            updatedAt: nowIso,
          },
          {
            id: tpl2Id,
            companyId: nordId,
            createdByUserId: company2UserId,
            title: 'Executive AI & Governance Workshop',
            description:
              'Strategie-Workshop zu EU AI Act, Datenschutz, Prompt-Engineering und produktivem KI-Einsatz in Beratungsteams.',
            requiresExam: false,
            requiresCertification: true,
            accessType: 'meeting_link',
            credentialsProvided: false,
            meetingLink: 'https://meet.luminovia.example/nordlicht-ai',
            companyPriceCents: 360000,
            lecturerPayoutOverrideMode: 'auto',
            lecturerPayoutOverrideValue: null,
            defaultSessionsJson: JSON.stringify([
              {
                startDate: addBerlinDays(today, 45),
                endDate: addBerlinDays(today, 46),
                startTime: '09:30',
                endTime: '17:00',
                label: 'Workshop Tag 1–2',
              },
            ]),
            internalNotes: 'Remote via Video-Call, Teilnahmebescheinigung am Ende.',
            createdAt: nowIso,
            updatedAt: nowIso,
          },
        ])
        .run()

      // 5. Courses (7 courses across past, soon/reminder, upcoming, job board, draft)
      const courseDefs = [
        {
          id: 'crs-0001-cbw-past',
          courseCode: 'KRS-2027-0001',
          companyId: cbwId,
          lecturerId: lecturer1Id,
          templateId: tpl1Id,
          title: 'TypeScript & Vue 3 Grundlagen',
          description:
            'Praxisorientierte Einführung in statische Typisierung, Composition API und moderne Teststrategien.',
          status: 'completed' as const,
          requiresExam: true,
          requiresCertification: true,
          accessType: 'company_credentials' as const,
          credentialsProvided: true,
          meetingLink: null,
          companyPriceCents: 500000,
          lecturerPayoutMode: 'auto' as const,
          lecturerPayoutValue: null,
          lecturerFeeCents: computeLecturerFeeCents({
            companyPriceCents: 500000,
            mode: 'percent',
            value: 5000,
            totalDays: 5,
          }),
          internalNotes: 'Erfolgreich abgeschlossen, alle Zertifikate ausgestellt.',
          startOffset: -45,
          endOffset: -41,
          reminderSentAt: nowIso,
          label: 'Blockwoche Grundlagen',
        },
        {
          id: 'crs-0002-nord-past',
          courseCode: 'KRS-2027-0002',
          companyId: nordId,
          lecturerId: lecturer2Id,
          templateId: null,
          title: 'Docker & Container Security Praxis',
          description:
            'Hardening von Container-Images, Supply-Chain-Checks, Rootless Runtime und sicheres Deployment.',
          status: 'completed' as const,
          requiresExam: false,
          requiresCertification: true,
          accessType: 'meeting_link' as const,
          credentialsProvided: false,
          meetingLink: 'https://meet.luminovia.example/docker-sec',
          companyPriceCents: 360000,
          lecturerPayoutMode: 'auto' as const,
          lecturerPayoutValue: null,
          lecturerFeeCents: computeLecturerFeeCents({
            companyPriceCents: 360000,
            mode: 'daily',
            value: 75000,
            totalDays: 3,
          }),
          internalNotes: 'Sehr gutes Feedback der IT-Security-Abteilung.',
          startOffset: -28,
          endOffset: -26,
          reminderSentAt: nowIso,
          label: 'Security Lab',
        },
        {
          id: 'crs-0003-cbw-soon',
          courseCode: 'KRS-2027-0003',
          companyId: cbwId,
          lecturerId: lecturer1Id,
          templateId: null,
          title: 'KI-Workflows & Prompt Engineering',
          description:
            'Angewandte LLM-Architekturen, Tool-Use, Evaluations-Metriken und produktive Automatisierung.',
          status: 'assigned' as const,
          requiresExam: false,
          requiresCertification: true,
          accessType: 'company_credentials' as const,
          credentialsProvided: true,
          meetingLink: null,
          companyPriceCents: 320000,
          lecturerPayoutMode: 'auto' as const,
          lecturerPayoutValue: null,
          lecturerFeeCents: computeLecturerFeeCents({
            companyPriceCents: 320000,
            mode: 'percent',
            value: 5000,
            totalDays: 3,
          }),
          internalNotes: 'Startet in 5 Tagen — 7-Tage-Erinnerung an Dozentin ausstehend.',
          startOffset: 5,
          endOffset: 7,
          reminderSentAt: null, // Demonstrates automatic 7-day reminder job
          label: 'Intensivtage KI',
        },
        {
          id: 'crs-0004-nord-upcoming',
          courseCode: 'KRS-2027-0004',
          companyId: nordId,
          lecturerId: lecturer2Id,
          templateId: null,
          title: 'Linux Administration & SQLite Operations',
          description:
            'Systemd-Services, Backup-Strategien, WAL-Tuning, TLS-Reverse-Proxies mit Caddy und Monitoring.',
          status: 'assigned' as const,
          requiresExam: true,
          requiresCertification: true,
          accessType: 'meeting_link' as const,
          credentialsProvided: false,
          meetingLink: 'https://meet.luminovia.example/linux-ops',
          companyPriceCents: 390000,
          lecturerPayoutMode: 'auto' as const,
          lecturerPayoutValue: null,
          lecturerFeeCents: computeLecturerFeeCents({
            companyPriceCents: 390000,
            mode: 'daily',
            value: 75000,
            totalDays: 3,
          }),
          internalNotes: 'Zugang über Meeting-Link; Testserver werden gestellt.',
          startOffset: 18,
          endOffset: 20,
          reminderSentAt: null,
          label: 'Operations Modul',
        },
        {
          id: 'crs-0005-cbw-open',
          courseCode: 'KRS-2027-0005',
          companyId: cbwId,
          lecturerId: null,
          templateId: tpl1Id,
          title: 'Nuxt 4 Full-Stack Architektur (Job Board)',
          description:
            'Aufbau moderner Full-Stack-Portale mit Nuxt 4, Bun SQLite, Drizzle ORM und barrierefreiem Atomic UI.',
          status: 'published' as const,
          requiresExam: true,
          requiresCertification: true,
          accessType: 'company_credentials' as const,
          credentialsProvided: true,
          meetingLink: null,
          companyPriceCents: 440000,
          lecturerPayoutMode: 'auto' as const,
          lecturerPayoutValue: null,
          lecturerFeeCents: 0,
          internalNotes: 'Offene Ausschreibung im Job Board — keine Überschneidung mit Elena.',
          startOffset: 35,
          endOffset: 38,
          reminderSentAt: null,
          label: 'Blockseminar Architektur',
        },
        {
          id: 'crs-0006-nord-open',
          courseCode: 'KRS-2027-0006',
          companyId: nordId,
          lecturerId: null,
          templateId: tpl2Id,
          title: 'Executive AI & Governance (Job Board)',
          description:
            'Praxisworkshop für Führungskräfte zum EU AI Act, Compliance-Leitlinien und sicherem KI-Einsatz.',
          status: 'published' as const,
          requiresExam: false,
          requiresCertification: true,
          accessType: 'meeting_link' as const,
          credentialsProvided: false,
          meetingLink: 'https://meet.luminovia.example/nordlicht-ai-open',
          companyPriceCents: 280000,
          lecturerPayoutMode: 'auto' as const,
          lecturerPayoutValue: null,
          lecturerFeeCents: 0,
          internalNotes: 'Remote-Kurs für Geschäftsführung und Teamleitungen.',
          startOffset: 48,
          endOffset: 49,
          reminderSentAt: null,
          label: 'Online-Workshop',
        },
        {
          id: 'crs-0007-hta-draft',
          courseCode: 'KRS-2027-0007',
          companyId: htaId,
          lecturerId: null,
          templateId: null,
          title: 'Cloud Observability & Incident Response',
          description:
            'Strukturiertes Logging, SLOs, Alarming und Post-Mortem-Prozesse für verteilte Web-Anwendungen.',
          status: 'draft' as const,
          requiresExam: false,
          requiresCertification: false,
          accessType: 'meeting_link' as const,
          credentialsProvided: false,
          meetingLink: null,
          companyPriceCents: 350000,
          lecturerPayoutMode: 'fixed' as const,
          lecturerPayoutValue: 190000,
          lecturerFeeCents: 190000,
          internalNotes: 'Entwurf — Terminabstimmung mit Bremen läuft noch.',
          startOffset: 62,
          endOffset: 64,
          reminderSentAt: null,
          label: 'Workshop Entwurf',
        },
      ]

      for (const c of courseDefs) {
        const startDate = addBerlinDays(today, c.startOffset)
        const endDate = addBerlinDays(today, c.endOffset)
        const totalDays = countInclusiveDays(startDate, endDate)

        tx.insert(courses)
          .values({
            id: c.id,
            courseCode: c.courseCode,
            companyId: c.companyId,
            lecturerId: c.lecturerId,
            templateId: c.templateId,
            title: c.title,
            description: c.description,
            status: c.status,
            requiresExam: c.requiresExam,
            requiresCertification: c.requiresCertification,
            accessType: c.accessType,
            credentialsProvided: c.credentialsProvided,
            meetingLink: c.meetingLink,
            companyPriceCents: c.companyPriceCents,
            lecturerPayoutMode: c.lecturerPayoutMode,
            lecturerPayoutValue: c.lecturerPayoutValue,
            lecturerFeeCents: c.lecturerFeeCents,
            internalNotes: c.internalNotes,
            firstStartDate: startDate,
            lastEndDate: endDate,
            totalDays,
            termsConfirmedAt: c.lecturerId ? nowIso : null,
            reminderSentAt: c.reminderSentAt,
            createdAt: nowIso,
            updatedAt: nowIso,
          })
          .run()

        tx.insert(courseSessions)
          .values({
            id: `sess-${c.id}`,
            courseId: c.id,
            startDate,
            endDate,
            startTime: '09:00',
            endTime: '17:00',
            label: c.label,
            sortOrder: 0,
          })
          .run()
      }

      // 6. Ratings (2)
      tx.insert(ratings)
        .values([
          {
            id: 'rat-cbw-elena-1',
            lecturerId: lecturer1Id,
            companyId: cbwId,
            courseId: 'crs-0001-cbw-past',
            authorUserId: company1UserId,
            authorName: 'CBW Hamburg GmbH',
            stars: 5,
            comment:
              'Hervorragende Struktur, sehr praxisnahe Übungen und durchgehend exzellente Teilnehmerbewertungen.',
            createdAt: nowIso,
          },
          {
            id: 'rat-nord-marcus-1',
            lecturerId: lecturer2Id,
            companyId: nordId,
            courseId: 'crs-0002-nord-past',
            authorUserId: company2UserId,
            authorName: 'Nordlicht Consulting AG',
            stars: 4,
            comment:
              'Tiefe technische Expertise im Bereich Container-Sicherheit. Gerne wieder für Folge-Workshops.',
            createdAt: nowIso,
          },
        ])
        .run()

      // 7. Invoices (1 paid, 1 open)
      tx.insert(invoices)
        .values([
          {
            id: 'inv-2027-0001',
            invoiceNumber: 'RE-2027-0001',
            lecturerId: lecturer1Id,
            courseId: 'crs-0001-cbw-past',
            fileId: null,
            amountCents: 250000,
            status: 'paid',
            notes: 'Auszahlung gemäß 50%-Honorarvereinbarung erfolgt.',
            paidAt: nowIso,
            paidByUserId: adminId,
            createdAt: nowIso,
            updatedAt: nowIso,
          },
          {
            id: 'inv-2027-0002',
            invoiceNumber: 'RE-2027-0002',
            lecturerId: lecturer2Id,
            courseId: 'crs-0002-nord-past',
            fileId: null,
            amountCents: 225000,
            status: 'open',
            notes: '3 Schulungstage à 750 EUR Tagessatz.',
            paidAt: null,
            paidByUserId: null,
            createdAt: nowIso,
            updatedAt: nowIso,
          },
        ])
        .run()

      // 8. Support Ticket with 2 messages
      const ticketId = 'tkt-2027-0001'
      tx.insert(supportTickets)
        .values({
          id: ticketId,
          ticketCode: 'SUP-2027-0001',
          authorUserId: lecturer1Id,
          subject: 'Frage zu Prüfungsunterlagen für CBW-Kurs KRS-2027-0003',
          category: 'course',
          priority: 'normal',
          status: 'in_progress',
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run()

      tx.insert(supportMessages)
        .values([
          {
            id: 'msg-2027-0001',
            ticketId,
            authorUserId: lecturer1Id,
            authorName: 'Dr. Elena Vance',
            authorRole: 'lecturer',
            body: 'Hallo Team, werden die Labor-Zugangsdaten für den KI-Kurs in 5 Tagen direkt im Portal hinterlegt?',
            createdAt: nowIso,
          },
          {
            id: 'msg-2027-0002',
            ticketId,
            authorUserId: adminId,
            authorName: 'Luminovia Management',
            authorRole: 'admin',
            body: 'Hallo Elena, ja — CBW Hamburg stellt die Zugangsdaten rechtzeitig bereit. Du erhältst zudem automatisch 7 Tage vor Start eine Erinnerung per E-Mail.',
            createdAt: nowIso,
          },
        ])
        .run()

      // 9. Bilingual Wiki Articles (4)
      tx.insert(wikiArticles)
        .values(DEFAULT_WIKI_ARTICLES.map((article) => ({ ...article, updatedAt: nowIso })))
        .run()

      // 10. Initial Audit Logs
      tx.insert(auditLogs)
        .values([
          {
            id: randomUUID(),
            actorUserId: adminId,
            actorEmail: 'admin@luminovia.de',
            actorRole: 'admin',
            action: 'system.seeded',
            entityType: 'system',
            entityId: 'bootstrap',
            summary:
              'Initialized Luminovia Portal 2027 demo dataset (3 companies, 5 users, 7 courses)',
            detailsJson: JSON.stringify({
              companies: 3,
              users: 5,
              templates: 2,
              courses: 7,
              wikiArticles: 4,
            }),
            createdAt: nowIso,
          },
        ])
        .run()

      return { seeded: true }
    },
    { behavior: 'immediate' },
  )
}
