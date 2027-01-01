import { describe, expect, test } from 'bun:test'
import { DaoError, listAuditLogs } from '../../server/dao/audit.dao'
import type { SessionActor } from '../../server/dao/audit.dao'
import { createChangeRequest, resolveChangeRequest } from '../../server/dao/change-requests.dao'
import { createCompany } from '../../server/dao/companies.dao'
import { archiveCourse, cloneCourse, completeCourse } from '../../server/dao/course-lifecycle.dao'
import { assignSessionSubstitute } from '../../server/dao/course-workflow.dao'
import {
  createCourse,
  getCourseById,
  listCourses,
  updateCourse,
} from '../../server/dao/courses.dao'
import { createFileRecord, deleteFileRecord } from '../../server/dao/files.dao'
import { listJobs } from '../../server/dao/jobs.dao'
import { createRating } from '../../server/dao/ratings.dao'
import { syncDatabaseSchema } from '../../server/dao/schema-sync.dao'
import { createUser, updateUserByAdmin } from '../../server/dao/users.dao'
import { createDbClient } from '../../server/db/client'
import { createCourseSchema } from '../../shared/schemas/courses'

const DUMMY_HASH = '$argon2id$v=19$m=65536,t=2,p=1$dummy$dummyhashvalue'

function mkCourse(
  actor: SessionActor,
  input: Record<string, unknown>,
  db: Parameters<typeof createCourse>[2],
) {
  return createCourse(
    actor,
    createCourseSchema.parse({ description: 'Test course description', ...input }),
    db,
  )
}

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
  const adminUser = createUser(
    bootstrapAdmin,
    {
      email: 'admin@luminovia.test',
      name: 'Alice Admin',
      role: 'admin',
      isLecturer: true,
      password: 'Password123!',
    },
    DUMMY_HASH,
    client.db,
  )
  const managerUser = createUser(
    { ...bootstrapAdmin, id: adminUser.id },
    {
      email: 'manager@luminovia.test',
      name: 'Max Manager',
      role: 'manager',
      password: 'Password123!',
    },
    DUMMY_HASH,
    client.db,
  )
  const admin: SessionActor = {
    id: adminUser.id,
    email: adminUser.email,
    name: adminUser.name,
    role: 'admin',
    companyId: null,
    isLecturer: true,
  }
  const manager: SessionActor = {
    id: managerUser.id,
    email: managerUser.email,
    name: managerUser.name,
    role: 'manager',
    companyId: null,
  }

  const company = createCompany(
    admin,
    {
      code: 'KUND',
      name: 'Kunde Muster AG',
      labelTone: 'emerald',
      contactPerson: 'Erika Kunde',
      contactEmail: 'erika@kunde.test',
      phone: '+49 40 5555',
      defaultHasCredentials: false,
    },
    client.db,
  )
  const companyUser = createUser(
    admin,
    {
      email: 'company@kunde.test',
      name: 'Erika Kunde',
      role: 'company',
      companyId: company.id,
      password: 'Password123!',
    },
    DUMMY_HASH,
    client.db,
  )
  const lecAUser = createUser(
    admin,
    {
      email: 'leca@luminovia.test',
      name: 'Anton Trainer',
      role: 'lecturer',
      password: 'Password123!',
      canBookCourses: true,
    },
    DUMMY_HASH,
    client.db,
  )
  const lecBUser = createUser(
    admin,
    {
      email: 'lecb@luminovia.test',
      name: 'Berta Sub',
      role: 'lecturer',
      password: 'Password123!',
      canBookCourses: true,
    },
    DUMMY_HASH,
    client.db,
  )

  const compActor: SessionActor = {
    id: companyUser.id,
    email: companyUser.email,
    name: companyUser.name,
    role: 'company',
    companyId: company.id,
  }
  const lecA: SessionActor = {
    id: lecAUser.id,
    email: lecAUser.email,
    name: lecAUser.name,
    role: 'lecturer',
    companyId: null,
    canBookCourses: true,
  }
  const lecB: SessionActor = {
    id: lecBUser.id,
    email: lecBUser.email,
    name: lecBUser.name,
    role: 'lecturer',
    companyId: null,
    canBookCourses: true,
  }

  return { db: client.db, admin, manager, company, compActor, lecA, lecB }
}

