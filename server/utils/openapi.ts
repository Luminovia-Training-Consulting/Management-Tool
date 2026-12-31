import {
  ACCESS_TYPES,
  COURSE_PAYOUT_MODES,
  COURSE_STATUSES,
  FILE_CATEGORIES,
  LUMINOVIA_TONES,
  PAYOUT_MODES,
  USER_ROLES,
} from '../../shared/schemas/common'
import { INVOICE_STATUSES } from '../../shared/schemas/finance'
import {
  EXPORT_ENTITIES,
  IMPORT_EXPORT_SCHEMA_VERSION,
  IMPORT_TARGET_MODES,
  UNIVERSAL_IMPORT_ENTITIES,
} from '../../shared/schemas/import-export'
import {
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  WIKI_CATEGORIES,
} from '../../shared/schemas/support'

type JsonObj = Record<string, unknown>

const SESSION_SECURITY = [{ sessionCookie: [] }]
const JSON_CONTENT = (schema: JsonObj) => ({ 'application/json': { schema } })
const ID_PARAM = { name: 'id', in: 'path', required: true, schema: { type: 'string' } }
const ref = (name: string): JsonObj => ({ $ref: `#/components/schemas/${name}` })
const arrOf = (name: string): JsonObj => ({ type: 'array', items: ref(name) })
const err = (description: string) => ({ description, content: JSON_CONTENT(ref('ApiError')) })

const ERR = {
  400: err('Validation or bad request error'),
  401: err('Authentication required'),
  403: err('Insufficient role or tenant permissions'),
  404: err('Resource not found'),
  409: err('Domain state conflict (e.g., overlap, deadline, or uniqueness violation)'),
} as const

type ErrCode = keyof typeof ERR

function q(name: string, schema: JsonObj, required = false, inLoc: 'query' | 'path' = 'query') {
  return { name, in: inLoc, ...(required ? { required: true } : {}), schema }
}

function body(
  properties: JsonObj,
  opts: { required?: string[]; optional?: boolean } = {},
): JsonObj {
  return {
    required: !opts.optional,
    content: JSON_CONTENT({
      type: 'object',
      properties,
      ...(opts.required ? { required: opts.required } : {}),
    }),
  }
}

function op(
  tag: string,
  summary: string,
  opts: {
    auth?: boolean | JsonObj[]
    params?: JsonObj[]
    req?: JsonObj
    ok?: [string, string, JsonObj?]
    errs?: ErrCode[]
  } = {},
): JsonObj {
  const [okCode = '200', okDesc = 'Success', okSchema] = opts.ok ?? ['200', 'Success']
  const responses: JsonObj = {
    [okCode]: okSchema
      ? { description: okDesc, content: JSON_CONTENT(okSchema) }
      : { description: okDesc },
  }
  for (const code of opts.errs ?? []) {
    responses[String(code)] = ERR[code]
  }
  const security =
    opts.auth === false ? undefined : Array.isArray(opts.auth) ? opts.auth : SESSION_SECURITY
  return {
    tags: [tag],
    summary,
    ...(security ? { security } : {}),
    ...(opts.params ? { parameters: opts.params } : {}),
    ...(opts.req ? { requestBody: opts.req } : {}),
    responses,
  }
}

const multipartFile = {
  required: true,
  content: {
    'multipart/form-data': {
      schema: {
        type: 'object',
        properties: { file: { type: 'string', format: 'binary' } },
        required: ['file'],
      },
    },
  },
}

const statusPatchBody = body({ isActive: { type: 'boolean' } }, { required: ['isActive'] })

