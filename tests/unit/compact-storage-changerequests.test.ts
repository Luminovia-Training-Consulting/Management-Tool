import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import defaultWikiBundle from '../../shared/data/default-wiki.luminovia.v1.json'
import { DaoError, insertAuditLogInTx, listAuditLogs } from '../../server/dao/audit.dao'
import type { SessionActor } from '../../server/dao/audit.dao'
import {
  createChangeRequest,
  listChangeRequests,
  resolveChangeRequest,
} from '../../server/dao/change-requests.dao'
import { createCalendarEvent } from '../../server/dao/calendar.dao'
import { blockLecturerForCompany, createCompany } from '../../server/dao/companies.dao'
import {
  claimCourse,
  createCourse,
  enqueueDueCourseReminders,
  rejectLecturerFromCourse,
} from '../../server/dao/courses.dao'
import { createFileRecord, listFiles, updateFileRecord } from '../../server/dao/files.dao'
import { listJobs, pruneOldJobsAndNotifications } from '../../server/dao/jobs.dao'
import { createLabel } from '../../server/dao/labels.dao'
import { syncDatabaseSchema, syncStorageDirectoryLayout } from '../../server/dao/schema-sync.dao'
import { resetPlatformDataset } from '../../server/dao/settings.dao'
import { upsertWikiArticle } from '../../server/dao/support.dao'
import { createTemplate, deleteTemplate, publishTemplate } from '../../server/dao/templates.dao'
import { importEntityEnvelope } from '../../server/dao/universal-import.dao'
import { createUser } from '../../server/dao/users.dao'
import { createDbClient } from '../../server/db/client'
import * as s from '../../server/db/schema'
import {
  buildStoredRelativePath,
  removeStoredFiles,
  writeStoredFile,
} from '../../server/utils/file-storage'
import { CHROMATIC_TONES } from '../../shared/schemas/common'
import { addBerlinDays, formatBerlinDate, nowUtcIso } from '../../shared/utils/dates'

const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

async function setupWorld() {
  const dir = mkdtempSync(join(tmpdir(), 'lum-compact-'))
  tempDirs.push(dir)
  const dbPath = join(dir, 'luminovia.db')
  const filesDir = join(dir, 'files')
  const client = createDbClient(dbPath)
  await syncDatabaseSchema(client.db)
  const pwHash = await Bun.password.hash('TestPw!2027', { algorithm: 'argon2id' })
  const bootstrap: SessionActor = {
    id: 'usr-bootstrap',
    email: 'admin@test.de',
    name: 'Admin',
    role: 'admin',
    companyId: null,
    isLecturer: true,
    canBookCourses: true,
  }
  const now = nowUtcIso()
  client.db
    .insert(s.users)
    .values({
      id: bootstrap.id,
      email: bootstrap.email,
      name: bootstrap.name,
      role: 'admin',
      companyId: null,
      isLecturer: true,
      canBookCourses: true,
      passwordHash: pwHash,
      isActive: true,
      sessionVersion: 1,
      createdAt: now,
      updatedAt: now,
    })
    .run()
  const comp = createCompany(
    bootstrap,
    {
      code: 'CBW',
      name: 'CBW Hamburg',
      labelTone: 'blue',
      contactPerson: 'HR',
      contactEmail: 'cbw@test.de',
      phone: '040',
      description: '',
      defaultHasCredentials: true,
    },
    client.db,
  )
  const compUser = createUser(
    bootstrap,
    {
      email: 'comp@test.de',
      name: 'Company User',
      role: 'company',
      companyId: comp.id,
      bio: '',
      isLecturer: false,
      canBookCourses: false,
    },
    pwHash,
    client.db,
  )
  const lecUser = createUser(
    bootstrap,
    {
      email: 'lec@test.de',
      name: 'Dozent Test',
      role: 'lecturer',
      companyId: null,
      bio: '',
      isLecturer: true,
      canBookCourses: true,
      payoutMode: 'fixed',
      payoutValue: 120000,
    },
    pwHash,
    client.db,
  )
  const compActor: SessionActor = {
    id: compUser.id,
    email: compUser.email,
    name: compUser.name,
    role: 'company',
    companyId: comp.id,
  }
  const lecActor: SessionActor = {
    id: lecUser.id,
    email: lecUser.email,
    name: lecUser.name,
    role: 'lecturer',
    companyId: null,
    isLecturer: true,
    canBookCourses: true,
  }
  return { dir, filesDir, client, admin: bootstrap, comp, compActor, lecActor }
}

