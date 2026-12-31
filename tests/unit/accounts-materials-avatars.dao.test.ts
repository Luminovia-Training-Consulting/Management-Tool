import { describe, expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { DaoError } from '../../server/dao/audit.dao'
import type { SessionActor } from '../../server/dao/audit.dao'
import {
  createCompany,
  deleteCompanyCascading,
  getCompanyById,
  listCompanies,
  updateCompany,
  updateCompanyStatus,
} from '../../server/dao/companies.dao'
import {
  createCourse,
  deleteCourse,
  getCourseById,
  listCourses,
} from '../../server/dao/courses.dao'
import {
  areCoursesEquivalent,
  createFileRecord,
  deleteFileRecord,
  getFileRecordById,
  listFiles,
} from '../../server/dao/files.dao'
import { createInvoice, deleteInvoice } from '../../server/dao/finance.dao'
import { createRating } from '../../server/dao/ratings.dao'
import { getLecturerDetail, updateLecturerProfile } from '../../server/dao/lecturers.dao'
import { syncDatabaseSchema } from '../../server/dao/schema-sync.dao'
import {
  createTicket,
  deleteTicket,
  listTickets,
  replyToTicket,
} from '../../server/dao/support.dao'
import { createTemplate } from '../../server/dao/templates.dao'
import { findUserByIcsToken } from '../../server/dao/calendar.dao'
import {
  createUser,
  deleteUserCascading,
  findUserForLogin,
  getUserProfile,
  listUsers,
  rotateIcsToken,
  updateOwnBasicProfile,
  updateUserByAdmin,
  updateUserStatus,
  verifySessionUser,
} from '../../server/dao/users.dao'
import { createDbClient, getDbSchemaSyncAdapter } from '../../server/db/client'
import { companies, files, supportMessages, users } from '../../server/db/schema'

const DUMMY_HASH = '$argon2id$v=19$m=65536,t=2,p=1$dummy$dummyhashvalue'

async function setupWorld() {
  const client = createDbClient(':memory:')
  await syncDatabaseSchema(client.db)

  const bootstrapAdmin: SessionActor = {
    id: 'bootstrap-admin',
    email: 'bootstrap@luminovia.test',
    name: 'Bootstrap Admin',
    role: 'admin',
    companyId: null,
  }

  const adminRow = createUser(
    bootstrapAdmin,
    {
      email: 'admin@luminovia.test',
      name: 'Alice Admin',
      role: 'admin',
      password: 'Password123!',
      bio: 'Operations Lead',
    },
    DUMMY_HASH,
    client.db,
  )
  const admin: SessionActor = {
    id: adminRow.id,
    email: adminRow.email,
    name: adminRow.name,
    role: 'admin',
    companyId: null,
  }

  const compA = createCompany(
    admin,
    {
      code: 'ACME',
      name: 'Acme Academy',
      labelTone: 'blue',
      contactPerson: 'Clara Contact',
      contactEmail: 'clara@acme.test',
      phone: '+49 40 1000',
      description: 'Original company description',
      defaultHasCredentials: true,
    },
    client.db,
  )
  const compB = createCompany(
    admin,
    {
      code: 'BETA',
      name: 'Beta Learning',
      labelTone: 'mint',
      contactPerson: 'Bernd Beta',
      contactEmail: 'bernd@beta.test',
      phone: '+49 40 2000',
      description: 'Other tenant',
      defaultHasCredentials: false,
    },
    client.db,
  )

  const compUserRow = createUser(
    admin,
    {
      email: 'comp@acme.test',
      name: 'Clara User',
      role: 'company',
      password: 'Password123!',
      companyId: compA.id,
      bio: 'Training Coordinator',
    },
    DUMMY_HASH,
    client.db,
  )
  const compActor: SessionActor = {
    id: compUserRow.id,
    email: compUserRow.email,
    name: compUserRow.name,
    role: 'company',
    companyId: compA.id,
  }

  const lec1Row = createUser(
    admin,
    {
      email: 'lec1@luminovia.test',
      name: 'Dr. Lena One',
      role: 'lecturer',
      password: 'Password123!',
      bio: 'Initial Bio 1',
    },
    DUMMY_HASH,
    client.db,
  )
  const lec1: SessionActor = {
    id: lec1Row.id,
    email: lec1Row.email,
    name: lec1Row.name,
    role: 'lecturer',
    companyId: null,
  }

  const lec2Row = createUser(
    admin,
    {
      email: 'lec2@luminovia.test',
      name: 'Max Two',
      role: 'lecturer',
      password: 'Password123!',
    },
    DUMMY_HASH,
    client.db,
  )
  const lec2: SessionActor = {
    id: lec2Row.id,
    email: lec2Row.email,
    name: lec2Row.name,
    role: 'lecturer',
    companyId: null,
  }

  const lec3Row = createUser(
    admin,
    {
      email: 'lec3@luminovia.test',
      name: 'Nina Unrelated',
      role: 'lecturer',
      password: 'Password123!',
    },
    DUMMY_HASH,
    client.db,
  )
  const lec3: SessionActor = {
    id: lec3Row.id,
    email: lec3Row.email,
    name: lec3Row.name,
    role: 'lecturer',
    companyId: null,
  }

  return { client, db: client.db, admin, compA, compB, compActor, lec1, lec2, lec3 }
}

function expectDaoError(fn: () => unknown, statusCode: number, code?: string) {
  try {
    fn()
    throw new Error(`Expected DaoError(${statusCode}) but succeeded`)
  } catch (err) {
    expect(err).toBeInstanceOf(DaoError)
    const daoErr = err as DaoError
    expect(daoErr.statusCode).toBe(statusCode)
    if (code) expect(daoErr.code).toBe(code)
  }
}

describe('Schema sync obsolete table auto-drop', () => {
  test('drops retired tables while keeping active tables and rows intact', async () => {
    const w = await setupWorld()
    try {
      const adapter = getDbSchemaSyncAdapter(w.db)
      expect(adapter).toBeTruthy()
      adapter!.applyStatements([
        'CREATE TABLE legacy_unused_table (id TEXT PRIMARY KEY, label TEXT);',
        "INSERT INTO legacy_unused_table (id, label) VALUES ('1', 'old');",
      ])
      expect(adapter!.listUserTableNames()).toContain('legacy_unused_table')

      const result = await syncDatabaseSchema(w.db)
      expect(result.droppedTables).toContain('legacy_unused_table')
      expect(adapter!.listUserTableNames()).not.toContain('legacy_unused_table')
      expect(listUsers(w.admin, w.db).length).toBeGreaterThanOrEqual(5)
    } finally {
      w.client.close()
    }
  })
})

describe('Avatars, bios, and company descriptions', () => {
  test('uploads, replaces, serves, and deletes avatars while syncing bios and excluding avatars from lecturer documents', async () => {
    const w = await setupWorld()
    try {
      // Basic profile & bio updates
      const updatedAdmin = updateOwnBasicProfile(
        w.admin,
        { name: 'Alice Director', bio: 'Updated management bio' },
        w.db,
      )
      expect(updatedAdmin.name).toBe('Alice Director')
      expect(updatedAdmin.bio).toBe('Updated management bio')

      updateLecturerProfile(
        w.lec1,
        {
          name: 'Dr. Lena One',
          headline: 'Cloud Architect',
          bio: 'Synced lecturer bio',
          qualificationsText: 'PhD CS',
          skills: ['Nuxt', 'TypeScript'],
          phone: '+49 170 123',
          city: 'Hamburg',
          website: 'https://lena.example',
        },
        undefined,
        w.db,
      )
      const lecProfile = getUserProfile(w.lec1, w.db)
      expect(lecProfile.user.bio).toBe('Synced lecturer bio')

      const updatedComp = updateCompany(
        w.compActor,
        w.compA.id,
        { description: 'Updated company summary' },
        w.db,
      )
      expect(updatedComp.description).toBe('Updated company summary')

      // Upload avatar 1 then replace with avatar 2
      const av1 = createFileRecord(
        w.lec1,
        {
          category: 'avatar',
          label: 'Avatar 1',
          originalName: 'a1.png',
          storedName: 'stored-a1.png',
          mimeType: 'image/png',
          sizeBytes: 1200,
        },
        w.db,
      )
      expect(getUserProfile(w.lec1, w.db).user.avatarFileId).toBe(av1.id)
      // Other authenticated roles can view lecturer avatar for orbs
      expect(getFileRecordById(w.compActor, av1.id, w.db).id).toBe(av1.id)

      const av2 = createFileRecord(
        w.lec1,
        {
          category: 'avatar',
          label: 'Avatar 2',
          originalName: 'a2.webp',
          storedName: 'stored-a2.webp',
          mimeType: 'image/webp',
          sizeBytes: 1500,
        },
        w.db,
      )
      expect(av2.replacedStoredNames).toContain('stored-a1.png')
      expect(getUserProfile(w.lec1, w.db).user.avatarFileId).toBe(av2.id)

      // Lecturer detail excludes avatar files from documents list
      const detail = getLecturerDetail(w.admin, w.lec1.id, w.db)
      expect(detail.avatarFileId).toBe(av2.id)
      expect(detail.files.some((f) => f.category === 'avatar')).toBe(false)

      // Delete avatar clears users.avatarFileId
      deleteFileRecord(w.lec1, av2.id, w.db)
      expect(getUserProfile(w.lec1, w.db).user.avatarFileId).toBeNull()

      // Company avatar also syncs logoFileId
      const compAv = createFileRecord(
        w.compActor,
        {
          category: 'avatar',
          label: 'Logo',
          originalName: 'logo.png',
          storedName: 'stored-logo.png',
          mimeType: 'image/png',
          sizeBytes: 900,
        },
        w.db,
      )
      expect(getCompanyById(w.compActor, w.compA.id, w.db).logoFileId).toBe(compAv.id)
      deleteFileRecord(w.compActor, compAv.id, w.db)
      expect(getCompanyById(w.compActor, w.compA.id, w.db).logoFileId).toBeNull()
    } finally {
      w.client.close()
    }
  })
})

describe('Account locking and cascading deletion', () => {
  test('locks user & company, revokes active sessions and ICS tokens, and unlocks cleanly', async () => {
    const w = await setupWorld()
    try {
      const { icsToken } = rotateIcsToken(w.compActor, w.db)
      const initialLogin = findUserForLogin(w.compActor.email, w.db)!
      expect(initialLogin.isActive).toBe(true)
      expect(initialLogin.companyIsActive).toBe(true)
      expect(verifySessionUser(w.compActor.id, initialLogin.sessionVersion, w.db)).not.toBeNull()
      expect(findUserByIcsToken(icsToken, w.db)).not.toBeNull()

      // Cannot lock or delete self
      expectDaoError(() => updateUserStatus(w.admin, w.admin.id, false, w.db), 409)
      expectDaoError(() => deleteUserCascading(w.admin, w.admin.id, w.db), 409)

      // Lock user directly
      updateUserStatus(w.admin, w.lec1.id, false, w.db)
      expect(findUserForLogin(w.lec1.email, w.db)!.isActive).toBe(false)
      expect(verifySessionUser(w.lec1.id, 1, w.db)).toBeNull()
      updateUserStatus(w.admin, w.lec1.id, true, w.db)
      expect(findUserForLogin(w.lec1.email, w.db)!.isActive).toBe(true)

      // Lock company -> revokes company user's session + ICS feed + companyIsActive false
      updateCompanyStatus(w.admin, w.compA.id, false, w.db)
      const lockedLogin = findUserForLogin(w.compActor.email, w.db)!
      expect(lockedLogin.companyIsActive).toBe(false)
      expect(verifySessionUser(w.compActor.id, initialLogin.sessionVersion, w.db)).toBeNull()
      expect(findUserByIcsToken(icsToken, w.db)).toBeNull()

      // Unlock company restores access (new session version works after fresh login)
      updateCompanyStatus(w.admin, w.compA.id, true, w.db)
      const unlockedLogin = findUserForLogin(w.compActor.email, w.db)!
      expect(unlockedLogin.companyIsActive).toBe(true)
      expect(verifySessionUser(w.compActor.id, unlockedLogin.sessionVersion, w.db)).not.toBeNull()
      expect(findUserByIcsToken(icsToken, w.db)).not.toBeNull()
    } finally {
      w.client.close()
    }
  })

  test('cascading user delete reopens assigned courses; cascading company delete cleans dependent rows', async () => {
    const w = await setupWorld()
    try {
      const course = createCourse(
        w.admin,
        {
          companyId: w.compA.id,
          lecturerId: w.lec1.id,
          title: 'TypeScript Mastery',
          description: 'Deep dive TS',
          status: 'assigned',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: true,
          companyPriceCents: 300000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          saveAsTemplate: false,
          sessions: [
            {
              startDate: '2027-07-01',
              endDate: '2027-07-02',
              startTime: '09:00',
              endTime: '16:30',
              label: '',
            },
          ],
        },
        w.db,
      )
      createFileRecord(
        w.lec1,
        {
          category: 'cv',
          label: 'CV',
          originalName: 'cv.pdf',
          storedName: 'lec1-cv.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 512,
        },
        w.db,
      )
      createInvoice(
        w.lec1,
        {
          invoiceNumber: 'INV-DEL-1',
          courseId: course.id,
          amountCents: 150000,
          notes: 'Fee',
        },
        undefined,
        w.db,
      )
      createRating(
        w.compActor,
        { lecturerId: w.lec1.id, courseId: course.id, stars: 5, comment: 'Great!' },
        w.db,
      )

      const delUserRes = deleteUserCascading(w.admin, w.lec1.id, w.db)
      expect(delUserRes.storedFileNames).toContain('lec1-cv.pdf')
      expect(w.db.select().from(users).where(eq(users.id, w.lec1.id)).get()).toBeUndefined()
      const reopened = getCourseById(w.admin, course.id, w.db)
      expect(reopened.status).toBe('published')
      expect(reopened.lecturerId).toBeNull()

      // Add template and company material, then cascadingly delete company A
      createTemplate(
        w.admin,
        {
          companyId: w.compA.id,
          title: 'ACME Template',
          description: 'Reusable',
          companyPriceCents: 200000,
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: true,
          lecturerPayoutOverrideMode: 'auto',
          defaultSessions: [],
          internalNotes: '',
        },
        w.db,
      )
      createFileRecord(
        w.compActor,
        {
          courseId: course.id,
          category: 'material',
          label: 'Deck',
          originalName: 'deck.pdf',
          storedName: 'acme-deck.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 2048,
        },
        w.db,
      )

      const delCompRes = deleteCompanyCascading(w.admin, w.compA.id, w.db)
      expect(delCompRes.storedFileNames).toContain('acme-deck.pdf')
      expect(
        w.db.select().from(companies).where(eq(companies.id, w.compA.id)).get(),
      ).toBeUndefined()
      expect(listCompanies(w.admin, w.db).map((c) => c.id)).toEqual([w.compB.id])
      expect(listCourses(w.admin, {}, w.db)).toHaveLength(0)
      expect(w.db.select().from(users).where(eq(users.id, w.compActor.id)).get()).toBeUndefined()
    } finally {
      w.client.close()
    }
  })
})

describe('Same-course script & material sharing', () => {
  test('shares scripts read-only across sibling runs (same templateId or same companyId + title) and blocks outsiders', async () => {
    const w = await setupWorld()
    try {
      const tpl = createTemplate(
        w.admin,
        {
          companyId: w.compA.id,
          title: 'Shared Template Course',
          description: 'Template course',
          companyPriceCents: 250000,
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: true,
          lecturerPayoutOverrideMode: 'auto',
          defaultSessions: [],
          internalNotes: '',
        },
        w.db,
      )

      const run1 = createCourse(
        w.admin,
        {
          companyId: w.compA.id,
          templateId: tpl.id,
          lecturerId: w.lec1.id,
          title: 'Cohort A - Spring',
          description: 'Run 1',
          status: 'assigned',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: true,
          companyPriceCents: 250000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          saveAsTemplate: false,
          sessions: [
            {
              startDate: '2027-08-02',
              endDate: '2027-08-03',
              startTime: '09:00',
              endTime: '16:30',
              label: '',
            },
          ],
        },
        w.db,
      )
      const run2 = createCourse(
        w.admin,
        {
          companyId: w.compA.id,
          templateId: tpl.id,
          lecturerId: w.lec2.id,
          title: 'Cohort B - Autumn',
          description: 'Run 2',
          status: 'assigned',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: true,
          companyPriceCents: 250000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          saveAsTemplate: false,
          sessions: [
            {
              startDate: '2027-10-04',
              endDate: '2027-10-05',
              startTime: '09:00',
              endTime: '16:30',
              label: '',
            },
          ],
        },
        w.db,
      )
      const otherCourse = createCourse(
        w.admin,
        {
          companyId: w.compB.id,
          lecturerId: w.lec3.id,
          title: 'Different Company Course',
          description: 'Isolated',
          status: 'assigned',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: true,
          companyPriceCents: 250000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          saveAsTemplate: false,
          sessions: [
            {
              startDate: '2027-11-01',
              endDate: '2027-11-02',
              startTime: '09:00',
              endTime: '16:30',
              label: '',
            },
          ],
        },
        w.db,
      )

      expect(areCoursesEquivalent(run1, run2)).toBe(true)
      expect(areCoursesEquivalent(run1, otherCourse)).toBe(false)

      const script = createFileRecord(
        w.lec1,
        {
          courseId: run1.id,
          category: 'material',
          label: 'Slide Deck v1',
          originalName: 'slides.md',
          storedName: 'slides-v1.md',
          mimeType: 'text/markdown',
          sizeBytes: 320,
        },
        w.db,
      )

      // Sibling lecturer sees script read-only via sameCourseForId and overall material list
      const sharedList = listFiles(w.lec2, { category: 'material', sameCourseForId: run2.id }, w.db)
      expect(sharedList).toHaveLength(1)
      expect(sharedList[0]?.id).toBe(script.id)
      expect(sharedList[0]?.canDelete).toBe(false)
      expect(getFileRecordById(w.lec2, script.id, w.db).id).toBe(script.id)
      expectDaoError(() => deleteFileRecord(w.lec2, script.id, w.db), 403)

      // Unrelated lecturer gets 403 on direct read and sees empty list
      expect(listFiles(w.lec3, { category: 'material' }, w.db)).toHaveLength(0)
      expectDaoError(() => getFileRecordById(w.lec3, script.id, w.db), 403)

      // Owning company sees it, other company doesn't
      expect(listFiles(w.compActor, { category: 'material' }, w.db).map((f) => f.id)).toContain(
        script.id,
      )
      const compBUser = createUser(
        w.admin,
        {
          email: 'b@beta.test',
          name: 'Beta User',
          role: 'company',
          password: 'Password123!',
          companyId: w.compB.id,
        },
        DUMMY_HASH,
        w.db,
      )
      const compBActor: SessionActor = {
        id: compBUser.id,
        email: compBUser.email,
        name: compBUser.name,
        role: 'company',
        companyId: w.compB.id,
      }
      expect(listFiles(compBActor, { category: 'material' }, w.db)).toHaveLength(0)
      expectDaoError(() => getFileRecordById(compBActor, script.id, w.db), 403)

      // Owner can delete
      expect(listFiles(w.lec1, { category: 'material' }, w.db)[0]?.canDelete).toBe(true)
      deleteFileRecord(w.lec1, script.id, w.db)
      expect(listFiles(w.admin, { category: 'material' }, w.db)).toHaveLength(0)
    } finally {
      w.client.close()
    }
  })
})

describe('Admin user editing and cascading entity deletes', () => {
  test('updates user metadata, role, company assignment, password session bump, and guards self-demotion', async () => {
    const w = await setupWorld()
    try {
      expectDaoError(
        () => updateUserByAdmin(w.admin, w.admin.id, { role: 'lecturer' }, undefined, w.db),
        409,
        'CANNOT_DEMOTE_SELF',
      )

      // Edit name and bio without bumping sessionVersion
      const renamed = updateUserByAdmin(
        w.admin,
        w.lec1.id,
        { name: 'Dr. Lena Renamed', bio: 'Updated via Admin' },
        undefined,
        w.db,
      )
      expect(renamed.name).toBe('Dr. Lena Renamed')
      expect(renamed.bio).toBe('Updated via Admin')
      expect(renamed.sessionVersion).toBe(1)

      // Reassign lecturer to company role -> bumps sessionVersion and links company
      const moved = updateUserByAdmin(
        w.admin,
        w.lec2.id,
        { role: 'company', companyId: w.compB.id },
        undefined,
        w.db,
      )
      expect(moved.role).toBe('company')
      expect(moved.companyId).toBe(w.compB.id)
      expect(moved.companyName).toBe(w.compB.name)
      expect(moved.sessionVersion).toBe(2)

      // Password reset bumps sessionVersion again; company -> lecturer ensures lecturer profile exists
      const backToLecturer = updateUserByAdmin(
        w.admin,
        w.lec2.id,
        { role: 'lecturer', bio: 'Back to teaching' },
        '$argon2id$new$hash',
        w.db,
      )
      expect(backToLecturer.role).toBe('lecturer')
      expect(backToLecturer.companyId).toBeNull()
      expect(backToLecturer.sessionVersion).toBe(3)
      expect(backToLecturer.payoutMode).toBeDefined()
    } finally {
      w.client.close()
    }
  })

  test('cascades course material files on deleteCourse while keeping invoice files intact', async () => {
    const w = await setupWorld()
    try {
      const course = createCourse(
        w.admin,
        {
          companyId: w.compA.id,
          lecturerId: w.lec1.id,
          title: 'Cascade Material Course',
          description: 'Testing material cascade',
          status: 'assigned',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials',
          credentialsProvided: true,
          companyPriceCents: 200000,
          lecturerPayoutMode: 'auto',
          internalNotes: '',
          saveAsTemplate: false,
          sessions: [
            {
              startDate: '2027-10-01',
              endDate: '2027-10-02',
              startTime: '09:00',
              endTime: '17:00',
              label: '',
            },
          ],
        },
        w.db,
      )
      const matFile = createFileRecord(
        w.lec1,
        {
          courseId: course.id,
          category: 'material',
          label: 'Course Slides',
          originalName: 'deck.pdf',
          storedName: 'stored-deck.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 1024,
        },
        w.db,
      )
      const invFile = createFileRecord(
        w.lec1,
        {
          courseId: course.id,
          category: 'invoice',
          label: 'Invoice PDF',
          originalName: 'inv.pdf',
          storedName: 'stored-inv.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 2048,
        },
        w.db,
      )

      const res = deleteCourse(w.admin, course.id, w.db)
      expect(res.deleted).toBe(true)
      expect(res.storedFileNames).toEqual(['stored-deck.pdf'])
      expect(w.db.select().from(files).where(eq(files.id, matFile.id)).get()).toBeUndefined()
      const keptInv = w.db.select().from(files).where(eq(files.id, invFile.id)).get()
      expect(keptInv).toBeDefined()
      expect(keptInv?.courseId).toBeNull()
    } finally {
      w.client.close()
    }
  })

  test('cascades unreferenced invoice files on deleteInvoice and preserves shared files', async () => {
    const w = await setupWorld()
    try {
      const sharedFile = createFileRecord(
        w.lec1,
        {
          category: 'invoice',
          label: 'Shared PDF',
          originalName: 'shared.pdf',
          storedName: 'stored-shared.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 512,
        },
        w.db,
      )
      const inv1 = createInvoice(
        w.lec1,
        {
          invoiceNumber: 'INV-CASC-1',
          fileId: sharedFile.id,
          amountCents: 100000,
          notes: '',
        },
        undefined,
        w.db,
      )
      const inv2 = createInvoice(
        w.lec1,
        {
          invoiceNumber: 'INV-CASC-2',
          fileId: sharedFile.id,
          amountCents: 150000,
          notes: '',
        },
        undefined,
        w.db,
      )

      // Deleting first invoice keeps shared file
      const res1 = deleteInvoice(w.admin, inv1.id, w.db)
      expect(res1.storedFileName).toBeNull()
      expect(w.db.select().from(files).where(eq(files.id, sharedFile.id)).get()).toBeDefined()

      // Deleting second invoice removes unreferenced invoice file
      const res2 = deleteInvoice(w.admin, inv2.id, w.db)
      expect(res2.storedFileName).toBe('stored-shared.pdf')
      expect(w.db.select().from(files).where(eq(files.id, sharedFile.id)).get()).toBeUndefined()
    } finally {
      w.client.close()
    }
  })

  test('cascades support messages on deleteTicket and blocks non-admins', async () => {
    const w = await setupWorld()
    try {
      const ticket = createTicket(
        w.lec1,
        {
          subject: 'Need help',
          category: 'technical',
          priority: 'normal',
          body: 'Initial message',
        },
        w.db,
      )
      replyToTicket(w.admin, ticket.id, { body: 'Admin reply' }, w.db)
      expect(
        w.db.select().from(supportMessages).where(eq(supportMessages.ticketId, ticket.id)).all(),
      ).toHaveLength(2)

      expectDaoError(() => deleteTicket(w.lec1, ticket.id, w.db), 403)
      const res = deleteTicket(w.admin, ticket.id, w.db)
      expect(res.deleted).toBe(true)
      expect(
        w.db.select().from(supportMessages).where(eq(supportMessages.ticketId, ticket.id)).all(),
      ).toHaveLength(0)
      expect(listTickets(w.admin, w.db).some((t) => t.id === ticket.id)).toBe(false)
    } finally {
      w.client.close()
    }
  })
})
