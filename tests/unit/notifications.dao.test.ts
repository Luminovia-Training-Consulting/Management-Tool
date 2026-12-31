import { describe, expect, test } from 'bun:test'
import { DaoError } from '../../server/dao/audit.dao'
import type { SessionActor } from '../../server/dao/audit.dao'
import {
  blockLecturerForCompany,
  createCompany,
  deleteCompanyCascading,
} from '../../server/dao/companies.dao'
import {
  cancelCourseByLecturer,
  claimCourse,
  createCourse,
  enqueueDueCourseReminders,
  rejectLecturerFromCourse,
} from '../../server/dao/courses.dao'
import { createFileRecord } from '../../server/dao/files.dao'
import { createInvoice } from '../../server/dao/finance.dao'
import { createRating } from '../../server/dao/ratings.dao'
import {
  clearReadNotifications,
  deleteNotification,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../../server/dao/notifications.dao'
import { syncDatabaseSchema } from '../../server/dao/schema-sync.dao'
import { resetPlatformDataset } from '../../server/dao/settings.dao'
import { createTicket } from '../../server/dao/support.dao'
import { createUser, deleteUserCascading } from '../../server/dao/users.dao'
import { createDbClient } from '../../server/db/client'
import { createCourseSchema } from '../../shared/schemas/courses'
import { addBerlinDays, formatBerlinDate } from '../../shared/utils/dates'

const DUMMY_HASH = '$argon2id$v=19$m=65536,t=2,p=1$dummy$dummyhashvalue'

function courseInput(overrides: {
  title: string
  description: string
  companyId: string
  lecturerId?: string | null
  companyPriceCents: number
  status?: 'draft' | 'published' | 'assigned' | 'completed'
  sessions: { startDate: string; endDate: string }[]
}) {
  return createCourseSchema.parse({
    ...overrides,
    status: overrides.status ?? 'published',
  })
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
      email: 'info@luminovia.org',
      name: 'Alice Admin',
      role: 'admin',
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
  }

  // Deliberately use a different contactEmail than the company login user email
  const company = createCompany(
    admin,
    {
      code: 'ACME',
      name: 'Acme GmbH',
      labelTone: 'blue',
      contactPerson: 'Clara Contact',
      contactEmail: 'contact@acme.test',
      phone: '+49 40 1000',
      defaultHasCredentials: false,
    },
    client.db,
  )

  const compUser = createUser(
    admin,
    {
      email: 'manager@acme.test',
      name: 'Martin Manager',
      role: 'company',
      companyId: company.id,
      password: 'Password123!',
    },
    DUMMY_HASH,
    client.db,
  )
  const compActor: SessionActor = {
    id: compUser.id,
    email: compUser.email,
    name: compUser.name,
    role: 'company',
    companyId: company.id,
  }

  const makeLecturer = (email: string, name: string): SessionActor => {
    const u = createUser(
      admin,
      { email, name, role: 'lecturer', password: 'Password123!' },
      DUMMY_HASH,
      client.db,
    )
    return { id: u.id, email: u.email, name: u.name, role: 'lecturer', companyId: null }
  }

  const lecFree = makeLecturer('free@luminovia.test', 'Frida Free')
  const lecOther = makeLecturer('other@luminovia.test', 'Otto Other')
  const lecBlocked = makeLecturer('blocked@luminovia.test', 'Berta Blocked')
  const lecBusy = makeLecturer('busy@luminovia.test', 'Bruno Busy')

  blockLecturerForCompany(
    admin,
    company.id,
    { lecturerId: lecBlocked.id, reason: 'Blocked for test' },
    client.db,
  )

  return { client, admin, company, compActor, lecFree, lecOther, lecBlocked, lecBusy }
}