describe('compact storage, per-lecturer folders, template materials & change requests', () => {
  test('audit.jsonl persists commits, discards rolled-back tx writes, and drops audit_logs table', async () => {
    const w = await setupWorld()
    try {
      const tableNames = w.client.sqlite
        .query("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name: string }>
      expect(tableNames.some((t) => t.name === 'audit_logs')).toBe(false)

      const logPath = join(w.dir, 'logs', 'audit.jsonl')
      expect(existsSync(logPath)).toBe(true)

      const beforeCount = listAuditLogs(w.admin, 500, w.client.db).length
      expect(() =>
        w.client.db.transaction(
          (tx) => {
            insertAuditLogInTx(tx, {
              actor: w.admin,
              action: 'phantom.rolled_back',
              entityType: 'system',
              entityId: 'x',
              summary: 'Should never be persisted',
            })
            throw new Error('force rollback')
          },
          { behavior: 'immediate' },
        ),
      ).toThrow('force rollback')
      expect(listAuditLogs(w.admin, 500, w.client.db).length).toBe(beforeCount)
      expect(readFileSync(logPath, 'utf8')).not.toContain('phantom.rolled_back')

      resetPlatformDataset(
        w.admin,
        { confirmation: 'RESET LUMINOVIA', keepWiki: true, keepSettings: true },
        w.client.db,
      )
      const afterReset = listAuditLogs(w.admin, 500, w.client.db)
      expect(afterReset.length).toBe(1)
      expect(afterReset[0]?.action).toBe('system.dataset_reset')
    } finally {
      w.client.close()
    }
  })

  test('per-lecturer folder hierarchy writes and cleans empty parent dirs', async () => {
    const w = await setupWorld()
    try {
      const lecRel = buildStoredRelativePath({
        ownerUserId: w.lecActor.id,
        isLecturerOwner: true,
        category: 'cv',
        ext: '.pdf',
      })
      const compRel = buildStoredRelativePath({
        ownerUserId: w.compActor.id,
        isLecturerOwner: false,
        companyId: w.comp.id,
        category: 'material',
        ext: '.pdf',
      })
      expect(lecRel.startsWith(`lecturers/${w.lecActor.id}/cv/`)).toBe(true)
      expect(compRel.startsWith(`companies/${w.comp.id}/material/`)).toBe(true)

      writeStoredFile(w.filesDir, lecRel, new TextEncoder().encode('%PDF-1.4'))
      const lecFilePath = join(w.filesDir, lecRel)
      expect(existsSync(lecFilePath)).toBe(true)

      removeStoredFiles(w.filesDir, [lecRel])
      expect(existsSync(lecFilePath)).toBe(false)
      expect(existsSync(join(w.filesDir, 'lecturers', w.lecActor.id))).toBe(false)
    } finally {
      w.client.close()
    }
  })

  test('syncStorageDirectoryLayout migrates flat files and updateFileRecord relocates across category folders', async () => {
    const w = await setupWorld()
    try {
      const legacyName = 'legacy-cv-test.pdf'
      writeStoredFile(w.filesDir, legacyName, new TextEncoder().encode('%PDF-1.4-legacy'))
      const created = createFileRecord(
        w.lecActor,
        {
          category: 'cv',
          label: 'Lebenslauf',
          originalName: 'cv.pdf',
          storedName: legacyName,
          mimeType: 'application/pdf',
          sizeBytes: 15,
        },
        w.client.db,
      )
      expect(existsSync(join(w.filesDir, legacyName))).toBe(true)

      const syncRes = syncStorageDirectoryLayout(w.filesDir, w.client.db)
      expect(syncRes.relocatedFiles).toBe(1)
      expect(syncRes.updatedRecords).toBe(1)
      const expectedCvPath = `lecturers/${w.lecActor.id}/cv/${legacyName}`
      expect(existsSync(join(w.filesDir, legacyName))).toBe(false)
      expect(existsSync(join(w.filesDir, expectedCvPath))).toBe(true)
      expect(existsSync(join(w.dir, 'logs'))).toBe(true)
      expect(existsSync(join(w.dir, 'imports', 'processed'))).toBe(true)
      expect(existsSync(join(w.filesDir, 'companies'))).toBe(true)
      expect(existsSync(join(w.filesDir, 'users'))).toBe(true)

      const updated = updateFileRecord(
        w.lecActor,
        created.id,
        { category: 'material' },
        w.client.db,
        w.filesDir,
      )
      const expectedMaterialPath = `lecturers/${w.lecActor.id}/material/${legacyName}`
      expect(updated.storedName).toBe(expectedMaterialPath)
      expect(existsSync(join(w.filesDir, expectedCvPath))).toBe(false)
      expect(existsSync(join(w.filesDir, 'lecturers', w.lecActor.id, 'cv'))).toBe(false)
      expect(existsSync(join(w.filesDir, expectedMaterialPath))).toBe(true)
    } finally {
      w.client.close()
    }
  })

  test('template materials propagate to derived courses and 7-day reminder includes /materials', async () => {
    const w = await setupWorld()
    try {
      const tpl = createTemplate(
        w.compActor,
        {
          companyId: w.comp.id,
          title: 'TypeScript Template',
          description: 'Reusable TS training',
          className: 'FIAE',
          labels: ['TypeScript'],
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: true,
          meetingLink: null,
          companyPriceCents: 300000,
          lecturerPayoutOverrideMode: 'auto',
          lecturerPayoutOverrideValue: null,
          defaultSessions: [],
          internalNotes: '',
        },
        w.client.db,
      )
      createFileRecord(
        w.compActor,
        {
          templateId: tpl.id,
          category: 'material',
          label: 'Master Slides',
          originalName: 'slides.pdf',
          storedName: `companies/${w.comp.id}/material/slides.pdf`,
          mimeType: 'application/pdf',
          sizeBytes: 1024,
        },
        w.client.db,
      )
      const startSoon = addBerlinDays(formatBerlinDate(), 5)
      const course = publishTemplate(
        w.compActor,
        tpl.id,
        {
          status: 'published',
          lecturerId: null,
          sessions: [
            {
              startDate: startSoon,
              endDate: startSoon,
              startTime: '09:00',
              endTime: '17:00',
              label: 'Day 1',
            },
          ],
        },
        w.client.db,
      )
      claimCourse(w.lecActor, course.id, { confirmTerms: true }, w.client.db)

      const inherited = listFiles(w.lecActor, { courseId: course.id }, w.client.db)
      expect(inherited.some((f) => f.label === 'Master Slides' && f.templateId === tpl.id)).toBe(
        true,
      )

      const rem = enqueueDueCourseReminders(nowUtcIso(), w.client.db)
      expect(rem.enqueued).toBe(1)
      const remJob = listJobs(100, w.client.db).find((j) =>
        String((j.payload as { subject?: string }).subject ?? '').includes(
          'Erinnerung: Kurs startet in',
        ),
      )
      expect(remJob).toBeDefined()
      expect(String((remJob!.payload as { text?: string }).text ?? '')).toContain('/materials')

      const deletedTpl = deleteTemplate(w.admin, tpl.id, w.client.db)
      expect(deletedTpl.deleted).toBe(true)
      expect(deletedTpl.storedFileNames).toBeUndefined()

      const reattached = listFiles(w.lecActor, { courseId: course.id }, w.client.db)
      expect(
        reattached.some(
          (f) => f.label === 'Master Slides' && f.courseId === course.id && f.templateId === null,
        ),
      ).toBe(true)

      const unreferencedTpl = createTemplate(
        w.compActor,
        {
          companyId: w.comp.id,
          title: 'Unreferenced Template',
          description: 'No derived courses',
          className: '',
          labels: [],
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: true,
          meetingLink: null,
          companyPriceCents: 150000,
          lecturerPayoutOverrideMode: 'auto',
          lecturerPayoutOverrideValue: null,
          defaultSessions: [],
          internalNotes: '',
        },
        w.client.db,
      )
      const orphanStoredName = `companies/${w.comp.id}/material/orphan-slides.pdf`
      createFileRecord(
        w.compActor,
        {
          templateId: unreferencedTpl.id,
          category: 'material',
          label: 'Orphan Slides',
          originalName: 'orphan-slides.pdf',
          storedName: orphanStoredName,
          mimeType: 'application/pdf',
          sizeBytes: 512,
        },
        w.client.db,
      )
      const deletedUnreferenced = deleteTemplate(w.admin, unreferencedTpl.id, w.client.db)
      expect(deletedUnreferenced.storedFileNames).toEqual([orphanStoredName])
    } finally {
      w.client.close()
    }
  })

  test('company 7-day guard blocks direct remove/block and resolves change requests cleanly', async () => {
    const w = await setupWorld()
    try {
      const startSoon = addBerlinDays(formatBerlinDate(), 3)
      const course = createCourse(
        w.admin,
        {
          companyId: w.comp.id,
          lecturerId: w.lecActor.id,
          title: 'Urgent Course',
          description: 'Starts in 3 days',
          className: '',
          labels: [],
          status: 'assigned',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: true,
          meetingLink: null,
          companyPriceCents: 200000,
          lecturerPayoutMode: 'auto',
          lecturerPayoutValue: null,
          internalNotes: '',
          saveAsTemplate: false,
          sessions: [
            {
              startDate: startSoon,
              endDate: startSoon,
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
        },
        w.client.db,
      )

      expect(() =>
        rejectLecturerFromCourse(
          w.compActor,
          course.id,
          { reason: 'Zu spät', blockLecturer: false },
          w.client.db,
        ),
      ).toThrow(DaoError)
      expect(() =>
        blockLecturerForCompany(
          w.compActor,
          w.comp.id,
          { lecturerId: w.lecActor.id, reason: 'Zu spät' },
          w.client.db,
        ),
      ).toThrow(DaoError)

      const req = createChangeRequest(
        w.compActor,
        {
          courseId: course.id,
          lecturerId: w.lecActor.id,
          requestType: 'remove_lecturer',
          reason: 'Krankheitsfall beim Dozenten',
        },
        w.client.db,
      )
      expect(existsSync(join(w.dir, 'logs', 'change-requests.json'))).toBe(true)
      expect(listChangeRequests(w.admin, w.client.db).length).toBe(1)

      const resolved = resolveChangeRequest(
        w.admin,
        req.id,
        { decision: 'approve', resolutionNote: 'Freigegeben' },
        w.client.db,
      )
      expect(resolved.decision).toBe('approve')
      expect(listChangeRequests(w.admin, w.client.db)).toEqual([])
      expect(
        listAuditLogs(w.admin, 100, w.client.db).some(
          (l) => l.action === 'change_request.approved',
        ),
      ).toBe(true)
    } finally {
      w.client.close()
    }
  })

  test('default-wiki.luminovia.v1.json imports directly and job pruning removes stale rows', async () => {
    const w = await setupWorld()
    try {
      const imp = importEntityEnvelope(w.admin, defaultWikiBundle, w.client.db)
      expect(imp.importedCount).toBe(12)

      const oldIso = new Date(Date.now() - 40 * 86_400_000).toISOString()
      w.client.db
        .insert(s.jobs)
        .values({
          id: 'old-done-job',
          type: 'email:send',
          payloadJson: '{}',
          status: 'completed',
          attempts: 1,
          maxAttempts: 5,
          runAfter: oldIso,
          createdAt: oldIso,
          updatedAt: oldIso,
        })
        .run()
      w.client.db
        .insert(s.notifications)
        .values({
          id: 'old-read-note',
          userId: w.admin.id,
          category: 'system',
          title: 'Old',
          body: 'Old',
          link: '/',
          isRead: true,
          readAt: oldIso,
          createdAt: oldIso,
        })
        .run()
      const pruned = pruneOldJobsAndNotifications(w.client.db, nowUtcIso())
      expect(pruned.prunedJobs).toBe(1)
      expect(pruned.prunedNotifications).toBe(1)
    } finally {
      w.client.close()
    }
  })

  test('syncDatabaseSchema upgrades previous schema cleanly without duplicate index errors or column corruption', async () => {
    const client = createDbClient(':memory:')
    try {
      await syncDatabaseSchema(client.db)

      client.sqlite.exec('PRAGMA foreign_keys = OFF;')
      client.sqlite.exec('DROP TABLE courses; DROP TABLE files;')
      client.sqlite.exec(`
        CREATE TABLE \`audit_logs\` (\`id\` text PRIMARY KEY NOT NULL, \`action\` text NOT NULL);
        INSERT INTO audit_logs VALUES ('al-1', 'legacy');
        CREATE TABLE \`courses\` (
          \`id\` text PRIMARY KEY NOT NULL,
          \`course_code\` text NOT NULL,
          \`company_id\` text NOT NULL,
          \`lecturer_id\` text,
          \`template_id\` text,
          \`title\` text NOT NULL,
          \`description\` text NOT NULL,
          \`status\` text DEFAULT 'draft' NOT NULL,
          \`requires_exam\` integer DEFAULT false NOT NULL,
          \`requires_certification\` integer DEFAULT false NOT NULL,
          \`access_type\` text DEFAULT 'company_credentials' NOT NULL,
          \`credentials_provided\` integer DEFAULT false NOT NULL,
          \`meeting_link\` text,
          \`company_price_cents\` integer DEFAULT 0 NOT NULL,
          \`lecturer_payout_mode\` text DEFAULT 'auto' NOT NULL,
          \`lecturer_payout_value\` integer,
          \`lecturer_fee_cents\` integer DEFAULT 0 NOT NULL,
          \`internal_notes\` text DEFAULT '' NOT NULL,
          \`first_start_date\` text NOT NULL,
          \`last_end_date\` text NOT NULL,
          \`total_days\` integer DEFAULT 1 NOT NULL,
          \`terms_confirmed_at\` text,
          \`reminder_sent_at\` text,
          \`created_at\` text NOT NULL,
          \`updated_at\` text NOT NULL,
          \`class_name\` text DEFAULT '' NOT NULL,
          \`labels_json\` text DEFAULT '[]' NOT NULL,
          FOREIGN KEY (\`company_id\`) REFERENCES \`companies\`(\`id\`) ON UPDATE no action ON DELETE cascade,
          FOREIGN KEY (\`lecturer_id\`) REFERENCES \`users\`(\`id\`) ON UPDATE no action ON DELETE set null,
          FOREIGN KEY (\`template_id\`) REFERENCES \`course_templates\`(\`id\`) ON UPDATE no action ON DELETE set null
        );
        CREATE UNIQUE INDEX \`courses_course_code_unique\` ON \`courses\` (\`course_code\`);
        CREATE INDEX \`courses_company_start_idx\` ON \`courses\` (\`company_id\`,\`first_start_date\`);
        CREATE INDEX \`courses_lecturer_start_idx\` ON \`courses\` (\`lecturer_id\`,\`first_start_date\`);
        CREATE INDEX \`courses_status_start_idx\` ON \`courses\` (\`status\`,\`first_start_date\`);
        CREATE TABLE \`files\` (
          \`id\` text PRIMARY KEY NOT NULL,
          \`owner_user_id\` text NOT NULL,
          \`company_id\` text,
          \`course_id\` text,
          \`category\` text NOT NULL,
          \`label\` text DEFAULT '' NOT NULL,
          \`original_name\` text NOT NULL,
          \`stored_name\` text NOT NULL,
          \`mime_type\` text NOT NULL,
          \`size_bytes\` integer NOT NULL,
          \`created_at\` text NOT NULL,
          FOREIGN KEY (\`owner_user_id\`) REFERENCES \`users\`(\`id\`) ON UPDATE no action ON DELETE cascade,
          FOREIGN KEY (\`company_id\`) REFERENCES \`companies\`(\`id\`) ON UPDATE no action ON DELETE set null,
          FOREIGN KEY (\`course_id\`) REFERENCES \`courses\`(\`id\`) ON UPDATE no action ON DELETE set null
        );
        CREATE UNIQUE INDEX \`files_stored_name_unique\` ON \`files\` (\`stored_name\`);
        CREATE INDEX \`files_owner_cat_idx\` ON \`files\` (\`owner_user_id\`,\`category\`);
        CREATE INDEX \`files_course_idx\` ON \`files\` (\`course_id\`);
      `)
      client.sqlite.exec('PRAGMA foreign_keys = ON;')

      client.sqlite.exec(`
        INSERT INTO companies (id, code, name, contact_person, contact_email, created_at, updated_at)
        VALUES ('comp-up', 'UP', 'Upgrade GmbH', 'Max', 'max@upgrade.de', '2026-01-01', '2026-01-01');
        INSERT INTO users (id, email, password_hash, name, role, created_at, updated_at)
        VALUES ('usr-up', 'lec@upgrade.de', 'hash', 'Lec', 'lecturer', '2026-01-01', '2026-01-01');
        INSERT INTO courses (id, course_code, company_id, title, description, first_start_date, last_end_date, created_at, updated_at)
        VALUES ('crs-up', 'K-UP-1', 'comp-up', 'Title', 'Desc', '2027-02-01', '2027-02-02', '2026-01-01', '2026-01-01');
        INSERT INTO files (id, owner_user_id, course_id, category, original_name, stored_name, mime_type, size_bytes, created_at)
        VALUES ('file-up', 'usr-up', 'crs-up', 'invoice', 'inv.pdf', 'inv-up.pdf', 'application/pdf', 123, '2026-01-01');
        INSERT INTO invoices (id, invoice_number, lecturer_id, course_id, file_id, amount_cents, created_at, updated_at)
        VALUES ('inv-up', 'RE-UP-1', 'usr-up', 'crs-up', 'file-up', 1000, '2026-01-01', '2026-01-01');
      `)

      const first = await syncDatabaseSchema(client.db)
      expect(first.droppedTables).toContain('audit_logs')
      expect(first.appliedStatements).toBeGreaterThan(0)

      const fileRow = client.db.query.files
        .findFirst({
          where: (f, { eq }) => eq(f.id, 'file-up'),
        })
        .sync()
      expect(fileRow?.templateId).toBeNull()

      const courseRow = client.db.query.courses
        .findFirst({
          where: (c, { eq }) => eq(c.id, 'crs-up'),
        })
        .sync()
      expect(courseRow?.startNotificationSentAt).toBeNull()

      const invoiceRow = client.db.query.invoices
        .findFirst({
          where: (i, { eq }) => eq(i.id, 'inv-up'),
        })
        .sync()
      expect(invoiceRow?.fileId).toBe('file-up')
      expect(client.sqlite.query('PRAGMA foreign_key_check').all()).toEqual([])

      const second = await syncDatabaseSchema(client.db)
      expect(second.droppedTables).toEqual([])
      expect(second.appliedStatements).toBe(0)
    } finally {
      client.close()
    }
  })

  test('syncDatabaseSchema performs atomic copy-sort-drop rebuild preserving rows and child FKs', async () => {
    const client = createDbClient(':memory:')
    try {
      await syncDatabaseSchema(client.db)

      client.sqlite.exec('PRAGMA foreign_keys = OFF;')
      client.sqlite.exec('DROP TABLE courses;')
      client.sqlite.exec(`
        CREATE TABLE \`courses\` (
          \`id\` text PRIMARY KEY NOT NULL,
          \`course_code\` text NOT NULL,
          \`company_id\` text NOT NULL,
          \`lecturer_id\` text,
          \`template_id\` text,
          \`description\` text NOT NULL,
          \`class_name\` text DEFAULT '' NOT NULL,
          \`labels_json\` text DEFAULT '[]' NOT NULL,
          \`status\` text DEFAULT 'draft' NOT NULL,
          \`requires_exam\` integer DEFAULT false NOT NULL,
          \`requires_certification\` integer DEFAULT false NOT NULL,
          \`access_type\` text DEFAULT 'company_credentials' NOT NULL,
          \`credentials_provided\` integer DEFAULT false NOT NULL,
          \`meeting_link\` text,
          \`company_price_cents\` integer DEFAULT 0 NOT NULL,
          \`lecturer_payout_mode\` text DEFAULT 'auto' NOT NULL,
          \`lecturer_payout_value\` integer,
          \`lecturer_fee_cents\` integer DEFAULT 0 NOT NULL,
          \`internal_notes\` text,
          \`first_start_date\` text NOT NULL,
          \`last_end_date\` text NOT NULL,
          \`total_days\` integer,
          \`terms_confirmed_at\` text,
          \`reminder_sent_at\` text,
          \`start_notification_sent_at\` text,
          \`created_at\` text NOT NULL,
          \`updated_at\` text NOT NULL,
          FOREIGN KEY (\`company_id\`) REFERENCES \`companies\`(\`id\`) ON UPDATE no action ON DELETE cascade,
          FOREIGN KEY (\`lecturer_id\`) REFERENCES \`users\`(\`id\`) ON UPDATE no action ON DELETE set null,
          FOREIGN KEY (\`template_id\`) REFERENCES \`course_templates\`(\`id\`) ON UPDATE no action ON DELETE set null
        );
        CREATE UNIQUE INDEX \`courses_course_code_unique\` ON \`courses\` (\`course_code\`);
        CREATE INDEX \`courses_company_start_idx\` ON \`courses\` (\`company_id\`,\`first_start_date\`);
        CREATE INDEX \`courses_company_start_idx_dup\` ON \`courses\` (\`company_id\`,\`first_start_date\`);
        CREATE INDEX \`courses_lecturer_start_idx\` ON \`courses\` (\`lecturer_id\`,\`first_start_date\`);
        CREATE INDEX \`courses_status_start_idx\` ON \`courses\` (\`status\`,\`first_start_date\`);
      `)
      client.sqlite.exec('PRAGMA foreign_keys = ON;')

      client.sqlite.exec(`
        INSERT INTO companies (id, code, name, contact_person, contact_email, created_at, updated_at)
        VALUES ('comp-rb', 'RB', 'Rebuild GmbH', 'Eva', 'eva@rebuild.de', '2026-01-01', '2026-01-01');
        INSERT INTO users (id, email, password_hash, name, role, created_at, updated_at)
        VALUES ('usr-rb', 'lec@rebuild.de', 'hash', 'Lec Rebuild', 'lecturer', '2026-01-01', '2026-01-01');
        INSERT INTO courses (id, course_code, company_id, lecturer_id, description, internal_notes, first_start_date, last_end_date, total_days, created_at, updated_at)
        VALUES ('crs-rb', 'K-RB-1', 'comp-rb', 'usr-rb', 'Rebuild course', NULL, '2027-03-01', '2027-03-03', NULL, '2026-01-01', '2026-01-01');
        INSERT INTO course_sessions (id, course_id, start_date, end_date, start_time, end_time, label, sort_order)
        VALUES ('sess-rb', 'crs-rb', '2027-03-01', '2027-03-03', '09:00', '17:00', 'Day 1', 0);
        INSERT INTO files (id, owner_user_id, course_id, category, original_name, stored_name, mime_type, size_bytes, created_at)
        VALUES ('file-rb', 'usr-rb', 'crs-rb', 'material', 'rb.pdf', 'rb-mat.pdf', 'application/pdf', 456, '2026-01-01');
        INSERT INTO invoices (id, invoice_number, lecturer_id, course_id, file_id, amount_cents, created_at, updated_at)
        VALUES ('inv-rb', 'RE-RB-1', 'usr-rb', 'crs-rb', 'file-rb', 2500, '2026-01-01', '2026-01-01');
      `)

      const first = await syncDatabaseSchema(client.db)
      expect(first.appliedStatements).toBeGreaterThan(0)

      const rebuiltCourse = client.db.query.courses
        .findFirst({ where: (c, { eq }) => eq(c.id, 'crs-rb') })
        .sync()
      expect(rebuiltCourse).toBeDefined()
      expect(rebuiltCourse?.title).toBe('')
      expect(rebuiltCourse?.internalNotes).toBe('')
      expect(rebuiltCourse?.totalDays).toBe(1)
      expect(rebuiltCourse?.description).toBe('Rebuild course')

      const childSession = client.db.query.courseSessions
        .findFirst({ where: (cs, { eq }) => eq(cs.id, 'sess-rb') })
        .sync()
      expect(childSession?.courseId).toBe('crs-rb')

      const childFile = client.db.query.files
        .findFirst({ where: (f, { eq }) => eq(f.id, 'file-rb') })
        .sync()
      expect(childFile?.courseId).toBe('crs-rb')

      const childInvoice = client.db.query.invoices
        .findFirst({ where: (i, { eq }) => eq(i.id, 'inv-rb') })
        .sync()
      expect(childInvoice?.courseId).toBe('crs-rb')
      expect(childInvoice?.fileId).toBe('file-rb')

      expect(client.sqlite.query('PRAGMA foreign_key_check').all()).toEqual([])

      const second = await syncDatabaseSchema(client.db)
      expect(second.droppedTables).toEqual([])
      expect(second.appliedStatements).toBe(0)
    } finally {
      client.close()
    }
  })

  test('change-requests.json is physically unlinked once the last pending request is resolved', async () => {
    const w = await setupWorld()
    try {
      const changeRequestsPath = join(w.dir, 'logs', 'change-requests.json')
      expect(existsSync(changeRequestsPath)).toBe(false)

      const req = createChangeRequest(
        w.compActor,
        {
          lecturerId: w.lecActor.id,
          requestType: 'block_lecturer',
          reason: 'Temporäre Sperrung prüfen',
        },
        w.client.db,
      )
      expect(existsSync(changeRequestsPath)).toBe(true)

      resolveChangeRequest(
        w.admin,
        req.id,
        { decision: 'reject', resolutionNote: 'Abgelehnt' },
        w.client.db,
      )
      expect(listChangeRequests(w.admin, w.client.db)).toEqual([])
      expect(existsSync(changeRequestsPath)).toBe(false)
    } finally {
      w.client.close()
    }
  })

  test('auto-assigns balanced and semantic chromatic tones when tone is omitted', async () => {
    const w = await setupWorld()
    try {
      const createdCompanies = [
        { code: 'ALPHA', name: 'Alpha GmbH', email: 'a@test.de' },
        { code: 'BETA', name: 'Beta AG', email: 'b@test.de' },
        { code: 'GAMMA', name: 'Gamma KG', email: 'c@test.de' },
        { code: 'DELTA', name: 'Delta SE', email: 'd@test.de' },
      ].map((c) =>
        createCompany(
          w.admin,
          {
            code: c.code,
            name: c.name,
            contactPerson: 'Max Mustermann',
            contactEmail: c.email,
            phone: '040',
            description: '',
            defaultHasCredentials: false,
          },
          w.client.db,
        ),
      )
      const companyTones = createdCompanies.map((c) => c.labelTone)
      expect(new Set(companyTones).size).toBe(4)
      for (const tone of companyTones) {
        expect((CHROMATIC_TONES as readonly string[]).includes(tone)).toBe(true)
      }

      const cloudLabel = createLabel(w.admin, { name: 'Cloud Architektur' }, w.client.db)
      const aiLabel = createLabel(w.admin, { name: 'Python & KI' }, w.client.db)
      const financeLabel = createLabel(w.admin, { name: 'Finanzen & BWL' }, w.client.db)
      expect(cloudLabel.tone).toBe('blue')
      expect(aiLabel.tone).toBe('mint')
      expect(financeLabel.tone).toBe('yellow')

      const billingWiki = upsertWikiArticle(
        w.admin,
        {
          slug: 'auto-tone-billing',
          category: 'billing',
          titleDe: 'Abrechnung',
          titleEn: 'Billing',
          summaryDe: 'Kurzinfo Abrechnung',
          summaryEn: 'Billing summary',
          bodyDe: 'Inhalt',
          bodyEn: 'Content',
          sortOrder: 90,
        },
        undefined,
        w.client.db,
      )
      const lecturerWiki = upsertWikiArticle(
        w.admin,
        {
          slug: 'auto-tone-lecturers',
          category: 'lecturers',
          titleDe: 'Dozenten',
          titleEn: 'Lecturers',
          summaryDe: 'Kurzinfo Dozenten',
          summaryEn: 'Lecturers summary',
          bodyDe: 'Inhalt',
          bodyEn: 'Content',
          sortOrder: 91,
        },
        undefined,
        w.client.db,
      )
      expect(billingWiki.tone).toBe('yellow')
      expect(lecturerWiki.tone).toBe('mint')

      const event = createCalendarEvent(
        w.admin,
        {
          title: 'Internes Planungstreffen',
          description: '',
          startDate: formatBerlinDate(),
          endDate: formatBerlinDate(),
          startTime: '10:00',
          endTime: '11:00',
        },
        w.client.db,
      )
      expect((CHROMATIC_TONES as readonly string[]).includes(event.tone)).toBe(true)
    } finally {
      w.client.close()
    }
  })
})
