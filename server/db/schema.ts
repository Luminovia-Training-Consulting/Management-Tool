import { relations } from 'drizzle-orm'
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import {
  CALENDAR_EVENT_KINDS,
  CANCELLATION_BILLING_MODES,
  CLAIM_MODES,
  CLIENT_BILLING_STATUSES,
  COURSE_PAYOUT_MODES,
  LUMINOVIA_TONES,
  SUPPORTED_CURRENCIES,
  USER_ROLES,
} from '../../shared/schemas/common'

export const companies = sqliteTable(
  'companies',
  {
    id: text('id').primaryKey(),
    code: text('code').notNull().unique(),
    name: text('name').notNull(),
    labelTone: text('label_tone', { enum: LUMINOVIA_TONES }).notNull().default('blue'),
    contactPerson: text('contact_person').notNull(),
    contactEmail: text('contact_email').notNull(),
    phone: text('phone').notNull().default(''),
    website: text('website'),
    address: text('address'),
    description: text('description').notNull().default(''),
    logoFileId: text('logo_file_id'),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    defaultHasCredentials: integer('default_has_credentials', { mode: 'boolean' })
      .notNull()
      .default(false),
    defaultLecturerPayoutMode: text('default_lecturer_payout_mode', { enum: COURSE_PAYOUT_MODES })
      .notNull()
      .default('auto'),
    defaultLecturerPayoutValue: integer('default_lecturer_payout_value'),
    defaultSeniorPayoutValue: integer('default_senior_payout_value'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [index('companies_contact_email_idx').on(table.contactEmail)],
)

export const users = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull().unique(),
    name: text('name').notNull(),
    role: text('role', { enum: USER_ROLES }).notNull(),
    companyId: text('company_id').references(() => companies.id, { onDelete: 'set null' }),
    isLecturer: integer('is_lecturer', { mode: 'boolean' }).notNull().default(false),
    canBookCourses: integer('can_book_courses', { mode: 'boolean' }).notNull().default(false),
    passwordHash: text('password_hash').notNull(),
    bio: text('bio').notNull().default(''),
    avatarFileId: text('avatar_file_id'),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    sessionVersion: integer('session_version').notNull().default(1),
    icsToken: text('ics_token').unique(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('users_role_idx').on(table.role),
    index('users_company_idx').on(table.companyId),
  ],
)

export const lecturerProfiles = sqliteTable('lecturer_profiles', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  headline: text('headline').notNull().default(''),
  bio: text('bio').notNull().default(''),
  qualificationsText: text('qualifications_text').notNull().default(''),
  skillsJson: text('skills_json').notNull().default('[]'),
  phone: text('phone').notNull().default(''),
  city: text('city').notNull().default(''),
  website: text('website').notNull().default(''),
  payoutMode: text('payout_mode', { enum: ['percent', 'fixed', 'daily'] })
    .notNull()
    .default('percent'),
  payoutValue: integer('payout_value').notNull().default(5000),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const companyLecturerBlocks = sqliteTable(
  'company_lecturer_blocks',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    lecturerId: text('lecturer_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    reason: text('reason').notNull().default(''),
    createdByUserId: text('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('company_lecturer_blocks_unique_idx').on(table.companyId, table.lecturerId),
    index('company_lecturer_blocks_lecturer_idx').on(table.lecturerId),
  ],
)

export const courseTemplates = sqliteTable(
  'course_templates',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    createdByUserId: text('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    title: text('title').notNull(),
    description: text('description').notNull(),
    className: text('class_name').notNull().default(''),
    labelsJson: text('labels_json').notNull().default('[]'),
    currency: text('currency', { enum: SUPPORTED_CURRENCIES }).notNull().default('EUR'),
    claimMode: text('claim_mode', { enum: CLAIM_MODES }).notNull().default('instant'),
    requiresExam: integer('requires_exam', { mode: 'boolean' }).notNull().default(false),
    requiresCertification: integer('requires_certification', { mode: 'boolean' })
      .notNull()
      .default(false),
    accessType: text('access_type', { enum: ['company_credentials', 'meeting_link'] })
      .notNull()
      .default('company_credentials'),
    credentialsProvided: integer('credentials_provided', { mode: 'boolean' })
      .notNull()
      .default(false),
    meetingLink: text('meeting_link'),
    companyPriceCents: integer('company_price_cents').notNull().default(0),
    lecturerPayoutOverrideMode: text('lecturer_payout_override_mode', {
      enum: ['auto', 'percent', 'fixed', 'daily'],
    })
      .notNull()
      .default('auto'),
    lecturerPayoutOverrideValue: integer('lecturer_payout_override_value'),
    seniorLecturerPayoutOverrideValue: integer('senior_lecturer_payout_override_value'),
    defaultSessionsJson: text('default_sessions_json').notNull().default('[]'),
    internalNotes: text('internal_notes').notNull().default(''),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [index('course_templates_company_idx').on(table.companyId)],
)

export const courses = sqliteTable(
  'courses',
  {
    id: text('id').primaryKey(),
    courseCode: text('course_code').notNull().unique(),
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    lecturerId: text('lecturer_id').references(() => users.id, { onDelete: 'set null' }),
    templateId: text('template_id').references(() => courseTemplates.id, { onDelete: 'set null' }),
    title: text('title').notNull(),
    description: text('description').notNull(),
    className: text('class_name').notNull().default(''),
    labelsJson: text('labels_json').notNull().default('[]'),
    currency: text('currency', { enum: SUPPORTED_CURRENCIES }).notNull().default('EUR'),
    claimMode: text('claim_mode', { enum: CLAIM_MODES }).notNull().default('instant'),
    applicantsJson: text('applicants_json').notNull().default('[]'),
    status: text('status', {
      enum: ['draft', 'published', 'assigned', 'completed', 'cancelled'],
    })
      .notNull()
      .default('draft'),
    requiresExam: integer('requires_exam', { mode: 'boolean' }).notNull().default(false),
    requiresCertification: integer('requires_certification', { mode: 'boolean' })
      .notNull()
      .default(false),
    accessType: text('access_type', { enum: ['company_credentials', 'meeting_link'] })
      .notNull()
      .default('company_credentials'),
    credentialsProvided: integer('credentials_provided', { mode: 'boolean' })
      .notNull()
      .default(false),
    meetingLink: text('meeting_link'),
    companyPriceCents: integer('company_price_cents').notNull().default(0),
    lecturerPayoutMode: text('lecturer_payout_mode', {
      enum: ['auto', 'percent', 'fixed', 'daily'],
    })
      .notNull()
      .default('auto'),
    lecturerPayoutValue: integer('lecturer_payout_value'),
    seniorLecturerPayoutValue: integer('senior_lecturer_payout_value'),
    lecturerFeeCents: integer('lecturer_fee_cents').notNull().default(0),
    payoutSplitsJson: text('payout_splits_json').notNull().default('[]'),
    clientBillingStatus: text('client_billing_status', { enum: CLIENT_BILLING_STATUSES })
      .notNull()
      .default('unbilled'),
    clientInvoicedAt: text('client_invoiced_at'),
    clientPaidAt: text('client_paid_at'),
    freeCancellationUntil: text('free_cancellation_until'),
    cancellationBilling: text('cancellation_billing', { enum: CANCELLATION_BILLING_MODES })
      .notNull()
      .default('none'),
    deliveryNote: text('delivery_note').notNull().default(''),
    completedAt: text('completed_at'),
    archivedAt: text('archived_at'),
    internalNotes: text('internal_notes').notNull().default(''),
    firstStartDate: text('first_start_date').notNull(),
    lastEndDate: text('last_end_date').notNull(),
    totalDays: integer('total_days').notNull().default(1),
    termsConfirmedAt: text('terms_confirmed_at'),
    reminderSentAt: text('reminder_sent_at'),
    startNotificationSentAt: text('start_notification_sent_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('courses_company_start_idx').on(table.companyId, table.firstStartDate),
    index('courses_lecturer_start_idx').on(table.lecturerId, table.firstStartDate),
    index('courses_status_start_idx').on(table.status, table.firstStartDate),
    index('courses_start_created_idx').on(table.firstStartDate, table.createdAt),
    index('courses_template_idx').on(table.templateId),
    index('courses_billing_status_idx').on(table.clientBillingStatus),
    index('courses_archived_start_idx').on(table.archivedAt, table.firstStartDate),
  ],
)

export const courseSessions = sqliteTable(
  'course_sessions',
  {
    id: text('id').primaryKey(),
    courseId: text('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    lecturerId: text('lecturer_id').references(() => users.id, { onDelete: 'set null' }),
    startDate: text('start_date').notNull(),
    endDate: text('end_date').notNull(),
    startTime: text('start_time').notNull().default('09:00'),
    endTime: text('end_time').notNull().default('17:00'),
    label: text('label').notNull().default(''),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [
    index('course_sessions_course_start_idx').on(table.courseId, table.startDate),
    index('course_sessions_lecturer_start_idx').on(table.lecturerId, table.startDate),
  ],
)

export const files = sqliteTable(
  'files',
  {
    id: text('id').primaryKey(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companyId: text('company_id').references(() => companies.id, { onDelete: 'set null' }),
    courseId: text('course_id').references(() => courses.id, { onDelete: 'set null' }),
    templateId: text('template_id').references(() => courseTemplates.id, { onDelete: 'set null' }),
    category: text('category', {
      enum: ['cv', 'qualification', 'invoice', 'material', 'avatar'],
    }).notNull(),
    label: text('label').notNull().default(''),
    originalName: text('original_name').notNull(),
    storedName: text('stored_name').notNull().unique(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('files_owner_cat_idx').on(table.ownerUserId, table.category),
    index('files_category_created_idx').on(table.category, table.createdAt),
    index('files_company_idx').on(table.companyId),
    index('files_course_cat_idx').on(table.courseId, table.category),
    index('files_template_cat_idx').on(table.templateId, table.category),
  ],
)

export const invoices = sqliteTable(
  'invoices',
  {
    id: text('id').primaryKey(),
    invoiceNumber: text('invoice_number').notNull(),
    lecturerId: text('lecturer_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    courseId: text('course_id').references(() => courses.id, { onDelete: 'set null' }),
    fileId: text('file_id').references(() => files.id, { onDelete: 'set null' }),
    currency: text('currency', { enum: SUPPORTED_CURRENCIES }).notNull().default('EUR'),
    amountCents: integer('amount_cents').notNull(),
    status: text('status', { enum: ['open', 'checked', 'paid', 'rejected'] })
      .notNull()
      .default('open'),
    notes: text('notes').notNull().default(''),
    dueDate: text('due_date'),
    checkedAt: text('checked_at'),
    checkedByUserId: text('checked_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    paidAt: text('paid_at'),
    paidByUserId: text('paid_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('invoices_lecturer_idx').on(table.lecturerId),
    index('invoices_course_lecturer_status_idx').on(table.courseId, table.lecturerId, table.status),
    index('invoices_file_idx').on(table.fileId),
    index('invoices_status_idx').on(table.status),
  ],
)

export const ratings = sqliteTable(
  'ratings',
  {
    id: text('id').primaryKey(),
    lecturerId: text('lecturer_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companyId: text('company_id').references(() => companies.id, { onDelete: 'set null' }),
    courseId: text('course_id').references(() => courses.id, { onDelete: 'set null' }),
    authorUserId: text('author_user_id').references(() => users.id, { onDelete: 'set null' }),
    authorName: text('author_name').notNull(),
    stars: integer('stars').notNull(),
    comment: text('comment').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('ratings_lecturer_idx').on(table.lecturerId),
    index('ratings_company_idx').on(table.companyId),
    index('ratings_course_idx').on(table.courseId),
    index('ratings_author_idx').on(table.authorUserId),
  ],
)

export const supportTickets = sqliteTable(
  'support_tickets',
  {
    id: text('id').primaryKey(),
    ticketCode: text('ticket_code').notNull().unique(),
    authorUserId: text('author_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    assignedToUserId: text('assigned_to_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    subject: text('subject').notNull(),
    category: text('category', { enum: ['course', 'billing', 'technical', 'account'] })
      .notNull()
      .default('course'),
    priority: text('priority', { enum: ['normal', 'high'] })
      .notNull()
      .default('normal'),
    status: text('status', { enum: ['open', 'in_progress', 'resolved', 'closed'] })
      .notNull()
      .default('open'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('support_tickets_author_idx').on(table.authorUserId),
    index('support_tickets_assignee_idx').on(table.assignedToUserId),
    index('support_tickets_status_idx').on(table.status),
  ],
)

export const supportMessages = sqliteTable(
  'support_messages',
  {
    id: text('id').primaryKey(),
    ticketId: text('ticket_id')
      .notNull()
      .references(() => supportTickets.id, { onDelete: 'cascade' }),
    authorUserId: text('author_user_id').references(() => users.id, { onDelete: 'set null' }),
    authorName: text('author_name').notNull(),
    authorRole: text('author_role').notNull(),
    body: text('body').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('support_messages_ticket_idx').on(table.ticketId, table.createdAt)],
)

export const wikiArticles = sqliteTable('wiki_articles', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  category: text('category', {
    enum: ['workflow', 'lecturers', 'companies', 'billing', 'import_export'],
  }).notNull(),
  tone: text('tone', { enum: LUMINOVIA_TONES }).notNull().default('blue'),
  titleDe: text('title_de').notNull(),
  titleEn: text('title_en').notNull(),
  summaryDe: text('summary_de').notNull(),
  summaryEn: text('summary_en').notNull(),
  bodyDe: text('body_de').notNull(),
  bodyEn: text('body_en').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  updatedAt: text('updated_at').notNull(),
})

export const jobs = sqliteTable(
  'jobs',
  {
    id: text('id').primaryKey(),
    type: text('type').notNull(),
    payloadJson: text('payload_json').notNull(),
    status: text('status', { enum: ['pending', 'processing', 'completed', 'failed'] })
      .notNull()
      .default('pending'),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    runAfter: text('run_after').notNull(),
    lockedUntil: text('locked_until'),
    lastError: text('last_error'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('jobs_due_idx').on(table.status, table.runAfter),
    index('jobs_locked_idx').on(table.status, table.lockedUntil),
    index('jobs_created_idx').on(table.createdAt),
    index('jobs_status_updated_idx').on(table.status, table.updatedAt),
  ],
)

export const systemSettings = sqliteTable('system_settings', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull().default('{}'),
  updatedAt: text('updated_at').notNull(),
})

export const notifications = sqliteTable(
  'notifications',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    category: text('category', {
      enum: ['tender', 'course', 'finance', 'rating', 'support', 'system'],
    })
      .notNull()
      .default('system'),
    title: text('title').notNull(),
    body: text('body').notNull(),
    link: text('link').notNull().default('/'),
    isRead: integer('is_read', { mode: 'boolean' }).notNull().default(false),
    readAt: text('read_at'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('notifications_user_read_created_idx').on(table.userId, table.isRead, table.createdAt),
    index('notifications_user_created_idx').on(table.userId, table.createdAt),
    index('notifications_read_created_idx').on(table.isRead, table.createdAt),
  ],
)

export const courseLabels = sqliteTable(
  'course_labels',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull().unique(),
    tone: text('tone', { enum: LUMINOVIA_TONES }).notNull().default('blue'),
    companyId: text('company_id').references(() => companies.id, { onDelete: 'cascade' }),
    createdByUserId: text('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('course_labels_company_idx').on(table.companyId)],
)

export const calendarEvents = sqliteTable(
  'calendar_events',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    startDate: text('start_date').notNull(),
    endDate: text('end_date').notNull(),
    startTime: text('start_time').notNull().default('09:00'),
    endTime: text('end_time').notNull().default('10:00'),
    tone: text('tone', { enum: LUMINOVIA_TONES }).notNull().default('sky'),
    kind: text('kind', { enum: CALENDAR_EVENT_KINDS }).notNull().default('personal'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('calendar_events_user_start_idx').on(table.userId, table.startDate),
    index('calendar_events_user_kind_idx').on(table.userId, table.kind),
  ],
)

export const companiesRelations = relations(companies, ({ many }) => ({
  users: many(users),
  templates: many(courseTemplates),
  courses: many(courses),
  blocks: many(companyLecturerBlocks),
  files: many(files),
  ratings: many(ratings),
  labels: many(courseLabels),
}))

export const usersRelations = relations(users, ({ one, many }) => ({
  company: one(companies, {
    fields: [users.companyId],
    references: [companies.id],
  }),
  lecturerProfile: one(lecturerProfiles, {
    fields: [users.id],
    references: [lecturerProfiles.userId],
  }),
  assignedCourses: many(courses, { relationName: 'courseLecturer' }),
  substituteSessions: many(courseSessions, { relationName: 'sessionLecturer' }),
  createdTemplates: many(courseTemplates, { relationName: 'templateCreator' }),
  lecturerBlocks: many(companyLecturerBlocks, { relationName: 'blockedLecturer' }),
  createdBlocks: many(companyLecturerBlocks, { relationName: 'blockCreator' }),
  files: many(files),
  lecturerInvoices: many(invoices, { relationName: 'invoiceLecturer' }),
  checkedInvoices: many(invoices, { relationName: 'invoiceChecker' }),
  paidInvoices: many(invoices, { relationName: 'invoicePayer' }),
  receivedRatings: many(ratings, { relationName: 'ratedLecturer' }),
  authoredRatings: many(ratings, { relationName: 'ratingAuthor' }),
  supportTickets: many(supportTickets, { relationName: 'ticketAuthor' }),
  assignedTickets: many(supportTickets, { relationName: 'ticketAssignee' }),
  supportMessages: many(supportMessages),
  notifications: many(notifications),
  createdLabels: many(courseLabels),
  calendarEvents: many(calendarEvents),
}))

export const lecturerProfilesRelations = relations(lecturerProfiles, ({ one }) => ({
  user: one(users, {
    fields: [lecturerProfiles.userId],
    references: [users.id],
  }),
}))

export const companyLecturerBlocksRelations = relations(companyLecturerBlocks, ({ one }) => ({
  company: one(companies, {
    fields: [companyLecturerBlocks.companyId],
    references: [companies.id],
  }),
  lecturer: one(users, {
    fields: [companyLecturerBlocks.lecturerId],
    references: [users.id],
    relationName: 'blockedLecturer',
  }),
  createdBy: one(users, {
    fields: [companyLecturerBlocks.createdByUserId],
    references: [users.id],
    relationName: 'blockCreator',
  }),
}))

export const courseTemplatesRelations = relations(courseTemplates, ({ one, many }) => ({
  company: one(companies, {
    fields: [courseTemplates.companyId],
    references: [companies.id],
  }),
  createdBy: one(users, {
    fields: [courseTemplates.createdByUserId],
    references: [users.id],
    relationName: 'templateCreator',
  }),
  courses: many(courses),
  files: many(files),
}))

export const coursesRelations = relations(courses, ({ one, many }) => ({
  company: one(companies, {
    fields: [courses.companyId],
    references: [companies.id],
  }),
  lecturer: one(users, {
    fields: [courses.lecturerId],
    references: [users.id],
    relationName: 'courseLecturer',
  }),
  template: one(courseTemplates, {
    fields: [courses.templateId],
    references: [courseTemplates.id],
  }),
  sessions: many(courseSessions),
  files: many(files),
  invoices: many(invoices),
  ratings: many(ratings),
}))

export const courseSessionsRelations = relations(courseSessions, ({ one }) => ({
  course: one(courses, {
    fields: [courseSessions.courseId],
    references: [courses.id],
  }),
  lecturer: one(users, {
    fields: [courseSessions.lecturerId],
    references: [users.id],
    relationName: 'sessionLecturer',
  }),
}))

export const filesRelations = relations(files, ({ one, many }) => ({
  owner: one(users, {
    fields: [files.ownerUserId],
    references: [users.id],
  }),
  company: one(companies, {
    fields: [files.companyId],
    references: [companies.id],
  }),
  course: one(courses, {
    fields: [files.courseId],
    references: [courses.id],
  }),
  template: one(courseTemplates, {
    fields: [files.templateId],
    references: [courseTemplates.id],
  }),
  invoices: many(invoices),
}))

export const invoicesRelations = relations(invoices, ({ one }) => ({
  lecturer: one(users, {
    fields: [invoices.lecturerId],
    references: [users.id],
    relationName: 'invoiceLecturer',
  }),
  checkedBy: one(users, {
    fields: [invoices.checkedByUserId],
    references: [users.id],
    relationName: 'invoiceChecker',
  }),
  paidBy: one(users, {
    fields: [invoices.paidByUserId],
    references: [users.id],
    relationName: 'invoicePayer',
  }),
  course: one(courses, {
    fields: [invoices.courseId],
    references: [courses.id],
  }),
  file: one(files, {
    fields: [invoices.fileId],
    references: [files.id],
  }),
}))

export const ratingsRelations = relations(ratings, ({ one }) => ({
  lecturer: one(users, {
    fields: [ratings.lecturerId],
    references: [users.id],
    relationName: 'ratedLecturer',
  }),
  author: one(users, {
    fields: [ratings.authorUserId],
    references: [users.id],
    relationName: 'ratingAuthor',
  }),
  company: one(companies, {
    fields: [ratings.companyId],
    references: [companies.id],
  }),
  course: one(courses, {
    fields: [ratings.courseId],
    references: [courses.id],
  }),
}))

export const supportTicketsRelations = relations(supportTickets, ({ one, many }) => ({
  author: one(users, {
    fields: [supportTickets.authorUserId],
    references: [users.id],
    relationName: 'ticketAuthor',
  }),
  assignedTo: one(users, {
    fields: [supportTickets.assignedToUserId],
    references: [users.id],
    relationName: 'ticketAssignee',
  }),
  messages: many(supportMessages),
}))

export const supportMessagesRelations = relations(supportMessages, ({ one }) => ({
  ticket: one(supportTickets, {
    fields: [supportMessages.ticketId],
    references: [supportTickets.id],
  }),
  author: one(users, {
    fields: [supportMessages.authorUserId],
    references: [users.id],
  }),
}))

export const notificationsRelations = relations(notifications, ({ one }) => ({
  user: one(users, {
    fields: [notifications.userId],
    references: [users.id],
  }),
}))

export const courseLabelsRelations = relations(courseLabels, ({ one }) => ({
  company: one(companies, {
    fields: [courseLabels.companyId],
    references: [companies.id],
  }),
  createdBy: one(users, {
    fields: [courseLabels.createdByUserId],
    references: [users.id],
  }),
}))

export const calendarEventsRelations = relations(calendarEvents, ({ one }) => ({
  user: one(users, {
    fields: [calendarEvents.userId],
    references: [users.id],
  }),
}))

export type CompanyRow = typeof companies.$inferSelect
export type UserRow = typeof users.$inferSelect
export type LecturerProfileRow = typeof lecturerProfiles.$inferSelect
export type CourseTemplateRow = typeof courseTemplates.$inferSelect
export type CourseRow = typeof courses.$inferSelect
export type CourseSessionRow = typeof courseSessions.$inferSelect
export type FileRow = typeof files.$inferSelect
export type InvoiceRow = typeof invoices.$inferSelect
export type RatingRow = typeof ratings.$inferSelect
export type SupportTicketRow = typeof supportTickets.$inferSelect
export type SupportMessageRow = typeof supportMessages.$inferSelect
export type WikiArticleRow = typeof wikiArticles.$inferSelect
export type JobRow = typeof jobs.$inferSelect
export type NotificationRow = typeof notifications.$inferSelect
export type CourseLabelRow = typeof courseLabels.$inferSelect
export type CalendarEventRow = typeof calendarEvents.$inferSelect