describe('notifications.dao.ts & transactional email/tender mirroring', () => {
  test('mirrors tender alerts only to eligible lecturers and routes company contactEmail to company login users', async () => {
    const { client, admin, company, compActor, lecFree, lecOther, lecBlocked, lecBusy } =
      await setupWorld()
    try {
      const start = addBerlinDays(formatBerlinDate(new Date()), 30)
      const end = addBerlinDays(start, 2)

      // Busy lecturer already owns an overlapping course
      createCourse(
        admin,
        courseInput({
          title: 'Busy Overlapping Course',
          description: 'Busy slot',
          companyId: company.id,
          lecturerId: lecBusy.id,
          companyPriceCents: 300000,
          sessions: [{ startDate: start, endDate: end }],
        }),
        client.db,
      )

      const startCountAdmin = listNotifications(admin, {}, client.db).items.length
      const startCountComp = listNotifications(compActor, {}, client.db).items.length
      const startCountFree = listNotifications(lecFree, {}, client.db).items.length

      // Publish open Job Board course -> should mirror tender alerts to lecFree & lecOther ONLY
      const openCourse = createCourse(
        admin,
        courseInput({
          title: 'TypeScript 2027 Deep Dive',
          description: 'Open tender course',
          companyId: company.id,
          companyPriceCents: 400000,
          sessions: [{ startDate: start, endDate: end }],
        }),
        client.db,
      )

      const freeList = listNotifications(lecFree, {}, client.db)
      const otherList = listNotifications(lecOther, {}, client.db)
      const blockedList = listNotifications(lecBlocked, {}, client.db)
      const busyList = listNotifications(lecBusy, {}, client.db)
      const compList = listNotifications(compActor, {}, client.db)
      const adminList = listNotifications(admin, {}, client.db)

      expect(freeList.items.length).toBe(startCountFree + 1)
      expect(freeList.items[0]?.category).toBe('tender')
      expect(freeList.items[0]?.link).toBe('/board')
      expect(freeList.items[0]?.body).toContain(openCourse.title)

      expect(otherList.items.some((n) => n.category === 'tender' && n.link === '/board')).toBe(true)
      expect(blockedList.items.some((n) => n.category === 'tender')).toBe(false)
      expect(
        busyList.items.some((n) => n.category === 'tender' && n.body.includes(openCourse.title)),
      ).toBe(false)

      // Company login user received the course notification even though contactEmail differs
      expect(compList.items.length).toBe(startCountComp + 1)
      expect(compList.items[0]?.category).toBe('course')

      // Admin received exactly 1 notification (deduplicated)
      expect(adminList.items.length).toBe(startCountAdmin + 1)
    } finally {
      client.close()
    }
  })

  test('re-opening a course via cancel or reject notifies other eligible lecturers excluding the departing one', async () => {
    const { client, admin, company, compActor, lecFree, lecOther, lecBlocked } = await setupWorld()
    try {
      const start = addBerlinDays(formatBerlinDate(new Date()), 25)
      const end = addBerlinDays(start, 1)

      const course = createCourse(
        compActor,
        courseInput({
          title: 'Nuxt 4 Architecture Workshop',
          description: 'Reopen test',
          companyId: company.id,
          companyPriceCents: 350000,
          sessions: [{ startDate: start, endDate: end }],
        }),
        client.db,
      )

      // lecFree claims the course
      claimCourse(lecFree, course.id, { confirmTerms: true }, client.db)

      const beforeFreeCancel = listNotifications(lecFree, { category: 'tender' }, client.db).items
        .length
      const beforeOtherCancel = listNotifications(lecOther, { category: 'tender' }, client.db).items
        .length

      // lecFree cancels -> lecOther gets tender alert, lecFree & lecBlocked do NOT
      cancelCourseByLecturer(lecFree, course.id, 'Schedule conflict', client.db)
      expect(listNotifications(lecFree, { category: 'tender' }, client.db).items.length).toBe(
        beforeFreeCancel,
      )
      expect(listNotifications(lecOther, { category: 'tender' }, client.db).items.length).toBe(
        beforeOtherCancel + 1,
      )
      expect(listNotifications(lecBlocked, { category: 'tender' }, client.db).items.length).toBe(0)

      // lecOther claims it, then admin rejects lecOther -> lecFree gets tender alert, lecOther does NOT
      claimCourse(lecOther, course.id, { confirmTerms: true }, client.db)
      const beforeFreeReject = listNotifications(lecFree, { category: 'tender' }, client.db).items
        .length
      const beforeOtherReject = listNotifications(lecOther, { category: 'tender' }, client.db).items
        .length

      rejectLecturerFromCourse(
        admin,
        course.id,
        { reason: 'Reassigning', blockLecturer: false },
        client.db,
      )

      expect(listNotifications(lecFree, { category: 'tender' }, client.db).items.length).toBe(
        beforeFreeReject + 1,
      )
      expect(listNotifications(lecOther, { category: 'tender' }, client.db).items.length).toBe(
        beforeOtherReject,
      )
    } finally {
      client.close()
    }
  })

  test('mirrors ratings, invoices, support tickets, and 7-day reminders into notifications', async () => {
    const { client, admin, company, compActor, lecFree } = await setupWorld()
    try {
      const start = addBerlinDays(formatBerlinDate(new Date()), 6)
      const end = addBerlinDays(start, 1)

      const course = createCourse(
        admin,
        courseInput({
          title: 'Cloud Security Essentials',
          description: 'Category test',
          companyId: company.id,
          lecturerId: lecFree.id,
          companyPriceCents: 280000,
          sessions: [{ startDate: start, endDate: end }],
        }),
        client.db,
      )

      // 7-day reminder
      enqueueDueCourseReminders(new Date().toISOString(), client.db)
      expect(
        listNotifications(lecFree, { category: 'course' }, client.db).items.length,
      ).toBeGreaterThanOrEqual(1)

      // Rating -> rating notification for lecturer
      createRating(
        compActor,
        {
          lecturerId: lecFree.id,
          courseId: course.id,
          stars: 5,
          comment: 'Outstanding workshop!',
        },
        client.db,
      )
      const ratingNotifs = listNotifications(lecFree, { category: 'rating' }, client.db)
      expect(ratingNotifs.items.length).toBe(1)

      // Invoice -> finance notification for admin
      const pdfFile = createFileRecord(
        lecFree,
        {
          ownerUserId: lecFree.id,
          companyId: null,
          courseId: course.id,
          category: 'invoice',
          originalName: 'inv-100.pdf',
          storedName: 'inv-100.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 1024,
        },
        client.db,
      )
      createInvoice(
        lecFree,
        {
          courseId: course.id,
          fileId: pdfFile.id,
          invoiceNumber: 'INV-2027-0001',
          amountCents: 140000,
          notes: 'Fee',
        },
        undefined,
        client.db,
      )
      const financeNotifs = listNotifications(admin, { category: 'finance' }, client.db)
      expect(financeNotifs.items.length).toBe(1)

      // Support ticket -> support notification for admin
      createTicket(
        lecFree,
        {
          subject: 'Need invoice clarification',
          category: 'billing',
          priority: 'normal',
          body: 'Please check invoice #1',
        },
        client.db,
      )
      const supportNotifs = listNotifications(admin, { category: 'support' }, client.db)
      expect(supportNotifs.items.length).toBe(1)
    } finally {
      client.close()
    }
  })

  test('supports read/unread toggle, mark-all, delete, clear-read, cross-user 404, and cascading cleanup', async () => {
    const { client, admin, company, compActor, lecFree, lecOther } = await setupWorld()
    try {
      const start = addBerlinDays(formatBerlinDate(new Date()), 20)
      createCourse(
        admin,
        courseInput({
          title: 'Course A',
          description: 'A',
          companyId: company.id,
          companyPriceCents: 200000,
          sessions: [{ startDate: start, endDate: start }],
        }),
        client.db,
      )
      createCourse(
        admin,
        courseInput({
          title: 'Course B',
          description: 'B',
          companyId: company.id,
          companyPriceCents: 220000,
          sessions: [{ startDate: addBerlinDays(start, 3), endDate: addBerlinDays(start, 3) }],
        }),
        client.db,
      )

      const initial = listNotifications(lecFree, {}, client.db)
      expect(initial.items.length).toBe(2)
      expect(initial.unreadCount).toBe(2)

      const firstId = initial.items[0]!.id

      // Cross-user isolation: lecOther cannot read/toggle/delete lecFree's notification
      expect(() => markNotificationRead(lecOther, firstId, true, client.db)).toThrow(DaoError)
      expect(() => deleteNotification(lecOther, firstId, client.db)).toThrow(DaoError)

      // Toggle read -> unread -> read
      const markedRead = markNotificationRead(lecFree, firstId, true, client.db)
      expect(markedRead.isRead).toBe(true)
      expect(markedRead.readAt).not.toBeNull()
      expect(listNotifications(lecFree, { unreadOnly: 'true' }, client.db).items.length).toBe(1)

      const markedUnread = markNotificationRead(lecFree, firstId, false, client.db)
      expect(markedUnread.isRead).toBe(false)
      expect(markedUnread.readAt).toBeNull()
      expect(listNotifications(lecFree, {}, client.db).unreadCount).toBe(2)

      // Clear only read items after marking one read
      markNotificationRead(lecFree, firstId, true, client.db)
      expect(clearReadNotifications(lecFree, client.db)).toEqual({ deleted: 1 })
      expect(listNotifications(lecFree, {}, client.db).items.length).toBe(1)

      // Mark all read & delete single
      expect(markAllNotificationsRead(lecFree, client.db)).toEqual({ updated: 1 })
      const remaining = listNotifications(lecFree, {}, client.db)
      expect(remaining.unreadCount).toBe(0)
      expect(deleteNotification(lecFree, remaining.items[0]!.id, client.db).deleted).toBe(true)
      expect(listNotifications(lecFree, {}, client.db).items.length).toBe(0)

      // Cascading delete for user & company clears notifications cleanly
      expect(listNotifications(lecOther, {}, client.db).items.length).toBeGreaterThan(0)
      deleteUserCascading(admin, lecOther.id, client.db)
      expect(listNotifications(lecOther, {}, client.db).items.length).toBe(0)

      expect(listNotifications(compActor, {}, client.db).items.length).toBeGreaterThan(0)
      deleteCompanyCascading(admin, company.id, client.db)
      expect(listNotifications(compActor, {}, client.db).items.length).toBe(0)

      // Reset platform dataset wipes notifications cleanly while keeping admin
      resetPlatformDataset(
        admin,
        { confirmation: 'RESET LUMINOVIA', keepWiki: true, keepSettings: true },
        client.db,
      )
      expect(listNotifications(admin, {}, client.db).items.length).toBe(0)
    } finally {
      client.close()
    }
  })
})
