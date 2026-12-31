import { describe, expect, test } from 'bun:test'
import { DaoError, listAuditLogs, type SessionActor } from '../../server/dao/audit.dao'
import {
  createCalendarEvent,
  deleteCalendarEvent,
  listCalendarEvents,
  updateCalendarEvent,
} from '../../server/dao/calendar.dao'
import {
  blockLecturerForCompany,
  createCompany,
  deleteCompanyCascading,
  listCompanies,
  listCompanyBlocks,
  unblockLecturerForCompany,
  updateCompany,
} from '../../server/dao/companies.dao'
import {
  claimCourse,
  createCourse,
  deleteCourse,
  getCourseById,
  listCourses,
  updateCourse,
  type CourseDto,
} from '../../server/dao/courses.dao'
import { createFileRecord } from '../../server/dao/files.dao'
import {
  computeInvoiceUrgency,
  createInvoice,
  deleteInvoice,
  getFinanceSummary,
  updateInvoiceByAdmin,
  updateInvoiceStatus,
} from '../../server/dao/finance.dao'
import { createRating, deleteRating } from '../../server/dao/ratings.dao'
import {
  executeCourseImport,
  exportCoursesAsZip,
  exportEntityData,
} from '../../server/dao/import-export.dao'
import { createLabel, deleteLabel, listLabels } from '../../server/dao/labels.dao'
import {
  listLecturers,
  updateLecturerPayout,
  updateLecturerProfile,
} from '../../server/dao/lecturers.dao'
import { listNotifications } from '../../server/dao/notifications.dao'
import { syncDatabaseSchema } from '../../server/dao/schema-sync.dao'
import { resetPlatformDataset, updateSystemSettings } from '../../server/dao/settings.dao'
import {
  createTicket,
  deleteTicket,
  replyToTicket,
  updateTicketStatus,
  upsertWikiArticle,
} from '../../server/dao/support.dao'
import { listJobs } from '../../server/dao/jobs.dao'
import { createUser, deleteUserCascading, updateUserByAdmin } from '../../server/dao/users.dao'
import { createDbClient, type AppDatabase } from '../../server/db/client'
import type { CreateUserInput } from '../../shared/schemas/auth'
import type { LuminoviaTone, UserRole } from '../../shared/schemas/common'
import type { CreateCourseInput } from '../../shared/schemas/courses'
import {
  IMPORT_EXPORT_SCHEMA_VERSION,
  importCourseItemSchema,
  importEnvelopeSchema,
  type ImportCourseItem,
} from '../../shared/schemas/import-export'
import type { UpdateSystemSettingsInput } from '../../shared/schemas/settings'
import { addBerlinDays, formatBerlinDate } from '../../shared/utils/dates'
import { createZipArchive, extractJsonFilesFromZip } from '../../shared/utils/zip'

const DUMMY_HASH = '$argon2id$v=19$m=65536,t=2,p=1$dummy$dummyhashvalue'

interface OutboxMailPayload {
  to: string
  subject: string
  text: string
  attachments?: Array<{ fileId: string; filename?: string }>
}

function expectDaoError(fn: () => unknown, expectedStatus: number, expectedCode: string): void {
  try {
    fn()
    throw new Error(`Expected DaoError(${expectedStatus}, ${expectedCode}) but succeeded`)
  } catch (error) {
    expect(error).toBeInstanceOf(DaoError)
    const daoError = error as DaoError
    expect(daoError.statusCode).toBe(expectedStatus)
    expect(daoError.code).toBe(expectedCode)
  }
}

function makeSession(startDate: string, endDate: string, label = '') {
  return { startDate, endDate, startTime: '09:00', endTime: '17:00', label }
}

const BOOT: SessionActor = {
  id: 'boot',
  email: 'boot@luminovia.test',
  name: 'Boot',
  role: 'admin',
  companyId: null,
}

function makeCourseInput(
  overrides: Partial<CreateCourseInput> & Pick<CreateCourseInput, 'title' | 'sessions'>,
): CreateCourseInput {
  return {
    description: 'Praxisnahes Fachmodul.',
    className: '',
    labels: [],
    status: 'draft',
    requiresExam: false,
    requiresCertification: false,
    accessType: 'company_credentials',
    credentialsProvided: true,
    companyPriceCents: 300000,
    lecturerPayoutMode: 'auto',
    internalNotes: '',
    saveAsTemplate: false,
    ...overrides,
  }
}

