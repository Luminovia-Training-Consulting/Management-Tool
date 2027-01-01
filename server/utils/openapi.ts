import * as oa from './openapi-schemas'
import type { JsonObj } from './openapi-schemas'

const {
  ID_PARAM,
  arrOf,
  body,
  deletedIdSchema,
  fileUploadReq,
  importEntityReq,
  importParseReq,
  op,
  q,
  ref,
  statusPatchBody,
} = oa
const S: JsonObj = { type: 'string' }
const I: JsonObj = { type: 'integer' }
const B: JsonObj = { type: 'boolean' }
const NS: JsonObj = { type: ['string', 'null'] }
const DATE: JsonObj = { type: 'string', format: 'date' }
const NDATE: JsonObj = { type: ['string', 'null'], format: 'date' }
const E = (vals: readonly string[]): JsonObj => ({ type: 'string', enum: [...vals] })
const EM: JsonObj = { type: 'string', format: 'email' }
const DT: JsonObj = { type: 'string', format: 'date-time' }
const obj = (properties: JsonObj): JsonObj => ({ type: 'object', properties })
const str = (minLength: number, maxLength: number): JsonObj => ({
  type: 'string',
  minLength,
  maxLength,
})
const intRange = (minimum: number, maximum?: number): JsonObj => ({
  type: 'integer',
  minimum,
  ...(maximum !== undefined ? { maximum } : {}),
})
const ok200 = (desc: string, schema?: JsonObj): [string, string, JsonObj?] => ['200', desc, schema]
const ok201 = (desc: string, schema?: JsonObj): [string, string, JsonObj?] => ['201', desc, schema]