export function buildOpenApiSpec(): JsonObj {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Luminovia Management Tool API',
      version: '1.1.0',
      description:
        'Role-aware REST API for the Luminovia Training & Consulting course, lecturer, materials, finance, support, wiki, and luminovia.v1 import/export platform. All monetary values are integer cents; calendar dates use YYYY-MM-DD in Europe/Berlin; timestamps use UTC ISO-8601.',
    },
    servers: [{ url: '/', description: 'Current Luminovia server origin' }],
    tags: [
      { name: 'System', description: 'Health check and OpenAPI specification' },
      { name: 'Auth', description: 'Session login and logout' },
      { name: 'Profile', description: 'Current authenticated user profile, bio, and avatar' },
      { name: 'Users', description: 'Admin user management, locking, and cascading delete' },
      { name: 'Companies', description: 'Client companies, locks, deletes, and lecturer blocks' },
      { name: 'Lecturers', description: 'Lecturer directory, profiles, and payout rules' },
      {
        name: 'Courses',
        description: 'Course lifecycle, job board claiming, completion, and templates',
      },
      { name: 'Templates', description: 'Reusable course templates' },
      { name: 'Calendar', description: 'iCalendar (ICS) feed and token rotation' },
      {
        name: 'Files',
        description: 'CV, qualification, invoice, avatar, and shared course script files',
      },
      { name: 'Finance', description: 'Role-scoped financial KPI summaries' },
      { name: 'Invoices', description: 'Lecturer payout invoice submission and settlement' },
      { name: 'Ratings', description: 'Lecturer ratings with cross-tenant redaction on profiles' },
      { name: 'Support', description: 'Support tickets and threaded messages' },
      { name: 'Wiki', description: 'Bilingual knowledge base articles (DE/EN)' },
      { name: 'Import / Export', description: 'luminovia.v1 JSON and ZIP import/export endpoints' },
      { name: 'Admin', description: 'Audit logs and asynchronous outbox job flushing' },
    ],
    components: {
      securitySchemes: {
        sessionCookie: {
          type: 'apiKey',
          in: 'cookie',
          name: 'nuxt-session',
          description: 'Encrypted nuxt-auth-utils session cookie issued by POST /api/auth/login.',
        },
        icsTokenQuery: {
          type: 'apiKey',
          in: 'query',
          name: 'token',
          description: 'Per-user ICS calendar feed token rotated via POST /api/calendar/ics-token.',
        },
      },
      schemas: {
        ApiError: {
          type: 'object',
          properties: {
            statusCode: { type: 'integer' },
            statusMessage: { type: 'string' },
            data: { type: 'object', additionalProperties: true },
          },
          required: ['statusCode', 'statusMessage'],
        },
        CourseSession: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            courseId: { type: 'string' },
            startDate: { type: 'string', format: 'date', example: '2027-06-08' },
            endDate: { type: 'string', format: 'date', example: '2027-06-09' },
            startTime: { type: 'string', example: '09:00' },
            endTime: { type: 'string', example: '16:30' },
            label: { type: 'string' },
            sortOrder: { type: 'integer' },
          },
          required: ['startDate', 'endDate'],
        },
        CourseDto: {
          type: 'object',
          description:
            'Role-scoped course representation. Company omits lecturer fee/payout/margin/internalNotes. Lecturer omits companyPriceCents/marginCents/payout rule/internalNotes.',
          properties: {
            id: { type: 'string' },
            courseCode: { type: 'string' },
            companyId: { type: 'string' },
            companyName: { type: 'string' },
            companyCode: { type: 'string' },
            companyTone: { type: 'string', enum: [...LUMINOVIA_TONES] },
            lecturerId: { type: ['string', 'null'] },
            lecturerName: { type: ['string', 'null'] },
            templateId: { type: ['string', 'null'] },
            title: { type: 'string' },
            description: { type: 'string' },
            status: { type: 'string', enum: [...COURSE_STATUSES] },
            requiresExam: { type: 'boolean' },
            requiresCertification: { type: 'boolean' },
            accessType: { type: 'string', enum: [...ACCESS_TYPES] },
            credentialsProvided: { type: 'boolean' },
            meetingLink: { type: ['string', 'null'] },
            firstStartDate: { type: 'string', format: 'date' },
            lastEndDate: { type: 'string', format: 'date' },
            totalDays: { type: 'integer' },
            termsConfirmedAt: { type: ['string', 'null'], format: 'date-time' },
            reminderSentAt: { type: ['string', 'null'], format: 'date-time' },
            timeline: { type: 'string', enum: ['current', 'upcoming', 'past'] },
            sessions: arrOf('CourseSession'),
            companyPriceCents: { type: 'integer' },
            lecturerPayoutMode: { type: 'string', enum: [...COURSE_PAYOUT_MODES] },
            lecturerPayoutValue: { type: ['integer', 'null'] },
            lecturerFeeCents: { type: 'integer' },
            marginCents: { type: 'integer' },
            internalNotes: { type: 'string' },
            isOpenJob: { type: 'boolean' },
            hasConflict: { type: 'boolean' },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' },
          },
          required: ['id', 'courseCode', 'companyId', 'title', 'status', 'sessions'],
        },
        CompanyDto: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            code: { type: 'string' },
            name: { type: 'string' },
            labelTone: { type: 'string', enum: [...LUMINOVIA_TONES] },
            contactPerson: { type: 'string' },
            contactEmail: { type: 'string', format: 'email' },
            phone: { type: 'string' },
            website: { type: ['string', 'null'] },
            address: { type: ['string', 'null'] },
            description: { type: 'string' },
            logoFileId: { type: ['string', 'null'] },
            isActive: { type: 'boolean' },
            defaultHasCredentials: { type: 'boolean' },
            courseCount: { type: 'integer' },
            blockedLecturerIds: { type: 'array', items: { type: 'string' } },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' },
          },
        },
        FileDto: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            ownerUserId: { type: 'string' },
            ownerName: { type: 'string' },
            courseId: { type: ['string', 'null'] },
            courseCode: { type: ['string', 'null'] },
            courseTitle: { type: ['string', 'null'] },
            companyId: { type: ['string', 'null'] },
            companyName: { type: ['string', 'null'] },
            category: { type: 'string', enum: [...FILE_CATEGORIES] },
            label: { type: 'string' },
            originalName: { type: 'string' },
            mimeType: { type: 'string' },
            sizeBytes: { type: 'integer' },
            canDelete: { type: 'boolean' },
            createdAt: { type: 'string', format: 'date-time' },
          },
        },
        InvoiceDto: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            invoiceNumber: { type: 'string' },
            lecturerId: { type: 'string' },
            lecturerName: { type: 'string' },
            lecturerEmail: { type: 'string' },
            courseId: { type: ['string', 'null'] },
            fileId: { type: ['string', 'null'] },
            amountCents: { type: 'integer', minimum: 1 },
            status: { type: 'string', enum: [...INVOICE_STATUSES] },
            notes: { type: 'string' },
            paidAt: { type: ['string', 'null'], format: 'date-time' },
            paidByUserId: { type: ['string', 'null'] },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' },
          },
        },
        RatingDto: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            lecturerId: { type: 'string' },
            lecturerName: { type: 'string' },
            companyId: { type: ['string', 'null'] },
            companyName: { type: ['string', 'null'] },
            courseId: { type: ['string', 'null'] },
            courseCode: { type: ['string', 'null'] },
            authorUserId: { type: ['string', 'null'] },
            authorName: { type: 'string' },
            stars: { type: 'integer', minimum: 1, maximum: 5 },
            comment: { type: 'string' },
            createdAt: { type: 'string', format: 'date-time' },
          },
        },
        SupportTicketDto: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            ticketCode: { type: 'string' },
            authorUserId: { type: 'string' },
            subject: { type: 'string' },
            category: { type: 'string', enum: [...TICKET_CATEGORIES] },
            priority: { type: 'string', enum: [...TICKET_PRIORITIES] },
            status: { type: 'string', enum: [...TICKET_STATUSES] },
            messageCount: { type: 'integer' },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' },
          },
        },
        WikiArticleDto: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            slug: { type: 'string' },
            category: { type: 'string', enum: [...WIKI_CATEGORIES] },
            tone: { type: 'string', enum: [...LUMINOVIA_TONES] },
            titleDe: { type: 'string' },
            titleEn: { type: 'string' },
            summaryDe: { type: 'string' },
            summaryEn: { type: 'string' },
            bodyDe: { type: 'string' },
            bodyEn: { type: 'string' },
            sortOrder: { type: 'integer' },
            updatedAt: { type: 'string', format: 'date-time' },
          },
        },
        UniversalImportEnvelope: {
          type: 'object',
          properties: {
            schemaVersion: { type: 'string', const: IMPORT_EXPORT_SCHEMA_VERSION },
            entity: { type: 'string', enum: [...UNIVERSAL_IMPORT_ENTITIES] },
            exportedAt: { type: 'string', format: 'date-time' },
            items: { type: 'array', items: {} },
            data: {},
          },
          required: ['entity'],
        },
      },
    },
    paths: {
      '/api/health': {
        get: op('System', 'Check SQLite WAL/FK health and server timestamp', {
          auth: false,
          ok: [
            '200',
            'Healthy status response',
            {
              type: 'object',
              properties: {
                ok: { type: 'boolean' },
                database: {
                  type: 'object',
                  properties: {
                    journalMode: { type: 'string' },
                    foreignKeys: { type: 'integer' },
                    sqliteVersion: { type: 'string' },
                  },
                },
                timezone: { type: 'string', const: 'Europe/Berlin' },
                timestamp: { type: 'string', format: 'date-time' },
              },
            },
          ],
        }),
      },
      '/api/openapi.json': {
        get: op('System', 'Retrieve OpenAPI 3.1.0 specification', {
          auth: false,
          ok: ['200', 'OpenAPI 3.1.0 JSON document', { type: 'object' }],
        }),
      },
      '/api/auth/login': {
        post: op('Auth', 'Authenticate with email and password and issue session cookie', {
          auth: false,
          req: body(
            { email: { type: 'string', format: 'email' }, password: { type: 'string' } },
            { required: ['email', 'password'] },
          ),
          ok: ['200', 'Authenticated user session'],
          errs: [400, 401, 403],
        }),
      },
      '/api/auth/logout': {
        post: op('Auth', 'Clear the current user session cookie', {
          auth: false,
          ok: ['200', 'Logged out'],
        }),
      },
      '/api/profile': {
        get: op(
          'Profile',
          'Get authenticated user profile, bio, avatar, and own non-avatar files',
          {
            ok: ['200', 'Current user profile payload'],
            errs: [401],
          },
        ),
        put: op('Profile', 'Update authenticated user profile (admin, lecturer, or company)', {
          req: body({
            name: { type: 'string' },
            bio: { type: 'string' },
            userName: { type: 'string' },
            userBio: { type: 'string' },
            headline: { type: 'string' },
            qualificationsText: { type: 'string' },
            skills: { type: 'array', items: { type: 'string' } },
            phone: { type: 'string' },
            city: { type: 'string' },
            website: { type: 'string' },
            description: { type: 'string' },
          }),
          ok: ['200', 'Updated profile'],
          errs: [400, 401, 403],
        }),
      },
      '/api/users': {
        get: op('Users', 'List all user accounts (admin only)', {
          ok: ['200', 'Array of user DTOs'],
          errs: [401, 403],
        }),
        post: op('Users', 'Create a new admin, lecturer, or company user account (admin only)', {
          req: body(
            {
              email: { type: 'string', format: 'email' },
              name: { type: 'string' },
              role: { type: 'string', enum: [...USER_ROLES] },
              password: { type: 'string', minLength: 8 },
              companyId: { type: ['string', 'null'] },
              bio: { type: 'string' },
              headline: { type: 'string' },
              phone: { type: 'string' },
              payoutMode: { type: 'string', enum: [...PAYOUT_MODES] },
              payoutValue: { type: 'integer' },
            },
            { required: ['email', 'name', 'role', 'password'] },
          ),
          ok: ['201', 'Created user'],
          errs: [400, 401, 403, 409],
        }),
      },
      '/api/users/{id}': {
        put: op(
          'Users',
          'Update user profile, role, company assignment, or password (admin only)',
          {
            params: [ID_PARAM],
            req: body({
              email: { type: 'string', format: 'email' },
              name: { type: 'string' },
              role: { type: 'string', enum: ['admin', 'company', 'lecturer'] },
              companyId: { type: ['string', 'null'] },
              bio: { type: 'string' },
              password: { type: 'string', minLength: 8 },
            }),
            ok: ['200', 'Updated user DTO', ref('SafeUserDto')],
            errs: [400, 401, 403, 404, 409],
          },
        ),
        delete: op('Users', 'Cascadingly delete a user account and owned files (admin only)', {
          params: [ID_PARAM],
          ok: ['200', 'Deletion confirmation'],
          errs: [401, 403, 404, 409],
        }),
      },
      '/api/users/{id}/status': {
        patch: op('Users', 'Lock or unlock a user account and revoke sessions (admin only)', {
          params: [ID_PARAM],
          req: statusPatchBody,
          ok: ['200', 'Updated user status DTO'],
          errs: [400, 401, 403, 404, 409],
        }),
      },
      '/api/companies': {
        get: op('Companies', 'List companies visible to the actor role', {
          ok: ['200', 'Array of companies', arrOf('CompanyDto')],
          errs: [401],
        }),
        post: op('Companies', 'Create a client company (admin only)', {
          req: body(
            {
              code: { type: 'string' },
              name: { type: 'string' },
              labelTone: { type: 'string', enum: [...LUMINOVIA_TONES] },
              contactPerson: { type: 'string' },
              contactEmail: { type: 'string', format: 'email' },
              phone: { type: 'string' },
              website: { type: ['string', 'null'] },
              address: { type: ['string', 'null'] },
              description: { type: 'string' },
              defaultHasCredentials: { type: 'boolean' },
            },
            { required: ['code', 'name', 'contactPerson', 'contactEmail'] },
          ),
          ok: ['201', 'Created company', ref('CompanyDto')],
          errs: [400, 401, 403, 409],
        }),
      },
      '/api/companies/{id}': {
        put: op('Companies', 'Update company metadata (admin or owning company)', {
          params: [ID_PARAM],
          req: body({}),
          ok: ['200', 'Updated company', ref('CompanyDto')],
          errs: [400, 401, 403, 404, 409],
        }),
        delete: op('Companies', 'Cascadingly delete a company and dependent rows/files (admin)', {
          params: [ID_PARAM],
          ok: ['200', 'Deletion confirmation'],
          errs: [401, 403, 404],
        }),
      },
      '/api/companies/{id}/status': {
        patch: op('Companies', 'Lock or unlock a company and revoke its users sessions (admin)', {
          params: [ID_PARAM],
          req: statusPatchBody,
          ok: ['200', 'Updated company', ref('CompanyDto')],
          errs: [400, 401, 403, 404],
        }),
      },
      '/api/companies/{id}/blocks': {
        get: op('Companies', 'List blocked lecturers for a company', {
          params: [ID_PARAM],
          ok: ['200', 'Array of company lecturer block records'],
          errs: [401, 403],
        }),
        post: op('Companies', 'Block a lecturer for a company', {
          params: [ID_PARAM],
          req: body(
            { lecturerId: { type: 'string' }, reason: { type: 'string' } },
            { required: ['lecturerId'] },
          ),
          ok: ['201', 'Lecturer blocked'],
          errs: [400, 401, 403, 404],
        }),
      },
      '/api/companies/{id}/blocks/{lecturerId}': {
        delete: op('Companies', 'Remove a lecturer block for a company', {
          params: [ID_PARAM, q('lecturerId', { type: 'string' }, true, 'path')],
          ok: ['200', 'Unblock result'],
          errs: [401, 403],
        }),
      },
      '/api/lecturers': {
        get: op('Lecturers', 'List lecturers (payout fields stripped for company role)', {
          ok: ['200', 'Array of lecturers'],
          errs: [401],
        }),
      },
      '/api/lecturers/{id}': {
        get: op('Lecturers', 'Get lecturer profile detail, non-avatar files, and ratings', {
          params: [ID_PARAM],
          ok: ['200', 'Lecturer detail DTO'],
          errs: [401, 403, 404],
        }),
        put: op('Lecturers', 'Update lecturer profile fields (admin only)', {
          params: [ID_PARAM],
          req: body({
            name: { type: 'string' },
            headline: { type: 'string' },
            bio: { type: 'string' },
            qualificationsText: { type: 'string' },
            skills: { type: 'array', items: { type: 'string' } },
            phone: { type: 'string' },
            city: { type: 'string' },
            website: { type: 'string' },
          }),
          ok: ['200', 'Updated lecturer detail DTO'],
          errs: [400, 401, 403, 404],
        }),
      },
      '/api/lecturers/{id}/payout': {
        put: op('Lecturers', 'Update lecturer default payout rule (admin only)', {
          params: [ID_PARAM],
          req: body(
            {
              payoutMode: { type: 'string', enum: [...PAYOUT_MODES] },
              payoutValue: { type: 'integer', minimum: 0 },
            },
            { required: ['payoutMode', 'payoutValue'] },
          ),
          ok: ['200', 'Updated lecturer detail'],
          errs: [400, 401, 403, 404],
        }),
      },
      '/api/courses': {
        get: op('Courses', 'List courses filtered by role visibility and query params', {
          params: [
            q('status', { type: 'string', enum: [...COURSE_STATUSES] }),
            q('companyId', { type: 'string' }),
            q('lecturerId', { type: 'string' }),
            q('timeline', { type: 'string', enum: ['current', 'upcoming', 'past'] }),
            q('scope', { type: 'string', enum: ['all', 'job_board', 'mine'] }),
            q('search', { type: 'string' }),
            q('fromDate', { type: 'string', format: 'date' }),
            q('toDate', { type: 'string', format: 'date' }),
          ],
          ok: ['200', 'Role-scoped list of courses', arrOf('CourseDto')],
          errs: [401],
        }),
        post: op('Courses', 'Create a course (admin or company)', {
          req: body(
            {
              courseCode: { type: 'string' },
              companyId: { type: 'string' },
              lecturerId: { type: ['string', 'null'] },
              title: { type: 'string' },
              description: { type: 'string' },
              status: { type: 'string', enum: [...COURSE_STATUSES] },
              requiresExam: { type: 'boolean' },
              requiresCertification: { type: 'boolean' },
              accessType: { type: 'string', enum: [...ACCESS_TYPES] },
              credentialsProvided: { type: 'boolean' },
              meetingLink: { type: ['string', 'null'] },
              companyPriceCents: { type: 'integer', minimum: 0 },
              lecturerPayoutMode: { type: 'string', enum: [...COURSE_PAYOUT_MODES] },
              lecturerPayoutValue: { type: ['integer', 'null'] },
              internalNotes: { type: 'string' },
              sessions: { ...arrOf('CourseSession'), minItems: 1 },
              saveAsTemplate: { type: 'boolean' },
            },
            { required: ['title', 'description', 'sessions'] },
          ),
          ok: ['201', 'Created course', ref('CourseDto')],
          errs: [400, 401, 403, 409],
        }),
      },
      '/api/courses/{id}': {
        get: op('Courses', 'Get a single role-scoped course by ID', {
          params: [ID_PARAM],
          ok: ['200', 'Course DTO', ref('CourseDto')],
          errs: [401, 403, 404],
        }),
        put: op('Courses', 'Update a course (admin or owning company)', {
          params: [ID_PARAM],
          req: body({}),
          ok: ['200', 'Updated course', ref('CourseDto')],
          errs: [400, 401, 403, 404, 409],
        }),
        delete: op('Courses', 'Delete a course (company non-draft requires >= 7 days notice)', {
          params: [ID_PARAM],
          ok: ['200', 'Deleted confirmation'],
          errs: [401, 403, 404, 409],
        }),
      },
      '/api/courses/{id}/claim': {
        post: op('Courses', 'Claim a published course from the Job Board (lecturer only)', {
          params: [ID_PARAM],
          req: body(
            { confirmTerms: { type: 'boolean', const: true } },
            { required: ['confirmTerms'] },
          ),
          ok: ['200', 'Assigned course', ref('CourseDto')],
          errs: [400, 401, 403, 404, 409],
        }),
      },
      '/api/courses/{id}/cancel': {
        post: op('Courses', 'Cancel an assigned course (lecturer only, >= 14 days before start)', {
          params: [ID_PARAM],
          req: body({ reason: { type: 'string' } }, { optional: true }),
          ok: ['200', 'Re-published course', ref('CourseDto')],
          errs: [401, 403, 404, 409],
        }),
      },
      '/api/courses/{id}/complete': {
        post: op('Courses', 'Mark an assigned course as completed', {
          params: [ID_PARAM],
          ok: ['200', 'Completed course DTO', ref('CourseDto')],
          errs: [401, 403, 404, 409],
        }),
      },
      '/api/courses/{id}/reject-lecturer': {
        post: op('Courses', 'Unassign and optionally block the currently assigned lecturer', {
          params: [ID_PARAM],
          req: body({ reason: { type: 'string' }, blockLecturer: { type: 'boolean' } }),
          ok: ['200', 'Re-published course', ref('CourseDto')],
          errs: [401, 403, 404, 409],
        }),
      },
      '/api/courses/{id}/save-template': {
        post: op('Courses', 'Save an existing course as a reusable course template', {
          params: [ID_PARAM],
          ok: ['201', 'Created course template'],
          errs: [401, 403, 404],
        }),
      },
      '/api/templates': {
        get: op('Templates', 'List course templates (admin or company)', {
          ok: ['200', 'Array of course templates'],
          errs: [401, 403],
        }),
        post: op('Templates', 'Create a course template (admin or company)', {
          req: body({}),
          ok: ['201', 'Created template'],
          errs: [400, 401, 403],
        }),
      },
      '/api/templates/{id}': {
        put: op('Templates', 'Update a course template', {
          params: [ID_PARAM],
          req: body({}),
          ok: ['200', 'Updated template'],
          errs: [400, 401, 403, 404],
        }),
        delete: op('Templates', 'Delete a course template', {
          params: [ID_PARAM],
          ok: ['200', 'Deleted confirmation'],
          errs: [401, 403, 404],
        }),
      },
      '/api/templates/{id}/publish': {
        post: op('Templates', 'Instantiate and publish a course from a template', {
          params: [ID_PARAM],
          req: body(
            {
              status: { type: 'string', enum: ['draft', 'published', 'assigned'] },
              lecturerId: { type: ['string', 'null'] },
              sessions: { ...arrOf('CourseSession'), minItems: 1 },
            },
            { required: ['sessions'] },
          ),
          ok: ['201', 'Published course', ref('CourseDto')],
          errs: [400, 401, 403, 404, 409],
        }),
      },
      '/api/calendar/ics': {
        get: op('Calendar', 'Download iCalendar (ICS) feed via session cookie or ?token=', {
          auth: [{ sessionCookie: [] }, { icsTokenQuery: [] }],
          params: [q('token', { type: 'string' })],
          ok: ['200', 'iCalendar schedule feed'],
          errs: [401],
        }),
      },
      '/api/calendar/ics-token': {
        post: op('Calendar', 'Rotate the authenticated user ICS calendar token', {
          ok: [
            '200',
            'New ICS token',
            { type: 'object', properties: { icsToken: { type: 'string' } } },
          ],
          errs: [401],
        }),
      },
      '/api/files': {
        get: op('Files', 'List visible uploaded files (supports same-course material sharing)', {
          params: [
            q('category', { type: 'string', enum: [...FILE_CATEGORIES] }),
            q('courseId', { type: 'string' }),
            q('sameCourseForId', { type: 'string' }),
            q('ownerUserId', { type: 'string' }),
          ],
          ok: ['200', 'Array of file metadata DTOs', arrOf('FileDto')],
          errs: [401, 403, 404],
        }),
      },
      '/api/files/upload': {
        post: op('Files', 'Upload a CV, qualification, invoice, avatar, or course material file', {
          req: {
            required: true,
            content: {
              'multipart/form-data': {
                schema: {
                  type: 'object',
                  properties: {
                    file: { type: 'string', format: 'binary' },
                    category: { type: 'string', enum: [...FILE_CATEGORIES] },
                    label: { type: 'string' },
                    courseId: { type: 'string' },
                    ownerUserId: { type: 'string' },
                  },
                  required: ['file', 'category'],
                },
              },
            },
          },
          ok: ['201', 'Uploaded file metadata', ref('FileDto')],
          errs: [400, 401, 403],
        }),
      },
      '/api/files/{id}': {
        get: op('Files', 'Download or inline-preview (?inline=1) a file if authorized', {
          params: [ID_PARAM, q('inline', { type: 'string', enum: ['0', '1', 'true', 'false'] })],
          ok: ['200', 'Binary file content'],
          errs: [401, 403, 404],
        }),
        delete: op('Files', 'Delete an uploaded file if authorized', {
          params: [ID_PARAM],
          ok: ['200', 'Deletion confirmation'],
          errs: [401, 403, 404],
        }),
      },
      '/api/finance/summary': {
        get: op('Finance', 'Get role-scoped financial KPIs and monthly series', {
          params: [q('year', { type: 'integer', minimum: 2020, maximum: 2100 })],
          ok: ['200', 'Role-scoped finance summary DTO'],
          errs: [401],
        }),
      },
      '/api/invoices': {
        get: op('Invoices', 'List lecturer payout invoices (company forbidden)', {
          ok: ['200', 'Array of invoices', arrOf('InvoiceDto')],
          errs: [401, 403],
        }),
        post: op('Invoices', 'Submit a lecturer payout invoice', {
          req: body(
            {
              invoiceNumber: { type: 'string' },
              courseId: { type: ['string', 'null'] },
              fileId: { type: ['string', 'null'] },
              amountCents: { type: 'integer', minimum: 1 },
              notes: { type: 'string' },
            },
            { required: ['invoiceNumber', 'amountCents'] },
          ),
          ok: ['201', 'Created invoice', ref('InvoiceDto')],
          errs: [400, 401, 403],
        }),
      },
      '/api/invoices/{id}': {
        delete: op('Invoices', 'Delete an invoice and clean up its unreferenced PDF (admin only)', {
          params: [ID_PARAM],
          ok: ['200', 'Deletion confirmation'],
          errs: [401, 403, 404],
        }),
      },
      '/api/invoices/{id}/pay': {
        post: op('Invoices', 'Mark an invoice as paid (admin only)', {
          params: [ID_PARAM],
          req: body({ notes: { type: 'string' } }, { optional: true }),
          ok: ['200', 'Updated paid invoice', ref('InvoiceDto')],
          errs: [401, 403, 404],
        }),
      },
      '/api/invoices/{id}/status': {
        patch: op('Invoices', 'Update invoice status (admin only)', {
          params: [ID_PARAM],
          req: body(
            { status: { type: 'string', enum: [...INVOICE_STATUSES] }, notes: { type: 'string' } },
            { required: ['status'] },
          ),
          ok: ['200', 'Updated invoice', ref('InvoiceDto')],
          errs: [400, 401, 403, 404],
        }),
      },
      '/api/ratings': {
        get: op('Ratings', 'List ratings (cross-tenant redaction on lecturer profile queries)', {
          params: [q('lecturerId', { type: 'string' })],
          ok: ['200', 'Array of rating DTOs', arrOf('RatingDto')],
          errs: [401],
        }),
        post: op('Ratings', 'Create a lecturer rating (admin or company)', {
          req: body(
            {
              lecturerId: { type: 'string' },
              courseId: { type: ['string', 'null'] },
              stars: { type: 'integer', minimum: 1, maximum: 5 },
              comment: { type: 'string' },
            },
            { required: ['lecturerId', 'stars', 'comment'] },
          ),
          ok: ['201', 'Created rating', ref('RatingDto')],
          errs: [400, 401, 403],
        }),
      },
      '/api/ratings/{id}': {
        delete: op('Ratings', 'Delete a rating (admin or owning company)', {
          params: [ID_PARAM],
          ok: ['200', 'Deletion confirmation'],
          errs: [401, 403, 404],
        }),
      },
      '/api/support/tickets': {
        get: op('Support', 'List support tickets visible to the actor', {
          ok: ['200', 'Array of support tickets', arrOf('SupportTicketDto')],
          errs: [401],
        }),
        post: op('Support', 'Create a new support ticket', {
          req: body(
            {
              subject: { type: 'string' },
              category: { type: 'string', enum: [...TICKET_CATEGORIES] },
              priority: { type: 'string', enum: [...TICKET_PRIORITIES] },
              body: { type: 'string' },
            },
            { required: ['subject', 'body'] },
          ),
          ok: ['201', 'Created ticket', ref('SupportTicketDto')],
          errs: [400, 401],
        }),
      },
      '/api/support/tickets/{id}': {
        get: op('Support', 'Get a single support ticket with full message thread', {
          params: [ID_PARAM],
          ok: ['200', 'Ticket detail with messages', ref('SupportTicketDto')],
          errs: [401, 403, 404],
        }),
        patch: op('Support', 'Update support ticket status', {
          params: [ID_PARAM],
          req: body(
            { status: { type: 'string', enum: [...TICKET_STATUSES] } },
            { required: ['status'] },
          ),
          ok: ['200', 'Updated ticket', ref('SupportTicketDto')],
          errs: [400, 401, 403, 404],
        }),
        delete: op('Support', 'Cascadingly delete a support ticket and messages (admin only)', {
          params: [ID_PARAM],
          ok: ['200', 'Deletion confirmation'],
          errs: [401, 403, 404],
        }),
      },
      '/api/support/tickets/{id}/messages': {
        post: op('Support', 'Post a reply message to a support ticket', {
          params: [ID_PARAM],
          req: body({ body: { type: 'string' } }, { required: ['body'] }),
          ok: ['201', 'Updated ticket with new message'],
          errs: [400, 401, 403, 404],
        }),
      },
      '/api/wiki': {
        get: op('Wiki', 'List bilingual wiki knowledge base articles', {
          params: [q('category', { type: 'string', enum: [...WIKI_CATEGORIES] })],
          ok: ['200', 'Array of wiki articles', arrOf('WikiArticleDto')],
          errs: [401],
        }),
        post: op('Wiki', 'Create or upsert a wiki article (admin only)', {
          req: body(
            {
              slug: { type: 'string' },
              category: { type: 'string', enum: [...WIKI_CATEGORIES] },
              tone: { type: 'string', enum: [...LUMINOVIA_TONES] },
              titleDe: { type: 'string' },
              titleEn: { type: 'string' },
              summaryDe: { type: 'string' },
              summaryEn: { type: 'string' },
              bodyDe: { type: 'string' },
              bodyEn: { type: 'string' },
              sortOrder: { type: 'integer' },
            },
            {
              required: [
                'slug',
                'titleDe',
                'titleEn',
                'summaryDe',
                'summaryEn',
                'bodyDe',
                'bodyEn',
              ],
            },
          ),
          ok: ['201', 'Created or updated wiki article', ref('WikiArticleDto')],
          errs: [400, 401, 403],
        }),
      },
      '/api/wiki/{id}': {
        put: op('Wiki', 'Update a wiki article (admin only)', {
          params: [ID_PARAM],
          req: body({}),
          ok: ['200', 'Updated wiki article', ref('WikiArticleDto')],
          errs: [400, 401, 403, 404],
        }),
        delete: op('Wiki', 'Delete a wiki article (admin only)', {
          params: [ID_PARAM],
          ok: ['200', 'Deletion confirmation'],
          errs: [401, 403, 404],
        }),
      },
      '/api/export/{entity}': {
        get: op('Import / Export', 'Export role-scoped entity data as luminovia.v1 JSON or ZIP', {
          params: [
            q('entity', { type: 'string', enum: [...EXPORT_ENTITIES] }, true, 'path'),
            q('format', { type: 'string', enum: ['json', 'zip'] }),
          ],
          ok: ['200', 'luminovia.v1 JSON envelope or application/zip archive'],
          errs: [400, 401, 403],
        }),
      },
      '/api/import/parse': {
        post: op('Import / Export', 'Parse and validate course import payloads from ZIP or JSON', {
          req: {
            required: true,
            content: {
              ...multipartFile.content,
              ...JSON_CONTENT({ type: 'object', properties: { json: {} }, required: ['json'] }),
            },
          },
          ok: ['200', 'Validated candidates and per-item parse errors'],
          errs: [400, 401, 403],
        }),
      },
      '/api/import/execute': {
        post: op('Import / Export', 'Atomically execute selected course/template imports', {
          req: body(
            {
              globalTargetMode: { type: 'string', enum: [...IMPORT_TARGET_MODES] },
              globalCompanyId: { type: ['string', 'null'] },
              globalLecturerId: { type: ['string', 'null'] },
              items: { type: 'array', items: { type: 'object' }, minItems: 1 },
            },
            { required: ['items'] },
          ),
          ok: ['201', 'Imported courses and templates result'],
          errs: [400, 401, 403, 409],
        }),
      },
      '/api/import/entity': {
        post: op('Import / Export', 'Atomically import a universal luminovia.v1 JSON envelope', {
          req: {
            required: true,
            content: {
              ...multipartFile.content,
              ...JSON_CONTENT({
                oneOf: [
                  ref('UniversalImportEnvelope'),
                  { type: 'object', properties: { json: {} }, required: ['json'] },
                ],
              }),
            },
          },
          ok: [
            '201',
            'Universal import result counts per entity slice',
            {
              type: 'object',
              properties: {
                entity: { type: 'string', enum: [...UNIVERSAL_IMPORT_ENTITIES] },
                importedCount: { type: 'integer' },
                details: { type: 'object', additionalProperties: { type: 'integer' } },
              },
            },
          ],
          errs: [400, 401, 403],
        }),
      },
      '/api/import/sample-zip': {
        get: op('Import / Export', 'Download a 3-course sample ZIP conforming to luminovia.v1', {
          ok: ['200', 'luminovia-sample-courses.zip archive'],
          errs: [401],
        }),
      },
      '/api/admin/logs': {
        get: op('Admin', 'List audit logs, outbox jobs, and job counts (admin only)', {
          params: [q('limit', { type: 'integer', minimum: 1, maximum: 1000 })],
          ok: ['200', 'Audit logs and outbox job telemetry'],
          errs: [401, 403],
        }),
      },
      '/api/admin/jobs-flush': {
        post: op('Admin', 'Trigger immediate processing of due outbox jobs (admin only)', {
          ok: ['200', 'Flushed job processing summary'],
          errs: [401, 403],
        }),
      },
    },
  }
}