function makeSettingsInput(
  overrides: Partial<UpdateSystemSettingsInput> = {},
): UpdateSystemSettingsInput {
  return {
    smtpHost: '',
    smtpPort: 587,
    smtpSecure: false,
    smtpUser: '',
    smtpFrom: 'noreply@luminovia.org',
    defaultLocale: 'de',
    defaultColorMode: 'light',
    defaultOnboardingPassword: '',
    defaultPlatformShareBps: 5000,
    ...overrides,
  }
}

function newMails(db: AppDatabase, beforeIds: Set<string>): OutboxMailPayload[] {
  return listJobs(500, db)
    .filter((j) => !beforeIds.has(j.id))
    .map((j) => j.payload as OutboxMailPayload)
}

function mkActorUser(
  creator: SessionActor,
  db: AppDatabase,
  role: UserRole,
  email: string,
  name: string,
  extra: Partial<CreateUserInput> = {},
): SessionActor {
  const r = createUser(
    creator,
    { email, name, role, password: 'Password123!', ...extra },
    DUMMY_HASH,
    db,
  )
  return {
    id: r.id,
    email: r.email,
    name: r.name,
    role: r.role,
    companyId: r.companyId,
    isLecturer: r.isLecturer,
    canBookCourses: r.canBookCourses,
  }
}

function mkCompany(
  creator: SessionActor,
  db: AppDatabase,
  code: string,
  name: string,
  contactEmail: string,
  labelTone: LuminoviaTone = 'blue',
  defaultHasCredentials = false,
) {
  const contactPerson = `${name} Contact`
  return createCompany(
    creator,
    { code, name, labelTone, contactPerson, contactEmail, phone: '+49 40', defaultHasCredentials },
    db,
  )
}

async function setupWave2World() {
  const client = createDbClient(':memory:')
  await syncDatabaseSchema(client.db)
  const db = client.db
  const admin = mkActorUser(BOOT, db, 'admin', 'admin@luminovia.test', 'Alice Admin')
  const manager = mkActorUser(admin, db, 'manager', 'manager@luminovia.test', 'Max Manager')
  const companyA = mkCompany(admin, db, 'CBW', 'CBW Hamburg', 'cbw@company.test', 'blue', false)
  const companyB = mkCompany(admin, db, 'NORD', 'Nordlicht AG', 'nord@company.test', 'mint', true)
  const companyActorA = mkActorUser(admin, db, 'company', 'cbw@company.test', 'Sabine', {
    companyId: companyA.id,
  })
  const companyActorB = mkActorUser(admin, db, 'company', 'nord@company.test', 'Thomas', {
    companyId: companyB.id,
  })
  const lecturer = mkActorUser(admin, db, 'lecturer', 'elena@lecturer.test', 'Dr. Elena Vance', {
    canBookCourses: true,
    payoutMode: 'percent',
    payoutValue: 5000,
  })
  return { client, db, admin, manager, companyA, companyB, companyActorA, companyActorB, lecturer }
}