describe('Ops: RBAC isolation, post-publish edit lock, diff alerts, cloning & storno', () => {
  test('enforces strict field isolation across 4 roles + dual-role admin lecturer', async () => {
    const { db, admin, manager, company, compActor, lecA } = await setupWorld()
    const course = mkCourse(
      admin,
      {
        title: 'Security Field Isolation',
        companyId: company.id,
        companyPriceCents: 400000,
        status: 'assigned',
        lecturerId: lecA.id,
        lecturerPayoutMode: 'fixed',
        lecturerPayoutValue: 210000,
        internalNotes: 'Strictly internal margin note',
        sessions: [
          {
            label: 'Day 1',
            startDate: '2028-08-07',
            endDate: '2028-08-07',
            startTime: '09:00',
            endTime: '16:00',
          },
        ],
      },
      db,
    )

    const adminDto = getCourseById(admin, course.id, db)
    const managerDto = getCourseById(manager, course.id, db)
    const compDto = getCourseById(compActor, course.id, db)
    const lecDto = getCourseById(lecA, course.id, db)

    expect(adminDto.companyPriceCents).toBe(400000)
    expect(adminDto.lecturerFeeCents).toBe(210000)
    expect(adminDto.marginCents).toBe(190000)
    expect(adminDto.internalNotes).toBe('Strictly internal margin note')
    expect(managerDto.marginCents).toBe(190000)

    expect(compDto.companyPriceCents).toBe(400000)
    expect(compDto.lecturerFeeCents).toBeUndefined()
    expect(compDto.marginCents).toBeUndefined()
    expect(compDto.platformSharePercent).toBeUndefined()
    expect(compDto.internalNotes).toBeUndefined()

    expect(lecDto.lecturerFeeCents).toBe(210000)
    expect(lecDto.companyPriceCents).toBeUndefined()
    expect(lecDto.marginCents).toBeUndefined()
    expect(lecDto.platformSharePercent).toBeUndefined()
    expect(lecDto.internalNotes).toBeUndefined()
  })

  test('company post-publish lock blocks direct edits (409) but allows access info & change requests', async () => {
    const { db, admin, company, compActor, lecA } = await setupWorld()
    const course = mkCourse(
      admin,
      {
        title: 'Locked Published Course',
        companyId: company.id,
        companyPriceCents: 300000,
        status: 'assigned',
        lecturerId: lecA.id,
        lecturerFeeCents: 150000,
        sessions: [
          {
            label: 'Day 1',
            startDate: '2028-08-14',
            endDate: '2028-08-14',
            startTime: '09:00',
            endTime: '16:00',
          },
        ],
      },
      db,
    )

    try {
      updateCourse(compActor, course.id, { title: 'Sneaky Direct Rename' }, db)
      expect.unreachable('Expected POST_PUBLISH_LOCKED')
    } catch (err) {
      expect(err).toBeInstanceOf(DaoError)
      expect((err as DaoError).statusCode).toBe(409)
      expect((err as DaoError).code).toBe('POST_PUBLISH_LOCKED')
    }

    // Access details / meeting link remain editable by company post-publish
    const accessUpdated = updateCourse(
      compActor,
      course.id,
      {
        meetingLink: 'https://meet.luminovia.test/room-42',
        credentialsProvided: true,
      },
      db,
    )
    expect(accessUpdated.meetingLink).toBe('https://meet.luminovia.test/room-42')

    // Change Request update_course + resolve applies patch cleanly
    const crUpdate = createChangeRequest(
      compActor,
      {
        courseId: course.id,
        requestType: 'update_course',
        reason: 'Adjust class name',
        patch: { className: 'KI-2028-Q3' },
      },
      db,
    )
    resolveChangeRequest(
      admin,
      crUpdate.id,
      { decision: 'approve', resolutionNote: 'Approved' },
      db,
    )
    expect(getCourseById(admin, course.id, db).className).toBe('KI-2028-Q3')

    // Change Request cancel_course clears lecturer assignment & status
    const crCancel = createChangeRequest(
      compActor,
      {
        courseId: course.id,
        requestType: 'cancel_course',
        reason: 'Client rescheduled cohort',
      },
      db,
    )
    resolveChangeRequest(
      admin,
      crCancel.id,
      { decision: 'approve', resolutionNote: 'Cancelled as requested' },
      db,
    )
    const cancelled = getCourseById(admin, course.id, db)
    expect(cancelled.status).toBe('cancelled')
    expect(cancelled.lecturerId).toBeNull()
  })

  test('management post-publish edits and material changes record diff audit logs and email alerts', async () => {
    const { db, admin, company, lecA } = await setupWorld()
    const course = mkCourse(
      admin,
      {
        title: 'Diff Alert Workshop',
        className: 'ALT-1',
        companyId: company.id,
        companyPriceCents: 280000,
        status: 'assigned',
        lecturerId: lecA.id,
        lecturerFeeCents: 140000,
        sessions: [
          {
            label: 'Day 1',
            startDate: '2028-08-21',
            endDate: '2028-08-21',
            startTime: '09:00',
            endTime: '16:00',
          },
        ],
      },
      db,
    )

    updateCourse(admin, course.id, { className: 'NEU-2', title: 'Diff Alert Workshop v2' }, db)
    const auditAfterEdit = listAuditLogs(admin, 20, db).filter((e) => e.entityId === course.id)
    const editLog = auditAfterEdit.find(
      (e) =>
        e.action === 'course.updated' &&
        Array.isArray((e.details as { changes?: unknown[] }).changes),
    )
    expect(editLog).toBeDefined()
    const changes = (editLog!.details as { changes: Array<{ field: string }> }).changes
    expect(changes.some((c) => c.field === 'className')).toBe(true)

    const diffJobs = listJobs({ limit: 50 }, db).filter(
      (j) =>
        j.payload?.to === lecA.email &&
        j.payload?.text?.includes('ALT-1') &&
        j.payload?.text?.includes('NEU-2'),
    )
    expect(diffJobs.length).toBeGreaterThan(0)

    const uploaded = createFileRecord(
      admin,
      {
        ownerUserId: lecA.id,
        courseId: course.id,
        category: 'material',
        originalName: 'agenda.pdf',
        storedName: `lecturers/${lecA.id}/material/agenda.pdf`,
        mimeType: 'application/pdf',
        sizeBytes: 512,
        label: 'Agenda PDF',
      },
      db,
    )
    deleteFileRecord(admin, uploaded.id, db)
    const matJobs = listJobs({ limit: 100 }, db).filter(
      (j) => j.payload?.to === lecA.email && j.payload?.text?.includes('agenda.pdf'),
    )
    expect(matJobs.length).toBeGreaterThanOrEqual(2)
  })

  test('cloneCourse, storno archiveCourse (billable/no_fee), archivedOnly filtering, and completeCourse deliveryNote', async () => {
    const { db, admin, company, lecA } = await setupWorld()
    const original = mkCourse(
      admin,
      {
        title: 'Blueprint Course',
        companyId: company.id,
        companyPriceCents: 320000,
        status: 'assigned',
        lecturerId: lecA.id,
        lecturerFeeCents: 160000,
        freeCancellationUntil: '2028-09-01',
        sessions: [
          {
            label: 'Day 1',
            startDate: '2028-09-11',
            endDate: '2028-09-11',
            startTime: '09:00',
            endTime: '16:00',
          },
        ],
      },
      db,
    )

    const cloned = cloneCourse(admin, original.id, db)
    expect(cloned.id).not.toBe(original.id)
    expect(cloned.status).toBe('draft')
    expect(cloned.title).toContain('Blueprint Course')
    expect(cloned.sessions.length).toBe(1)

    const completed = completeCourse(
      lecA,
      original.id,
      { deliveryNote: 'All modules delivered on schedule.' },
      db,
    )
    expect(completed.status).toBe('completed')
    expect(completed.deliveryNote).toBe('All modules delivered on schedule.')
    expect(completed.completedAt).toBeTruthy()

    const archived = archiveCourse(
      admin,
      cloned.id,
      { stornoMode: 'billable', archived: true, reason: 'Late client cancellation' },
      db,
    )
    expect(archived.status).toBe('cancelled')
    expect(archived.cancellationBilling).toBe('billable')
    expect(archived.archivedAt).toBeTruthy()

    const defaultList = listCourses(admin, {}, db)
    expect(defaultList.some((c) => c.id === cloned.id)).toBe(false)
    const archivedList = listCourses(admin, { archivedOnly: true }, db)
    expect(archivedList.some((c) => c.id === cloned.id)).toBe(true)
    const withArchived = listCourses(admin, { includeArchived: true }, db)
    expect(withArchived.some((c) => c.id === cloned.id)).toBe(true)
  })

  test('RBAC hardening: manager cannot self-escalate, self-rating blocked, rating substitute allowed', async () => {
    const { db, admin, manager, company, compActor, lecA, lecB } = await setupWorld()

    try {
      updateUserByAdmin(manager, manager.id, { role: 'admin' }, undefined, db)
      expect.unreachable('Expected manager escalation blocked')
    } catch (err) {
      expect(err).toBeInstanceOf(DaoError)
      expect((err as DaoError).statusCode).toBe(403)
    }

    const dualCourse = mkCourse(
      admin,
      {
        title: 'Dual Admin Course',
        companyId: company.id,
        companyPriceCents: 200000,
        status: 'assigned',
        lecturerId: admin.id,
        lecturerFeeCents: 0,
        sessions: [
          {
            label: 'Day 1',
            startDate: '2028-09-18',
            endDate: '2028-09-18',
            startTime: '09:00',
            endTime: '16:00',
          },
        ],
      },
      db,
    )

    try {
      createRating(
        admin,
        { lecturerId: admin.id, courseId: dualCourse.id, stars: 5, comment: 'Self praise' },
        db,
      )
      expect.unreachable('Expected self-rating blocked')
    } catch (err) {
      expect(err).toBeInstanceOf(DaoError)
      expect((err as DaoError).statusCode).toBe(403)
    }

    const subCourse = mkCourse(
      admin,
      {
        title: 'Sub Rating Course',
        companyId: company.id,
        companyPriceCents: 400000,
        status: 'assigned',
        lecturerId: lecA.id,
        lecturerFeeCents: 200000,
        sessions: [
          {
            label: 'Day 1',
            startDate: '2028-09-25',
            endDate: '2028-09-25',
            startTime: '09:00',
            endTime: '16:00',
          },
          {
            label: 'Day 2',
            startDate: '2028-09-26',
            endDate: '2028-09-26',
            startTime: '09:00',
            endTime: '16:00',
          },
        ],
      },
      db,
    )
    assignSessionSubstitute(
      admin,
      subCourse.id,
      { sessionIds: [subCourse.sessions[1]!.id], substituteLecturerId: lecB.id },
      db,
    )

    const rating = createRating(
      compActor,
      { lecturerId: lecB.id, courseId: subCourse.id, stars: 5, comment: 'Great substitute!' },
      db,
    )
    expect(rating.stars).toBe(5)
    expect(rating.lecturerId).toBe(lecB.id)
  })
})