export function buildOpenApiSpec(): JsonObj {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Luminovia Management Tool API',
      version: '1.3.0',
      description:
        'Role-aware REST API for the Luminovia Training & Consulting course, lecturer, topic labels, personal calendar, materials, finance, support, wiki, platform settings, RAM invite onboarding, and luminovia.v1 import/export platform. All monetary values are integer cents; calendar dates use YYYY-MM-DD in Europe/Berlin; timestamps use UTC ISO-8601.',
    },
    servers: [{ url: '/', description: 'Current Luminovia server origin' }],
    tags: oa.OPENAPI_TAGS,
    components: { securitySchemes: oa.OPENAPI_SECURITY_SCHEMES, schemas: oa.OPENAPI_SCHEMAS },
    paths: {
      '/api/health': {
        get: op('System', 'SQLite WAL/FK health check', {
          auth: false,
          ok: ok200(
            'Healthy status',
            obj({
              ok: B,
              version: S,
              database: obj({ journalMode: S, foreignKeys: I, sqliteVersion: S }),
              timezone: { type: 'string', const: 'Europe/Berlin' },
              timestamp: DT,
            }),
          ),
        }),
      },
      '/api/openapi.json': {
        get: op('System', 'OpenAPI 3.1.0 JSON spec', {
          auth: false,
          ok: ok200('OpenAPI document', { type: 'object' }),
        }),
      },
      '/api/settings/defaults': {
        get: op('System', 'Public default locale and color mode', {
          auth: false,
          ok: ok200('Public defaults', ref('PublicPlatformDefaultsDto')),
        }),
      },
      '/api/auth/login': {
        post: op('Auth', 'Authenticate and issue session cookie', {
          auth: false,
          req: body(
            { email: EM, password: S, rememberMe: { type: 'boolean', default: true } },
            { required: ['email', 'password'] },
          ),
          ok: ok200('Authenticated session'),
          errs: [400, 401, 403],
        }),
      },
      '/api/auth/logout': {
        post: op('Auth', 'Clear session cookie', { auth: false, ok: ok200('Logged out') }),
      },
      '/api/auth/activate': {
        get: op('Auth', 'Validate RAM invite token', {
          auth: false,
          params: [q('token', S, true)],
          ok: ok200('Valid invite', obj({ valid: B, user: { type: 'object' }, expiresAt: DT })),
          errs: [410],
        }),
        post: op('Auth', 'Consume RAM invite token and set password', {
          auth: false,
          req: body(
            { token: str(16, 256), password: str(8, 200), name: str(2, 120) },
            { required: ['token', 'password'] },
          ),
          ok: ok200('Activated user & session', obj({ ok: B, user: ref('SafeUserDto') })),
          errs: [400, 403, 404, 410],
        }),
      },
      '/api/profile': {
        get: op('Profile', 'Get current user profile and files', {
          ok: ok200('Profile payload'),
          errs: [401],
        }),
        put: op('Profile', 'Update current user profile', {
          req: body({
            name: S,
            bio: S,
            userName: S,
            userBio: S,
            headline: S,
            qualificationsText: S,
            skills: { type: 'array', items: S },
            phone: S,
            city: S,
            website: S,
            description: S,
          }),
          ok: ok200('Updated profile'),
          errs: [400, 401, 403],
        }),
      },
      '/api/profile/password': {
        post: op('Profile', 'Change own password and bump sessionVersion', {
          req: body(
            { currentPassword: str(1, 200), newPassword: str(8, 200) },
            { required: ['currentPassword', 'newPassword'] },
          ),
          ok: ok200('Password updated', obj({ ok: B, sessionVersion: I })),
          errs: [400, 401, 404],
        }),
      },
      '/api/users': {
        get: op('Users', 'List all users (management)', {
          ok: ok200('Users', arrOf('SafeUserDto')),
          errs: [401, 403],
        }),
        post: op('Users', 'Create user with password or RAM invite (management)', {
          req: oa.userCreateReq,
          ok: ok201('Created user', {
            allOf: [
              ref('SafeUserDto'),
              obj({ inviteUrl: { type: 'string', format: 'uri' }, inviteExpiresAt: DT }),
            ],
          }),
          errs: [400, 401, 403, 409],
        }),
      },
      '/api/users/{id}': {
        put: op('Users', 'Update user profile, role, dual-role flags, or password (management)', {
          params: [ID_PARAM],
          req: body({
            email: EM,
            name: S,
            role: E(oa.USER_ROLES),
            companyId: NS,
            isLecturer: B,
            canBookCourses: B,
            bio: S,
            password: str(8, 200),
          }),
          ok: ok200('Updated user', ref('SafeUserDto')),
          errs: [400, 401, 403, 404, 409],
        }),
        delete: op('Users', 'Cascading delete user and files (admin)', {
          params: [ID_PARAM],
          ok: ok200('Deleted'),
          errs: [401, 403, 404, 409],
        }),
      },
      '/api/users/{id}/status': {
        patch: op('Users', 'Lock/unlock user and revoke sessions (management)', {
          params: [ID_PARAM],
          req: statusPatchBody,
          ok: ok200('Updated status', ref('SafeUserDto')),
          errs: [400, 401, 403, 404, 409],
        }),
      },
      '/api/users/{id}/invite': {
        post: op('Users', 'Issue 72h RAM invite link & enqueue email (management)', {
          params: [ID_PARAM],
          ok: ok200('Invite URL', ref('InviteResponseDto')),
          errs: [401, 403, 404],
        }),
      },
      '/api/companies': {
        get: op('Companies', 'List visible companies', {
          ok: ok200('Companies', arrOf('CompanyDto')),
          errs: [401],
        }),
        post: op('Companies', 'Create client company (management)', {
          req: body(
            {
              code: S,
              name: S,
              labelTone: E(oa.LUMINOVIA_TONES),
              contactPerson: S,
              contactEmail: EM,
              phone: S,
              website: NS,
              address: NS,
              description: S,
              defaultHasCredentials: B,
            },
            { required: ['code', 'name', 'contactPerson', 'contactEmail'] },
          ),
          ok: ok201('Created company', ref('CompanyDto')),
          errs: [400, 401, 403, 409],
        }),
      },
      '/api/companies/{id}': {
        put: op('Companies', 'Update company metadata', {
          params: [ID_PARAM],
          req: body({}),
          ok: ok200('Updated company', ref('CompanyDto')),
          errs: [400, 401, 403, 404, 409],
        }),
        delete: op('Companies', 'Cascading delete company (admin)', {
          params: [ID_PARAM],
          ok: ok200('Deleted'),
          errs: [401, 403, 404],
        }),
      },
      '/api/companies/{id}/status': {
        patch: op('Companies', 'Lock/unlock company and revoke sessions (management)', {
          params: [ID_PARAM],
          req: statusPatchBody,
          ok: ok200('Updated company', ref('CompanyDto')),
          errs: [400, 401, 403, 404],
        }),
      },
      '/api/companies/{id}/blocks': {
        get: op('Companies', 'List blocked lecturers', {
          params: [ID_PARAM],
          ok: ok200('Block list'),
          errs: [401, 403],
        }),
        post: op('Companies', 'Block lecturer for company', {
          params: [ID_PARAM],
          req: body({ lecturerId: S, reason: S }, { required: ['lecturerId'] }),
          ok: ok201('Blocked'),
          errs: [400, 401, 403, 404],
        }),
      },
      '/api/companies/{id}/blocks/{lecturerId}': {
        delete: op('Companies', 'Unblock lecturer for company', {
          params: [ID_PARAM, q('lecturerId', S, true, 'path')],
          ok: ok200('Unblocked'),
          errs: [401, 403],
        }),
      },
      '/api/lecturers': {
        get: op('Lecturers', 'List lecturers (payout stripped for company)', {
          ok: ok200('Lecturers'),
          errs: [401],
        }),
      },
      '/api/lecturers/{id}': {
        get: op('Lecturers', 'Get lecturer detail, files, and ratings', {
          params: [ID_PARAM],
          ok: ok200('Lecturer detail'),
          errs: [401, 403, 404],
        }),
        put: op('Lecturers', 'Update lecturer profile and booking approval (management)', {
          params: [ID_PARAM],
          req: body({
            name: S,
            headline: S,
            bio: S,
            qualificationsText: S,
            skills: { type: 'array', items: S },
            phone: S,
            city: S,
            website: S,
            canBookCourses: B,
          }),
          ok: ok200('Updated lecturer'),
          errs: [400, 401, 403, 404],
        }),
      },
      '/api/lecturers/{id}/payout': {
        put: op('Lecturers', 'Update lecturer payout rule and booking approval (management)', {
          params: [ID_PARAM],
          req: body(
            { payoutMode: E(oa.PAYOUT_MODES), payoutValue: intRange(0), canBookCourses: B },
            { required: ['payoutMode', 'payoutValue'] },
          ),
          ok: ok200('Updated payout'),
          errs: [400, 401, 403, 404],
        }),
      },
      '/api/courses': {
        get: op('Courses', 'List role-scoped courses', {
          params: [
            q('status', E(oa.COURSE_STATUSES)),
            q('companyId', S),
            q('lecturerId', S),
            q('timeline', E(['current', 'upcoming', 'past'])),
            q('scope', E(['all', 'job_board', 'mine'])),
            q('search', S),
            q('fromDate', DATE),
            q('toDate', DATE),
          ],
          ok: ok200('Courses', arrOf('CourseDto')),
          errs: [401],
        }),
        post: op('Courses', 'Create course (management or company)', {
          req: oa.courseCreateReq,
          ok: ok201('Created course', ref('CourseDto')),
          errs: [400, 401, 403, 409],
        }),
      },
      '/api/courses/{id}': {
        get: op('Courses', 'Get single role-scoped course', {
          params: [ID_PARAM],
          ok: ok200('Course', ref('CourseDto')),
          errs: [401, 403, 404],
        }),
        put: op('Courses', 'Update course or bulk publish draft courses (id="bulk")', {
          params: [ID_PARAM],
          req: body({ ids: { type: 'array', items: S, minItems: 1 } }, { optional: true }),
          ok: ok200('Updated course or bulk publish summary', {
            oneOf: [ref('CourseDto'), obj({ published: I, courses: arrOf('CourseDto') })],
          }),
          errs: [400, 401, 403, 404, 409],
        }),
        delete: op(
          'Courses',
          'Delete course or bulk delete courses (id="bulk", >= 7d notice for company)',
          {
            params: [ID_PARAM],
            req: body({ ids: { type: 'array', items: S, minItems: 1 } }, { optional: true }),
            ok: ok200('Deleted'),
            errs: [400, 401, 403, 404, 409],
          },
        ),
      },
      '/api/courses/{id}/claim': {
        post: op('Courses', 'Claim published course (approved lecturer)', {
          params: [ID_PARAM],
          req: body(
            { confirmTerms: { type: 'boolean', const: true } },
            { required: ['confirmTerms'] },
          ),
          ok: ok200('Assigned course', ref('CourseDto')),
          errs: [400, 401, 403, 404, 409],
        }),
      },
      '/api/courses/{id}/cancel': {
        post: op('Courses', 'Cancel assigned course (>= 14d notice)', {
          params: [ID_PARAM],
          req: body({ reason: S }, { optional: true }),
          ok: ok200('Re-published course', ref('CourseDto')),
          errs: [401, 403, 404, 409],
        }),
      },
      '/api/courses/{id}/complete': {
        post: op('Courses', 'Mark assigned course completed', {
          params: [ID_PARAM],
          ok: ok200('Completed course', ref('CourseDto')),
          errs: [401, 403, 404, 409],
        }),
      },
      '/api/courses/{id}/reject-lecturer': {
        post: op('Courses', 'Unassign and optionally block lecturer', {
          params: [ID_PARAM],
          req: body({ reason: S, blockLecturer: B }),
          ok: ok200('Re-published course', ref('CourseDto')),
          errs: [401, 403, 404, 409],
        }),
      },
      '/api/courses/{id}/save-template': {
        post: op('Courses', 'Save course as template', {
          params: [ID_PARAM],
          ok: ok201('Created template'),
          errs: [401, 403, 404],
        }),
      },
      '/api/labels': {
        get: op('Labels', 'List visible course topic labels', {
          operationId: 'listLabels',
          ok: ok200('Course labels', arrOf('CourseLabelDto')),
          errs: [401],
        }),
        post: op('Labels', 'Create course topic label (management or company)', {
          operationId: 'createLabel',
          req: body(
            { name: str(1, 60), tone: E(oa.LUMINOVIA_TONES), companyId: NS },
            { required: ['name'] },
          ),
          ok: ok201('Created label', ref('CourseLabelDto')),
          errs: [400, 401, 403, 409],
        }),
      },
      '/api/labels/{id}': {
        delete: op('Labels', 'Delete course topic label (management or owning company)', {
          operationId: 'deleteLabel',
          params: [ID_PARAM],
          ok: ok200('Deleted label', deletedIdSchema),
          errs: [401, 403, 404],
        }),
      },
      '/api/templates': {
        get: op('Templates', 'List course templates', {
          ok: ok200('Templates'),
          errs: [401, 403],
        }),
        post: op('Templates', 'Create course template', {
          req: body({}),
          ok: ok201('Created template'),
          errs: [400, 401, 403],
        }),
      },
      '/api/templates/{id}': {
        put: op('Templates', 'Update course template', {
          params: [ID_PARAM],
          req: body({}),
          ok: ok200('Updated template'),
          errs: [400, 401, 403, 404],
        }),
        delete: op('Templates', 'Delete course template', {
          params: [ID_PARAM],
          ok: ok200('Deleted'),
          errs: [401, 403, 404],
        }),
      },
      '/api/templates/{id}/publish': {
        post: op('Templates', 'Publish course from template', {
          params: [ID_PARAM],
          req: body(
            {
              status: E(['draft', 'published', 'assigned']),
              lecturerId: NS,
              sessions: { ...arrOf('CourseSession'), minItems: 1 },
            },
            { required: ['sessions'] },
          ),
          ok: ok201('Published course', ref('CourseDto')),
          errs: [400, 401, 403, 404, 409],
        }),
      },
      '/api/calendar/events': {
        get: op('Calendar', 'List personal calendar events for the current user', {
          operationId: 'listCalendarEvents',
          params: [q('from', DATE), q('to', DATE), q('fromDate', DATE), q('toDate', DATE)],
          ok: ok200('Personal calendar events', arrOf('CalendarEventDto')),
          errs: [400, 401],
        }),
        post: op('Calendar', 'Create personal calendar event', {
          operationId: 'createCalendarEvent',
          req: body(
            {
              title: str(1, 160),
              description: { type: 'string', maxLength: 2000 },
              startDate: DATE,
              endDate: DATE,
              startTime: S,
              endTime: S,
              tone: E(oa.LUMINOVIA_TONES),
            },
            { required: ['title', 'startDate', 'endDate'] },
          ),
          ok: ok201('Created calendar event', ref('CalendarEventDto')),
          errs: [400, 401],
        }),
      },
      '/api/calendar/events/{id}': {
        put: op('Calendar', 'Update own personal calendar event', {
          operationId: 'updateCalendarEvent',
          params: [ID_PARAM],
          req: body({
            title: str(1, 160),
            description: { type: 'string', maxLength: 2000 },
            startDate: DATE,
            endDate: DATE,
            startTime: S,
            endTime: S,
            tone: E(oa.LUMINOVIA_TONES),
          }),
          ok: ok200('Updated calendar event', ref('CalendarEventDto')),
          errs: [400, 401, 403, 404],
        }),
        delete: op('Calendar', 'Delete personal calendar event (owner or admin)', {
          operationId: 'deleteCalendarEvent',
          params: [ID_PARAM],
          ok: ok200('Deleted calendar event', deletedIdSchema),
          errs: [401, 403, 404],
        }),
      },
      '/api/calendar/ics': {
        get: op('Calendar', 'Download ICS feed (cookie or ?token=)', {
          auth: [{ sessionCookie: [] }, { icsTokenQuery: [] }],
          params: [q('token', S)],
          ok: ok200('iCalendar feed'),
          errs: [401],
        }),
      },
      '/api/calendar/ics-token': {
        post: op('Calendar', 'Rotate ICS feed token', {
          ok: ok200('New token', obj({ icsToken: S })),
          errs: [401],
        }),
      },
      '/api/files': {
        get: op('Files', 'List visible files', {
          params: [
            q('category', E(oa.FILE_CATEGORIES)),
            q('courseId', S),
            q('sameCourseForId', S),
            q('ownerUserId', S),
          ],
          ok: ok200('Files', arrOf('FileDto')),
          errs: [401, 403, 404],
        }),
      },
      '/api/files/upload': {
        post: op('Files', 'Upload CV, qualification, invoice, avatar, or material', {
          req: fileUploadReq,
          ok: ok201('Uploaded file', ref('FileDto')),
          errs: [400, 401, 403],
        }),
      },
      '/api/files/{id}': {
        get: op('Files', 'Download or inline-preview file', {
          params: [ID_PARAM, q('inline', E(['0', '1', 'true', 'false']))],
          ok: ok200('Binary content'),
          errs: [401, 403, 404],
        }),
        patch: op('Files', 'Update file label, category, or courseId', {
          params: [ID_PARAM],
          req: body({
            label: { type: 'string', maxLength: 160 },
            category: E(oa.EDITABLE_FILE_CATEGORIES),
            courseId: NS,
          }),
          ok: ok200('Updated file', ref('FileDto')),
          errs: [400, 401, 403, 404],
        }),
        delete: op('Files', 'Delete file', {
          params: [ID_PARAM],
          ok: ok200('Deleted'),
          errs: [401, 403, 404],
        }),
      },
      '/api/finance/summary': {
        get: op('Finance', 'Role-scoped finance KPIs and series', {
          params: [q('year', intRange(2020, 2100))],
          ok: ok200('Finance summary'),
          errs: [401],
        }),
      },
      '/api/invoices': {
        get: op('Invoices', 'List lecturer invoices (company forbidden)', {
          ok: ok200('Invoices', arrOf('InvoiceDto')),
          errs: [401, 403],
        }),
        post: op('Invoices', 'Submit lecturer invoice (1 invoice per course)', {
          req: body(
            {
              invoiceNumber: S,
              courseId: NS,
              fileId: NS,
              amountCents: intRange(1),
              dueDate: NDATE,
              notes: S,
            },
            { required: ['invoiceNumber', 'amountCents'] },
          ),
          ok: ok201('Created invoice', ref('InvoiceDto')),
          errs: [400, 401, 403, 409],
        }),
      },
      '/api/invoices/{id}': {
        put: op('Invoices', 'Update invoice fields (management)', {
          params: [ID_PARAM],
          req: body({
            invoiceNumber: str(1, 80),
            amountCents: intRange(1, 500_000_000),
            courseId: NS,
            dueDate: NDATE,
            status: E(oa.INVOICE_STATUSES),
            notes: { type: 'string', maxLength: 1000 },
          }),
          ok: ok200('Updated invoice', ref('InvoiceDto')),
          errs: [400, 401, 403, 404, 409],
        }),
        delete: op('Invoices', 'Delete invoice and unreferenced PDF (admin)', {
          params: [ID_PARAM],
          ok: ok200('Deleted'),
          errs: [401, 403, 404],
        }),
      },
      '/api/invoices/{id}/pay': {
        post: op('Invoices', 'Mark invoice as paid (management)', {
          params: [ID_PARAM],
          req: body({ notes: S }, { optional: true }),
          ok: ok200('Paid invoice', ref('InvoiceDto')),
          errs: [401, 403, 404],
        }),
      },
      '/api/invoices/{id}/status': {
        patch: op('Invoices', 'Update invoice status (management)', {
          params: [ID_PARAM],
          req: body({ status: E(oa.INVOICE_STATUSES), notes: S }, { required: ['status'] }),
          ok: ok200('Updated invoice', ref('InvoiceDto')),
          errs: [400, 401, 403, 404],
        }),
      },
      '/api/ratings': {
        get: op('Ratings', 'List ratings (cross-tenant redaction)', {
          params: [q('lecturerId', S)],
          ok: ok200('Ratings', arrOf('RatingDto')),
          errs: [401],
        }),
        post: op('Ratings', 'Create lecturer rating (management or company)', {
          req: body(
            { lecturerId: S, courseId: NS, stars: intRange(1, 5), comment: S },
            { required: ['lecturerId', 'stars', 'comment'] },
          ),
          ok: ok201('Created rating', ref('RatingDto')),
          errs: [400, 401, 403],
        }),
      },
      '/api/ratings/{id}': {
        put: op('Ratings', 'Update rating (management or owning company)', {
          params: [ID_PARAM],
          req: body(
            { stars: intRange(1, 5), comment: str(1, 2000) },
            { required: ['stars', 'comment'] },
          ),
          ok: ok200('Updated rating', ref('RatingDto')),
          errs: [400, 401, 403, 404],
        }),
        delete: op('Ratings', 'Delete rating (admin or owning company)', {
          params: [ID_PARAM],
          ok: ok200('Deleted'),
          errs: [401, 403, 404],
        }),
      },
      '/api/support/tickets': {
        get: op('Support', 'List visible support tickets', {
          ok: ok200('Tickets', arrOf('SupportTicketDto')),
          errs: [401],
        }),
        post: op('Support', 'Create support ticket', {
          req: body(
            {
              subject: S,
              category: E(oa.TICKET_CATEGORIES),
              priority: E(oa.TICKET_PRIORITIES),
              body: S,
            },
            { required: ['subject', 'body'] },
          ),
          ok: ok201('Created ticket', ref('SupportTicketDto')),
          errs: [400, 401],
        }),
      },
      '/api/support/tickets/{id}': {
        get: op('Support', 'Get ticket with message thread', {
          params: [ID_PARAM],
          ok: ok200('Ticket detail', ref('SupportTicketDto')),
          errs: [401, 403, 404],
        }),
        patch: op('Support', 'Update ticket status, assignee, subject, category, or priority', {
          params: [ID_PARAM],
          req: body({
            status: E(oa.TICKET_STATUSES),
            subject: str(3, 200),
            category: E(oa.TICKET_CATEGORIES),
            priority: E(oa.TICKET_PRIORITIES),
            assignedToUserId: NS,
          }),
          ok: ok200('Updated ticket', ref('SupportTicketDto')),
          errs: [400, 401, 403, 404],
        }),
        delete: op('Support', 'Cascading delete ticket (admin)', {
          params: [ID_PARAM],
          ok: ok200('Deleted'),
          errs: [401, 403, 404],
        }),
      },
      '/api/support/tickets/{id}/messages': {
        post: op('Support', 'Reply to support ticket', {
          params: [ID_PARAM],
          req: body({ body: S }, { required: ['body'] }),
          ok: ok201('Updated ticket'),
          errs: [400, 401, 403, 404],
        }),
      },
      '/api/support/tickets/{id}/messages/{messageId}': {
        delete: op('Support', 'Delete ticket message (admin)', {
          params: [ID_PARAM, q('messageId', S, true, 'path')],
          ok: ok200('Updated ticket', ref('SupportTicketDto')),
          errs: [401, 403, 404],
        }),
      },
      '/api/wiki': {
        get: op('Wiki', 'List bilingual wiki articles', {
          params: [q('category', E(oa.WIKI_CATEGORIES))],
          ok: ok200('Wiki articles', arrOf('WikiArticleDto')),
          errs: [401],
        }),
        post: op('Wiki', 'Create or upsert wiki article (management)', {
          req: oa.wikiUpsertReq,
          ok: ok201('Upserted article', ref('WikiArticleDto')),
          errs: [400, 401, 403],
        }),
      },
      '/api/wiki/{id}': {
        put: op('Wiki', 'Update wiki article (management)', {
          params: [ID_PARAM],
          req: body({}),
          ok: ok200('Updated article', ref('WikiArticleDto')),
          errs: [400, 401, 403, 404],
        }),
        delete: op('Wiki', 'Delete wiki article (admin)', {
          params: [ID_PARAM],
          ok: ok200('Deleted'),
          errs: [401, 403, 404],
        }),
      },
      '/api/export/{entity}': {
        get: op('Import / Export', 'Export luminovia.v1 JSON or ZIP', {
          params: [
            q('entity', E(oa.EXPORT_ENTITIES), true, 'path'),
            q('format', E(['json', 'zip'])),
            q('ids', S),
          ],
          ok: ok200('JSON envelope or ZIP archive'),
          errs: [400, 401, 403],
        }),
      },
      '/api/import/parse': {
        post: op('Import / Export', 'Parse and validate luminovia.v1 course ZIP/JSON', {
          req: importParseReq,
          ok: ok200('Candidates and parse errors'),
          errs: [400, 401, 403],
        }),
      },
      '/api/import/execute': {
        post: op('Import / Export', 'Execute course/template imports', {
          req: body(
            {
              globalTargetMode: E(oa.IMPORT_TARGET_MODES),
              globalCompanyId: NS,
              globalLecturerId: NS,
              items: { type: 'array', items: { type: 'object' }, minItems: 1 },
            },
            { required: ['items'] },
          ),
          ok: ok201('Import result'),
          errs: [400, 401, 403, 409],
        }),
      },
      '/api/import/entity': {
        post: op('Import / Export', 'Import universal luminovia.v1 JSON envelope', {
          req: importEntityReq,
          ok: ok201(
            'Imported counts',
            obj({
              entity: E(oa.UNIVERSAL_IMPORT_ENTITIES),
              importedCount: I,
              details: { type: 'object', additionalProperties: I },
            }),
          ),
          errs: [400, 401, 403],
        }),
      },
      '/api/import/sample-zip': {
        get: op('Import / Export', 'Download 3-course sample ZIP', {
          ok: ok200('luminovia-sample-courses.zip'),
          errs: [401],
        }),
      },
      '/api/admin/settings': {
        get: op('Admin', 'Get platform settings (password masked)', {
          ok: ok200('Settings DTO', ref('SystemSettingsDto')),
          errs: [401, 403],
        }),
        put: op('Admin', 'Update SMTP, platform share, and onboarding settings (admin)', {
          req: body({
            smtpHost: { type: 'string', maxLength: 255 },
            smtpPort: intRange(1, 65535),
            smtpSecure: B,
            smtpUser: { type: 'string', maxLength: 255 },
            smtpPass: { type: 'string', maxLength: 500 },
            clearSmtpPass: B,
            smtpFrom: { type: 'string', maxLength: 255 },
            defaultLocale: E(['de', 'en']),
            defaultColorMode: E(['light', 'dark', 'system']),
            defaultOnboardingPassword: { type: 'string', maxLength: 200 },
            defaultPlatformShareBps: intRange(0, 10000),
          }),
          ok: ok200('Updated settings', ref('SystemSettingsDto')),
          errs: [400, 401, 403],
        }),
      },
      '/api/admin/settings/smtp-test': {
        post: op('Admin', 'Verify SMTP and send test email (admin)', {
          req: body({ to: EM }, { required: ['to'] }),
          ok: ok200('SMTP test result', obj({ ok: B, to: EM, message: S })),
          errs: [400, 401, 403, 502],
        }),
      },
      '/api/admin/dataset/reset': {
        post: op('Admin', 'Reset dataset ("RESET LUMINOVIA", keeps admin)', {
          req: body(
            {
              confirmation: { type: 'string', const: 'RESET LUMINOVIA' },
              keepWiki: B,
              keepSettings: B,
            },
            { required: ['confirmation'] },
          ),
          ok: ok200('Reset summary', obj({ reset: B, deletedFiles: I })),
          errs: [400, 401, 403],
        }),
      },
      '/api/admin/logs': {
        get: op('Admin', 'List audit logs and outbox jobs (management)', {
          params: [q('limit', intRange(1, 1000))],
          ok: ok200('Logs and jobs'),
          errs: [401, 403],
        }),
      },
      '/api/admin/jobs-flush': {
        post: op('Admin', 'Flush due outbox jobs (management)', {
          ok: ok200('Flush summary'),
          errs: [401, 403],
        }),
      },
      '/api/admin/jobs/{id}/retry': {
        post: op('Admin', 'Retry outbox job immediately (management)', {
          params: [ID_PARAM],
          ok: ok200('Re-queued job', ref('JobDto')),
          errs: [401, 403, 404],
        }),
      },
      '/api/admin/jobs/{id}': {
        delete: op('Admin', 'Delete outbox job (admin)', {
          params: [ID_PARAM],
          ok: ok200('Deleted', deletedIdSchema),
          errs: [401, 403, 404],
        }),
      },
      '/api/notifications': {
        get: op('Notifications', 'List in-app notifications for the current user', {
          params: [
            q('unreadOnly', E(['true', 'false', '1', '0'])),
            q('category', E(oa.NOTIFICATION_CATEGORIES)),
            q('limit', intRange(1, 100)),
          ],
          ok: ok200(
            'Notification list and unread count',
            obj({ items: arrOf('NotificationDto'), unreadCount: I }),
          ),
          errs: [400, 401],
        }),
      },
      '/api/notifications/read-all': {
        post: op('Notifications', 'Mark all notifications as read for the current user', {
          ok: ok200('Update summary', obj({ updated: I })),
          errs: [401],
        }),
      },
      '/api/notifications/{id}': {
        patch: op('Notifications', 'Toggle read/unread state of a notification', {
          params: [ID_PARAM],
          req: body({ isRead: B }),
          ok: ok200('Updated notification', ref('NotificationDto')),
          errs: [400, 401, 404],
        }),
        delete: op(
          'Notifications',
          'Delete a single notification or clear all read notifications (id=clear-read)',
          {
            params: [ID_PARAM],
            ok: ok200('Deletion summary', {
              oneOf: [deletedIdSchema, obj({ deleted: I })],
            }),
            errs: [401, 404],
          },
        ),
      },
      '/api/change-requests': {
        get: op('Courses', 'List pending company change requests (change-requests.json)', {
          ok: ok200('Pending change requests', arrOf('ChangeRequestDto')),
          errs: [401],
        }),
        post: op('Courses', 'Submit a company change request for Management approval', {
          req: oa.refBody('CreateChangeRequestInput'),
          ok: ok201('Created change request', ref('ChangeRequestDto')),
          errs: [400, 401, 403, 404, 409],
        }),
      },
      '/api/change-requests/{id}/resolve': {
        post: op('Courses', 'Approve or reject a pending change request (management)', {
          params: [ID_PARAM],
          req: oa.refBody('ResolveChangeRequestInput'),
          ok: ok200(
            'Resolved and removed from pending queue',
            obj({
              resolved: B,
              id: S,
              decision: E(['approve', 'reject']),
              requestType: S,
            }),
          ),
          errs: [400, 401, 403, 404],
        }),
      },
      '/api/change-requests/{id}': {
        delete: op('Courses', 'Withdraw or dismiss a pending change request', {
          params: [ID_PARAM],
          ok: ok200('Deleted', deletedIdSchema),
          errs: [401, 403, 404],
        }),
      },
    },
  }
}