describe('Wave 2 & 3 — 4-Role Matrix, Booking Approval, Labels, Calendar, Invoices, Tickets & luminovia.v1 ZIP Import', () => {
  test('Test 1 — 4-Role (admin vs manager) & Dual-Role (isLecturer) Matrix', async () => {
    const w = await setupWave2World()
    try {
      expectDaoError(
        () => mkActorUser(w.manager, w.db, 'admin', 'rogue@luminovia.test', 'Rogue Admin'),
        403,
        'FORBIDDEN',
      )

      const managedComp = mkCompany(
        w.manager,
        w.db,
        'MGRC',
        'Manager Created GmbH',
        'petra@mgrc.test',
        'lilac',
      )
      expect(
        updateCompany(w.manager, managedComp.id, { name: 'Manager Edited GmbH' }, w.db).name,
      ).toBe('Manager Edited GmbH')

      const managedLec = mkActorUser(
        w.manager,
        w.db,
        'lecturer',
        'mgr-lec@lecturer.test',
        'Managed Lecturer',
      )
      updateLecturerProfile(
        w.manager,
        {
          headline: 'Cloud Trainer',
          bio: 'Managed bio',
          qualificationsText: 'AWS Pro',
          skills: ['AWS', 'Kubernetes'],
          phone: '+49 170 999',
          city: 'Hamburg',
          website: 'https://trainer.example',
        },
        managedLec.id,
        w.db,
      )
      const updatedPayout = updateLecturerPayout(
        w.manager,
        managedLec.id,
        { payoutMode: 'daily', payoutValue: 70000, canBookCourses: true },
        w.db,
      )
      expect(updatedPayout.payoutMode).toBe('daily')
      expect(updatedPayout.payoutValue).toBe(70000)

      expect(
        blockLecturerForCompany(
          w.manager,
          managedComp.id,
          { lecturerId: managedLec.id, reason: 'Temporary pause' },
          w.db,
        ).blocked,
      ).toBe(true)
      expect(listCompanyBlocks(w.manager, managedComp.id, w.db)).toHaveLength(1)
      expect(
        unblockLecturerForCompany(w.manager, managedComp.id, managedLec.id, w.db).unblocked,
      ).toBe(true)

      const draftCourse = createCourse(
        w.manager,
        makeCourseInput({
          companyId: managedComp.id,
          title: 'Manager Draft Course',
          sessions: [makeSession('2027-06-01', '2027-06-02')],
        }),
        w.db,
      )
      expect(
        updateCourse(w.manager, draftCourse.id, { title: 'Manager Draft Updated' }, w.db).title,
      ).toBe('Manager Draft Updated')
      expect(deleteCourse(w.manager, draftCourse.id, w.db).deleted).toBe(true)

      const publishedCourse = createCourse(
        w.manager,
        makeCourseInput({
          companyId: w.companyA.id,
          title: 'Manager Published Course',
          status: 'published',
          sessions: [makeSession('2027-07-05', '2027-07-06')],
        }),
        w.db,
      )
      const assignedCourse = createCourse(
        w.manager,
        makeCourseInput({
          companyId: w.companyA.id,
          lecturerId: w.lecturer.id,
          title: 'Manager Assigned Course',
          status: 'assigned',
          sessions: [makeSession('2027-07-12', '2027-07-13')],
        }),
        w.db,
      )

      const ticket = createTicket(
        w.manager,
        { subject: 'Manager Ticket', category: 'course', priority: 'normal', body: 'Ops check' },
        w.db,
      )
      expect(replyToTicket(w.manager, ticket.id, { body: 'Follow-up' }, w.db).messageCount).toBe(2)

      const wiki = upsertWikiArticle(
        w.manager,
        {
          slug: 'manager-ops-guide',
          category: 'workflow',
          tone: 'sky',
          titleDe: 'Leitfaden',
          titleEn: 'Guide',
          summaryDe: 'Kurz',
          summaryEn: 'Short',
          bodyDe: 'Inhalt',
          bodyEn: 'Body',
          sortOrder: 50,
        },
        undefined,
        w.db,
      )
      expect(wiki.slug).toBe('manager-ops-guide')
      expect(listAuditLogs(w.manager, 50, w.db).length).toBeGreaterThan(0)

      const rating = createRating(
        w.companyActorA,
        { lecturerId: w.lecturer.id, courseId: assignedCourse.id, stars: 5, comment: 'Great' },
        w.db,
      )
      const invoice = createInvoice(
        w.lecturer,
        {
          invoiceNumber: 'RE-MGR-01',
          courseId: assignedCourse.id,
          amountCents: 150000,
          notes: '',
        },
        undefined,
        w.db,
      )

      expectDaoError(() => deleteUserCascading(w.manager, managedLec.id, w.db), 403, 'FORBIDDEN')
      expectDaoError(
        () => deleteCompanyCascading(w.manager, managedComp.id, w.db),
        403,
        'FORBIDDEN',
      )
      expectDaoError(() => deleteCourse(w.manager, publishedCourse.id, w.db), 403, 'FORBIDDEN')
      expectDaoError(() => deleteCourse(w.manager, assignedCourse.id, w.db), 403, 'FORBIDDEN')
      expectDaoError(() => deleteTicket(w.manager, ticket.id, w.db), 403, 'FORBIDDEN')
      expectDaoError(() => deleteRating(w.manager, rating.id, w.db), 403, 'FORBIDDEN')
      expectDaoError(() => deleteInvoice(w.manager, invoice.id, w.db), 403, 'FORBIDDEN')
      expectDaoError(
        () => updateSystemSettings(w.manager, makeSettingsInput(), w.db),
        403,
        'FORBIDDEN',
      )
      expectDaoError(
        () =>
          resetPlatformDataset(
            w.manager,
            { confirmation: 'RESET LUMINOVIA', keepWiki: true, keepSettings: true },
            w.db,
          ),
        403,
        'FORBIDDEN',
      )

      // Dual-role admin with isLecturer: true defaults to fixed / 0 EUR fee (100% platform share)
      const dualAdminRow = createUser(
        w.admin,
        {
          email: 'founder@luminovia.test',
          name: 'Founder Trainer',
          role: 'admin',
          isLecturer: true,
          password: 'Password123!',
        },
        DUMMY_HASH,
        w.db,
      )
      expect(dualAdminRow.isLecturer).toBe(true)
      expect(dualAdminRow.canBookCourses).toBe(true)
      expect(dualAdminRow.payoutMode).toBe('fixed')
      expect(dualAdminRow.payoutValue).toBe(0)
      const adminDual: SessionActor = {
        id: dualAdminRow.id,
        email: dualAdminRow.email,
        name: dualAdminRow.name,
        role: 'admin',
        companyId: null,
        isLecturer: true,
        canBookCourses: true,
      }
      const dualInDir = listLecturers(w.admin, w.db).find((l) => l.id === adminDual.id)
      expect(dualInDir?.payoutMode).toBe('fixed')
      expect(dualInDir?.payoutValue).toBe(0)

      const dualCourse = createCourse(
        adminDual,
        makeCourseInput({
          companyId: w.companyA.id,
          lecturerId: adminDual.id,
          title: 'Founder Taught Executive Bootcamp',
          status: 'assigned',
          companyPriceCents: 450000,
          sessions: [makeSession('2027-08-02', '2027-08-04')],
        }),
        w.db,
      )
      expect(dualCourse.lecturerFeeCents).toBe(0)
      expect(dualCourse.marginCents).toBe(450000)
      expect(dualCourse.platformSharePercent).toBe(100)

      const mineCourses = listCourses(adminDual, { scope: 'mine' }, w.db)
      expect(mineCourses).toHaveLength(1)
      expect(mineCourses[0]?.id).toBe(dualCourse.id)

      const personalFinance = getFinanceSummary(adminDual, undefined, w.db, 'personal')
      expect(personalFinance.role).toBe('lecturer')
      if (personalFinance.role === 'lecturer') {
        expect(personalFinance.totalCourses).toBe(1)
        expect(personalFinance.taughtDays).toBe(3)
        expect(personalFinance.totalEarnedCents).toBe(0)
      }
    } finally {
      w.client.close()
    }
  })

  test('Test 2 — Lecturer Booking Approval (canBookCourses) & Claim CV Attachment', async () => {
    const w = await setupWave2World()
    try {
      const pendingActor = mkActorUser(
        w.admin,
        w.db,
        'lecturer',
        'pending@lecturer.test',
        'Pending Lecturer',
        {
          canBookCourses: false,
          headline: 'DevOps Specialist',
          phone: '+49 175 1234567',
          payoutMode: 'percent',
          payoutValue: 5000,
        },
      )
      expect(pendingActor.canBookCourses).toBe(false)

      const jobIdsBeforePublish = new Set(listJobs(500, w.db).map((j) => j.id))
      const openCourse = createCourse(
        w.admin,
        makeCourseInput({
          companyId: w.companyA.id,
          title: 'Kubernetes Security Bootcamp',
          status: 'published',
          accessType: 'company_credentials',
          credentialsProvided: false,
          companyPriceCents: 400000,
          sessions: [makeSession('2027-09-06', '2027-09-08', 'K8s Lab')],
        }),
        w.db,
      )

      const tenderPayloads = newMails(w.db, jobIdsBeforePublish).filter((p) =>
        p.subject.includes('Neuer Kurs verfügbar'),
      )
      expect(tenderPayloads.some((p) => p.to === w.lecturer.email)).toBe(true)
      expect(tenderPayloads.some((p) => p.to === pendingActor.email)).toBe(false)

      expectDaoError(
        () => claimCourse(pendingActor, openCourse.id, { confirmTerms: true }, w.db),
        403,
        'BOOKING_NOT_APPROVED',
      )

      expect(
        updateLecturerPayout(
          w.manager,
          pendingActor.id,
          { payoutMode: 'percent', payoutValue: 5500, canBookCourses: true },
          w.db,
        ).canBookCourses,
      ).toBe(true)
      expect(
        updateUserByAdmin(w.admin, pendingActor.id, { canBookCourses: true }, undefined, w.db)
          .canBookCourses,
      ).toBe(true)
      pendingActor.canBookCourses = true

      const cvFile = createFileRecord(
        pendingActor,
        {
          category: 'cv',
          label: 'Aktueller Lebenslauf 2027',
          originalName: 'cv-pending-lecturer-2027.pdf',
          storedName: 'stored-cv-pending-2027.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 8192,
        },
        w.db,
      )

      const jobIdsBeforeClaim = new Set(listJobs(500, w.db).map((j) => j.id))
      const claimed = claimCourse(pendingActor, openCourse.id, { confirmTerms: true }, w.db)
      expect(claimed.status).toBe('assigned')
      expect(claimed.lecturerId).toBe(pendingActor.id)
      expect(claimed.lecturerFeeCents).toBe(220000)

      const claimMails = newMails(w.db, jobIdsBeforeClaim)
      const lecturerMail = claimMails.find((m) => m.to === pendingActor.email)
      expect(lecturerMail?.subject).toContain('Buchungsbestätigung')
      expect(lecturerMail?.text).toContain('2200.00 EUR')

      const companyMail = claimMails.find((m) => m.to === w.companyA.contactEmail)
      expect(companyMail?.attachments).toEqual([
        { fileId: cvFile.id, filename: 'cv-pending-lecturer-2027.pdf' },
      ])
      expect(companyMail?.text).toContain(
        'Bitte übermitteln Sie dem Dozenten rechtzeitig die Zugangsdaten.',
      )

      const adminMail = claimMails.find((m) => m.to === w.admin.email)
      expect(adminMail?.text).toContain('Unternehmenspreis: 4000.00 EUR')
      expect(adminMail?.text).toContain('Dozentenhonorar: 2200.00 EUR')
    } finally {
      w.client.close()
    }
  })

  test('Test 3 — Topics/Labels (labels.dao.ts) & Class Name persistence + auto-creation', async () => {
    const w = await setupWave2World()
    try {
      const globalLabel = createLabel(w.admin, { name: 'Cloud Native', tone: 'blue' }, w.db)
      const managerLabel = createLabel(w.manager, { name: 'DevSecOps', tone: 'mint' }, w.db)
      const compALabel = createLabel(w.companyActorA, { name: 'CBW Umschulung', tone: 'sky' }, w.db)
      const compBLabel = createLabel(
        w.companyActorB,
        { name: 'Nordlicht Executive', tone: 'lilac' },
        w.db,
      )

      expectDaoError(
        () => createLabel(w.lecturer, { name: 'Forbidden Label', tone: 'slate' }, w.db),
        403,
        'FORBIDDEN',
      )
      expectDaoError(() => deleteLabel(w.lecturer, globalLabel.id, w.db), 403, 'FORBIDDEN')

      const visibleToCompA = listLabels(w.companyActorA, w.db).map((l) => l.name)
      expect(visibleToCompA).toEqual(
        expect.arrayContaining(['Cloud Native', 'DevSecOps', 'CBW Umschulung']),
      )
      expect(visibleToCompA).not.toContain('Nordlicht Executive')

      expectDaoError(() => deleteLabel(w.companyActorA, compBLabel.id, w.db), 403, 'FORBIDDEN')
      expectDaoError(() => deleteLabel(w.companyActorA, globalLabel.id, w.db), 403, 'FORBIDDEN')

      expect(deleteLabel(w.companyActorA, compALabel.id, w.db).deleted).toBe(true)
      expect(deleteLabel(w.manager, compBLabel.id, w.db).deleted).toBe(true)
      expect(deleteLabel(w.admin, managerLabel.id, w.db).deleted).toBe(true)

      const course = createCourse(
        w.companyActorA,
        makeCourseInput({
          title: 'Rechnungswesen & Förderung Intensiv',
          className: 'IFPP-2027-A',
          labels: ['SGB III', 'Finanzierung'],
          status: 'published',
          sessions: [makeSession('2027-10-04', '2027-10-06', 'IFPP Woche')],
        }),
        w.db,
      )
      expect(course.className).toBe('IFPP-2027-A')
      expect(course.labels).toEqual(['SGB III', 'Finanzierung'])

      const allLabels = listLabels(w.admin, w.db)
      expect(allLabels.find((l) => l.name === 'SGB III')?.companyId).toBe(w.companyA.id)
      expect(allLabels.find((l) => l.name === 'Finanzierung')?.companyId).toBe(w.companyA.id)
    } finally {
      w.client.close()
    }
  })

  test('Test 4 — Personal Calendar Events (calendar.dao.ts) & strict cross-user isolation', async () => {
    const w = await setupWave2World()
    try {
      const eventA = createCalendarEvent(
        w.lecturer,
        {
          title: 'Klausurvorbereitung TypeScript',
          description: 'Folien prüfen',
          startDate: '2027-05-10',
          endDate: '2027-05-11',
          startTime: '09:00',
          endTime: '12:00',
          tone: 'sky',
        },
        w.db,
      )
      expect(eventA.userId).toBe(w.lecturer.id)
      expect(listCalendarEvents(w.lecturer, undefined, w.db)).toHaveLength(1)
      expect(
        listCalendarEvents(w.lecturer, { from: '2027-05-01', to: '2027-05-31' }, w.db),
      ).toHaveLength(1)
      expect(
        listCalendarEvents(w.lecturer, { from: '2027-06-01', to: '2027-06-30' }, w.db),
      ).toHaveLength(0)

      expect(listCalendarEvents(w.manager, undefined, w.db)).toHaveLength(0)
      expect(listCalendarEvents(w.companyActorA, undefined, w.db)).toHaveLength(0)
      expectDaoError(
        () => updateCalendarEvent(w.manager, eventA.id, { title: 'Unauthorized Edit' }, w.db),
        403,
        'FORBIDDEN',
      )
      expectDaoError(() => deleteCalendarEvent(w.manager, eventA.id, w.db), 403, 'FORBIDDEN')
      expectDaoError(
        () => updateCalendarEvent(w.lecturer, 'non-existent-id', { title: 'Ghost' }, w.db),
        404,
        'EVENT_NOT_FOUND',
      )
      expectDaoError(
        () => deleteCalendarEvent(w.lecturer, 'non-existent-id', w.db),
        404,
        'EVENT_NOT_FOUND',
      )

      const updated = updateCalendarEvent(
        w.lecturer,
        eventA.id,
        { title: 'Klausurvorbereitung (Aktualisiert)', tone: 'lilac' },
        w.db,
      )
      expect(updated.title).toBe('Klausurvorbereitung (Aktualisiert)')
      expect(updated.tone).toBe('lilac')
      expect(deleteCalendarEvent(w.lecturer, eventA.id, w.db).deleted).toBe(true)
      expect(listCalendarEvents(w.lecturer, undefined, w.db)).toHaveLength(0)
    } finally {
      w.client.close()
    }
  })

  test('Test 5 — 1-Invoice-per-Course, 8-Tier Due-Date Urgency & Re-upload after Delete', async () => {
    const w = await setupWave2World()
    try {
      const today = formatBerlinDate()
      const course = createCourse(
        w.admin,
        makeCourseInput({
          companyId: w.companyA.id,
          lecturerId: w.lecturer.id,
          title: 'Invoicing Guard Workshop',
          status: 'completed',
          sessions: [makeSession(addBerlinDays(today, -10), addBerlinDays(today, -8))],
        }),
        w.db,
      )

      const submitInv = (invoiceNumber: string, dueDate: string) =>
        createInvoice(
          w.lecturer,
          { invoiceNumber, courseId: course.id, amountCents: 150000, dueDate, notes: '' },
          undefined,
          w.db,
        )

      const firstDueDate = addBerlinDays(today, 6)
      const inv1 = submitInv('RE-2027-0101', firstDueDate)
      expect(inv1.dueDate).toBe(firstDueDate)
      expect(inv1.urgency).toBe('due_soon')

      expectDaoError(
        () => submitInv('RE-2027-0102-DUP', addBerlinDays(today, 14)),
        409,
        'COURSE_ALREADY_INVOICED',
      )

      expect(deleteInvoice(w.admin, inv1.id, w.db).deleted).toBe(true)

      const replacement = submitInv('RE-2027-0103-REPLACED', addBerlinDays(today, -1))
      expect(replacement.courseId).toBe(course.id)
      expect(replacement.urgency).toBe('overdue')

      const urgencyCases = [
        [1, 'immediate'],
        [3, 'very_important'],
        [7, 'due_soon'],
        [14, 'important'],
        [30, 'normal'],
      ] as const
      for (const [offset, expected] of urgencyCases) {
        const res = updateInvoiceByAdmin(
          w.admin,
          replacement.id,
          { dueDate: addBerlinDays(today, offset) },
          w.db,
        )
        expect(res.urgency).toBe(expected)
      }
      expect(computeInvoiceUrgency('open', null, today)).toBe('normal')
      expect(
        updateInvoiceStatus(w.admin, replacement.id, { status: 'rejected' }, w.db).urgency,
      ).toBe('rejected')
      expect(updateInvoiceStatus(w.admin, replacement.id, { status: 'paid' }, w.db).urgency).toBe(
        'paid',
      )
    } finally {
      w.client.close()
    }
  })

  test('Test 6 — Support Ticket Assignment & defaultPlatformShareBps (60% platform share -> 40% lecturer fee)', async () => {
    const w = await setupWave2World()
    try {
      const ticket = createTicket(
        w.lecturer,
        {
          subject: 'Frage zu Laborzugang im Kursmodul',
          category: 'technical',
          priority: 'high',
          body: 'Bitte um Unterstützung beim Zugang.',
        },
        w.db,
      )
      expect(ticket.assignedToUserId).toBeNull()
      expect(ticket.assignedToName).toBeNull()

      const jobIdsBeforeAssign = new Set(listJobs(500, w.db).map((j) => j.id))
      const supportNotifsBefore = listNotifications(w.manager, { category: 'support' }, w.db).items
        .length

      const assignedTicket = updateTicketStatus(
        w.admin,
        ticket.id,
        { status: 'in_progress', assignedToUserId: w.manager.id },
        w.db,
      )
      expect(assignedTicket.assignedToUserId).toBe(w.manager.id)
      expect(assignedTicket.assignedToName).toBe(w.manager.name)
      expect(assignedTicket.status).toBe('in_progress')

      expect(
        newMails(w.db, jobIdsBeforeAssign).some(
          (m) => m.to === w.manager.email && m.subject.includes('Ticket zugewiesen'),
        ),
      ).toBe(true)

      const managerNotifs = listNotifications(w.manager, { category: 'support' }, w.db)
      expect(managerNotifs.items.length).toBeGreaterThan(supportNotifsBefore)
      expect(managerNotifs.items.some((n) => n.title.includes('Ticket zugewiesen'))).toBe(true)

      expect(
        updateSystemSettings(w.admin, makeSettingsInput({ defaultPlatformShareBps: 6000 }), w.db)
          .defaultPlatformShareBps,
      ).toBe(6000)

      const unlinkedAutoCourse = createCourse(
        w.admin,
        makeCourseInput({
          companyId: w.companyA.id,
          lecturerId: null,
          title: 'Open Auto-Payout Course (60/40 Split)',
          status: 'published',
          companyPriceCents: 250000,
          sessions: [makeSession('2027-11-15', '2027-11-16')],
        }),
        w.db,
      )
      expect(unlinkedAutoCourse.lecturerFeeCents).toBe(100000)
      expect(unlinkedAutoCourse.marginCents).toBe(150000)
      expect(unlinkedAutoCourse.platformSharePercent).toBe(60)

      const bareLecturerActor: SessionActor = {
        id: 'ghost-profileless-lecturer',
        email: 'bare@lecturer.test',
        name: 'Bare Lecturer',
        role: 'lecturer',
        companyId: null,
        isLecturer: true,
        canBookCourses: true,
      }
      expect(getCourseById(bareLecturerActor, unlinkedAutoCourse.id, w.db).lecturerFeeCents).toBe(
        100000,
      )
    } finally {
      w.client.close()
    }
  })

  test('Test 7 — luminovia.v1 Single JSON, Multi-File ZIP, and Nested ZIP-in-ZIP Course Import & Export Roundtrip', async () => {
    const client = createDbClient(':memory:')
    await syncDatabaseSchema(client.db)
    const db = client.db
    try {
      const admin = mkActorUser(BOOT, db, 'admin', 'admin@luminovia.test', 'Import Admin')
      const mkV1CourseObj = (overrides: Record<string, unknown>) => ({
        schemaVersion: IMPORT_EXPORT_SCHEMA_VERSION,
        entity: 'course',
        description: 'Modernes luminovia.v1 Kursdokument.',
        requiresExam: true,
        requiresCertification: true,
        accessType: 'company_credentials',
        credentialsProvided: true,
        lecturerPayoutMode: 'auto',
        ...overrides,
      })

      const singleEnvelope = importEnvelopeSchema.parse({
        schemaVersion: IMPORT_EXPORT_SCHEMA_VERSION,
        entity: 'courses',
        items: [
          mkV1CourseObj({
            title: 'CBW Investition & Finanzierung',
            className: 'KFM-2027-A',
            labels: ['KFM', 'Investition'],
            companyName: 'CBW GmbH',
            companyCode: 'CBW',
            companyPriceCents: 300000,
            lecturerPayoutMode: 'fixed',
            lecturerPayoutValue: 200000,
            sessions: [makeSession('2027-03-08', '2027-03-12', 'Blockwoche KFM')],
          }),
        ],
      })
      const singleRes = executeCourseImport(
        admin,
        {
          globalTargetMode: 'published',
          items: (singleEnvelope.items ?? []).map((item) => ({ ...item, selected: true })),
        },
        db,
      )
      expect(singleRes.importedCount).toBe(1)
      const importedSingle = singleRes.courses[0]!
      expect(importedSingle.companyName).toBe('CBW GmbH')
      expect(importedSingle.className).toBe('KFM-2027-A')
      expect(importedSingle.labels).toEqual(['KFM', 'Investition'])
      expect(importedSingle.companyPriceCents).toBe(300000)
      expect(importedSingle.lecturerFeeCents).toBe(200000)
      expect(importedSingle.marginCents).toBe(100000)

      const innerZipBytes = createZipArchive([
        {
          name: 'security/pentest-plus.json',
          data: JSON.stringify(
            mkV1CourseObj({
              title: 'CompTIA PenTest+ Praxis',
              className: 'SEC-PT-2027',
              labels: ['Security', 'PenTest'],
              companyName: 'Comcave Academy GmbH',
              companyCode: 'COMCAVE',
              accessType: 'meeting_link',
              credentialsProvided: false,
              meetingLink: 'https://meet.luminovia.example/pentest-plus',
              companyPriceCents: 380000,
              sessions: [makeSession('2027-04-12', '2027-04-16', 'PenTest Bootcamp')],
            }),
          ),
        },
        {
          name: 'security/cloud-sec.json',
          data: JSON.stringify(
            mkV1CourseObj({
              title: 'Cloud Security Hardening',
              className: 'SEC-CLD-2027',
              labels: ['Security', 'Cloud'],
              companyName: 'Comcave Academy GmbH',
              companyCode: 'COMCAVE',
              accessType: 'meeting_link',
              credentialsProvided: false,
              meetingLink: 'https://meet.luminovia.example/cloud-sec',
              companyPriceCents: 340000,
              sessions: [makeSession('2027-04-19', '2027-04-21', 'Cloud Sec Lab')],
            }),
          ),
        },
      ])

      const outerZipBytes = createZipArchive([
        {
          name: 'courses/direct-nuxt4.json',
          data: JSON.stringify(
            mkV1CourseObj({
              title: 'Nuxt 4 Enterprise Architecture',
              className: 'WEB-NUXT-27',
              labels: ['TypeScript', 'Nuxt 4'],
              companyName: 'CBW GmbH',
              companyCode: 'CBW',
              companyPriceCents: 410000,
              sessions: [makeSession('2027-05-03', '2027-05-05', 'Nuxt 4 Modul')],
            }),
          ),
        },
        { name: 'sub-archives/comcave-security-batch.zip', data: innerZipBytes },
      ])

      const extractedFromNestedZip = extractJsonFilesFromZip(outerZipBytes)
      expect(extractedFromNestedZip).toHaveLength(3)

      const zipItems: ImportCourseItem[] = extractedFromNestedZip.map((entry) =>
        importCourseItemSchema.parse(entry.parsed),
      )
      const zipImportRes = executeCourseImport(
        admin,
        {
          globalTargetMode: 'published',
          items: zipItems.map((item) => ({ ...item, selected: true })),
        },
        db,
      )
      expect(zipImportRes.importedCount).toBe(3)
      expect(listCompanies(admin, db).map((c) => c.name)).toEqual([
        'CBW GmbH',
        'Comcave Academy GmbH',
      ])

      const labelNames = listLabels(admin, db).map((l) => l.name)
      expect(labelNames).toEqual(
        expect.arrayContaining([
          'KFM',
          'Investition',
          'Security',
          'PenTest',
          'Cloud',
          'TypeScript',
          'Nuxt 4',
        ]),
      )

      const jsonExport = exportEntityData(admin, 'courses', db)
      expect(jsonExport.schemaVersion).toBe('luminovia.v1')
      const exportedItems = jsonExport.items as CourseDto[]
      expect(exportedItems).toHaveLength(4)
      expect(exportedItems.map((c) => c.className).sort()).toEqual([
        'KFM-2027-A',
        'SEC-CLD-2027',
        'SEC-PT-2027',
        'WEB-NUXT-27',
      ])

      const roundtripEntries = extractJsonFilesFromZip(exportCoursesAsZip(admin, db))
      expect(roundtripEntries).toHaveLength(5)
      const roundtripCourses = roundtripEntries
        .filter((e) => e.path.startsWith('courses/'))
        .map((e) => importCourseItemSchema.parse(e.parsed))
      expect(roundtripCourses).toHaveLength(4)
      const pentestRoundtrip = roundtripCourses.find((c) => c.title === 'CompTIA PenTest+ Praxis')
      expect(pentestRoundtrip?.className).toBe('SEC-PT-2027')
      expect(pentestRoundtrip?.labels).toEqual(['Security', 'PenTest'])
    } finally {
      client.close()
    }
  })
})
