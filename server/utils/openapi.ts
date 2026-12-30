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

const SESSION_SECURITY = [{ sessionCookie: [] }]
const JSON_CONTENT = (schema: Record<string, unknown>) => ({
  'application/json': { schema },
})

const ID_PARAM = {
  name: 'id',
  in: 'path',
  required: true,
  schema: { type: 'string' },
}

const ERR_400 = {
  description: 'Validation or bad request error',
  content: JSON_CONTENT({ $ref: '#/components/schemas/ApiError' }),
}
const ERR_401 = {
  description: 'Authentication required',
  content: JSON_CONTENT({ $ref: '#/components/schemas/ApiError' }),
}
const ERR_403 = {
  description: 'Insufficient role or tenant permissions',
  content: JSON_CONTENT({ $ref: '#/components/schemas/ApiError' }),
}
const ERR_404 = {
  description: 'Resource not found',
  content: JSON_CONTENT({ $ref: '#/components/schemas/ApiError' }),
}
const ERR_409 = {
  description: 'Domain state conflict (e.g., overlap, deadline, or uniqueness violation)',
  content: JSON_CONTENT({ $ref: '#/components/schemas/ApiError' }),
}

export function buildOpenApiSpec(): Record<string, unknown> {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Luminovia Management Tool API',
      version: '1.0.0',
      description:
        'Role-aware REST API for the Luminovia Training & Consulting course, lecturer, finance, support, wiki, and luminovia.v1 import/export platform. All monetary values are integer cents; calendar dates use YYYY-MM-DD in Europe/Berlin; timestamps use UTC ISO-8601.',
    },
    servers: [
      {
        url: '/',
        description: 'Current Luminovia server origin',
      },
    ],
    tags: [
      { name: 'System', description: 'Health check and OpenAPI specification' },
      { name: 'Auth', description: 'Session login and logout' },
      { name: 'Profile', description: 'Current authenticated user profile' },
      { name: 'Users', description: 'Admin user management' },
      { name: 'Companies', description: 'Client companies and lecturer blocks' },
      { name: 'Lecturers', description: 'Lecturer directory, profiles, and payout rules' },
      {
        name: 'Courses',
        description: 'Course lifecycle, job board claiming, completion, and templates',
      },
      { name: 'Templates', description: 'Reusable course templates' },
      { name: 'Calendar', description: 'iCalendar (ICS) feed and token rotation' },
      { name: 'Files', description: 'CV, qualification, invoice, and course material files' },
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
            'Role-scoped course representation. Company responses omit lecturer fee, payout rule, margin, and internalNotes. Lecturer responses omit companyPriceCents, marginCents, payout rule, and internalNotes.',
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
            sessions: { type: 'array', items: { $ref: '#/components/schemas/CourseSession' } },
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
            defaultHasCredentials: { type: 'boolean' },
            courseCount: { type: 'integer' },
            blockedLecturerIds: { type: 'array', items: { type: 'string' } },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' },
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
        get: {
          tags: ['System'],
          summary: 'Check SQLite WAL/FK health and server timestamp',
          responses: {
            '200': {
              description: 'Healthy status response',
              content: JSON_CONTENT({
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
              }),
            },
          },
        },
      },
      '/api/openapi.json': {
        get: {
          tags: ['System'],
          summary: 'Retrieve OpenAPI 3.1.0 specification',
          responses: {
            '200': {
              description: 'OpenAPI 3.1.0 JSON document',
              content: JSON_CONTENT({ type: 'object' }),
            },
          },
        },
      },
      '/api/auth/login': {
        post: {
          tags: ['Auth'],
          summary: 'Authenticate with email and password and issue session cookie',
          requestBody: {
            required: true,
            content: JSON_CONTENT({
              type: 'object',
              properties: {
                email: { type: 'string', format: 'email' },
                password: { type: 'string' },
              },
              required: ['email', 'password'],
            }),
          },
          responses: {
            '200': { description: 'Authenticated user session' },
            '400': ERR_400,
            '401': ERR_401,
          },
        },
      },
      '/api/auth/logout': {
        post: {
          tags: ['Auth'],
          summary: 'Clear the current user session cookie',
          responses: {
            '200': { description: 'Logged out' },
          },
        },
      },
      '/api/profile': {
        get: {
          tags: ['Profile'],
          summary: 'Get authenticated user profile, linked company, and lecturer profile',
          security: SESSION_SECURITY,
          responses: {
            '200': { description: 'Current user profile payload' },
            '401': ERR_401,
          },
        },
        put: {
          tags: ['Profile'],
          summary: 'Update authenticated lecturer profile',
          security: SESSION_SECURITY,
          requestBody: {
            required: true,
            content: JSON_CONTENT({
              type: 'object',
              properties: {
                name: { type: 'string' },
                headline: { type: 'string' },
                bio: { type: 'string' },
                qualificationsText: { type: 'string' },
                skills: { type: 'array', items: { type: 'string' } },
                phone: { type: 'string' },
                city: { type: 'string' },
                website: { type: 'string' },
              },
            }),
          },
          responses: {
            '200': { description: 'Updated profile' },
            '400': ERR_400,
            '401': ERR_401,
            '403': ERR_403,
          },
        },
      },
      '/api/users': {
        get: {
          tags: ['Users'],
          summary: 'List all user accounts (admin only)',
          security: SESSION_SECURITY,
          responses: {
            '200': { description: 'Array of user DTOs' },
            '401': ERR_401,
            '403': ERR_403,
          },
        },
        post: {
          tags: ['Users'],
          summary: 'Create a new admin, lecturer, or company user account (admin only)',
          security: SESSION_SECURITY,
          requestBody: {
            required: true,
            content: JSON_CONTENT({
              type: 'object',
              properties: {
                email: { type: 'string', format: 'email' },
                name: { type: 'string' },
                role: { type: 'string', enum: [...USER_ROLES] },
                password: { type: 'string', minLength: 8 },
                companyId: { type: ['string', 'null'] },
                headline: { type: 'string' },
                phone: { type: 'string' },
                payoutMode: { type: 'string', enum: [...PAYOUT_MODES] },
                payoutValue: { type: 'integer' },
              },
              required: ['email', 'name', 'role', 'password'],
            }),
          },
          responses: {
            '201': { description: 'Created user' },
            '400': ERR_400,
            '401': ERR_401,
            '403': ERR_403,
            '409': ERR_409,
          },
        },
      },
      '/api/companies': {
        get: {
          tags: ['Companies'],
          summary: 'List companies visible to the actor role',
          security: SESSION_SECURITY,
          responses: {
            '200': {
              description: 'Array of companies',
              content: JSON_CONTENT({
                type: 'array',
                items: { $ref: '#/components/schemas/CompanyDto' },
              }),
            },
            '401': ERR_401,
          },
        },
        post: {
          tags: ['Companies'],
          summary: 'Create a client company (admin only)',
          security: SESSION_SECURITY,
          requestBody: {
            required: true,
            content: JSON_CONTENT({
              type: 'object',
              properties: {
                code: { type: 'string' },
                name: { type: 'string' },
                labelTone: { type: 'string', enum: [...LUMINOVIA_TONES] },
                contactPerson: { type: 'string' },
                contactEmail: { type: 'string', format: 'email' },
                phone: { type: 'string' },
                website: { type: ['string', 'null'] },
                address: { type: ['string', 'null'] },
                defaultHasCredentials: { type: 'boolean' },
              },
              required: ['code', 'name', 'contactPerson', 'contactEmail'],
            }),
          },
          responses: {
            '201': {
              description: 'Created company',
              content: JSON_CONTENT({ $ref: '#/components/schemas/CompanyDto' }),
            },
            '400': ERR_400,
            '401': ERR_401,
            '403': ERR_403,
            '409': ERR_409,
          },
        },
      },
      '/api/companies/{id}': {
        put: {
          tags: ['Companies'],
          summary: 'Update company metadata (admin or owning company)',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          requestBody: {
            required: true,
            content: JSON_CONTENT({ type: 'object' }),
          },
          responses: {
            '200': {
              description: 'Updated company',
              content: JSON_CONTENT({ $ref: '#/components/schemas/CompanyDto' }),
            },
            '400': ERR_400,
            '401': ERR_401,
            '403': ERR_403,
            '404': ERR_404,
            '409': ERR_409,
          },
        },
      },
      '/api/companies/{id}/blocks': {
        get: {
          tags: ['Companies'],
          summary: 'List blocked lecturers for a company',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          responses: {
            '200': { description: 'Array of company lecturer block records' },
            '401': ERR_401,
            '403': ERR_403,
          },
        },
        post: {
          tags: ['Companies'],
          summary: 'Block a lecturer for a company',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          requestBody: {
            required: true,
            content: JSON_CONTENT({
              type: 'object',
              properties: {
                lecturerId: { type: 'string' },
                reason: { type: 'string' },
              },
              required: ['lecturerId'],
            }),
          },
          responses: {
            '201': { description: 'Lecturer blocked' },
            '400': ERR_400,
            '401': ERR_401,
            '403': ERR_403,
            '404': ERR_404,
          },
        },
      },
      '/api/companies/{id}/blocks/{lecturerId}': {
        delete: {
          tags: ['Companies'],
          summary: 'Remove a lecturer block for a company',
          security: SESSION_SECURITY,
          parameters: [
            ID_PARAM,
            {
              name: 'lecturerId',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Unblock result' },
            '401': ERR_401,
            '403': ERR_403,
          },
        },
      },
      '/api/lecturers': {
        get: {
          tags: ['Lecturers'],
          summary: 'List lecturers (payout fields stripped for company role)',
          security: SESSION_SECURITY,
          responses: {
            '200': { description: 'Array of lecturers' },
            '401': ERR_401,
          },
        },
      },
      '/api/lecturers/{id}': {
        get: {
          tags: ['Lecturers'],
          summary: 'Get lecturer profile detail, files, and ratings',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          responses: {
            '200': { description: 'Lecturer detail DTO' },
            '401': ERR_401,
            '403': ERR_403,
            '404': ERR_404,
          },
        },
        put: {
          tags: ['Lecturers'],
          summary: 'Update lecturer profile fields (admin only)',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          requestBody: {
            required: true,
            content: JSON_CONTENT({
              type: 'object',
              properties: {
                name: { type: 'string' },
                headline: { type: 'string' },
                bio: { type: 'string' },
                qualificationsText: { type: 'string' },
                skills: { type: 'array', items: { type: 'string' } },
                phone: { type: 'string' },
                city: { type: 'string' },
                website: { type: 'string' },
              },
            }),
          },
          responses: {
            '200': { description: 'Updated lecturer detail DTO' },
            '400': ERR_400,
            '401': ERR_401,
            '403': ERR_403,
            '404': ERR_404,
          },
        },
      },
      '/api/lecturers/{id}/payout': {
        put: {
          tags: ['Lecturers'],
          summary: 'Update lecturer default payout rule (admin only)',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          requestBody: {
            required: true,
            content: JSON_CONTENT({
              type: 'object',
              properties: {
                payoutMode: { type: 'string', enum: [...PAYOUT_MODES] },
                payoutValue: { type: 'integer', minimum: 0 },
              },
              required: ['payoutMode', 'payoutValue'],
            }),
          },
          responses: {
            '200': { description: 'Updated lecturer detail' },
            '400': ERR_400,
            '401': ERR_401,
            '403': ERR_403,
            '404': ERR_404,
          },
        },
      },
      '/api/courses': {
        get: {
          tags: ['Courses'],
          summary: 'List courses filtered by role visibility and optional query parameters',
          security: SESSION_SECURITY,
          parameters: [
            { name: 'status', in: 'query', schema: { type: 'string', enum: [...COURSE_STATUSES] } },
            { name: 'companyId', in: 'query', schema: { type: 'string' } },
            { name: 'lecturerId', in: 'query', schema: { type: 'string' } },
            {
              name: 'timeline',
              in: 'query',
              schema: { type: 'string', enum: ['current', 'upcoming', 'past'] },
            },
            {
              name: 'scope',
              in: 'query',
              schema: { type: 'string', enum: ['all', 'job_board', 'mine'] },
            },
            { name: 'search', in: 'query', schema: { type: 'string' } },
            { name: 'fromDate', in: 'query', schema: { type: 'string', format: 'date' } },
            { name: 'toDate', in: 'query', schema: { type: 'string', format: 'date' } },
          ],
          responses: {
            '200': {
              description: 'Role-scoped list of courses',
              content: JSON_CONTENT({
                type: 'array',
                items: { $ref: '#/components/schemas/CourseDto' },
              }),
            },
            '401': ERR_401,
          },
        },
        post: {
          tags: ['Courses'],
          summary: 'Create a course (admin or company)',
          security: SESSION_SECURITY,
          requestBody: {
            required: true,
            content: JSON_CONTENT({
              type: 'object',
              properties: {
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
                sessions: {
                  type: 'array',
                  items: { $ref: '#/components/schemas/CourseSession' },
                  minItems: 1,
                },
                saveAsTemplate: { type: 'boolean' },
              },
              required: ['title', 'description', 'sessions'],
            }),
          },
          responses: {
            '201': {
              description: 'Created course',
              content: JSON_CONTENT({ $ref: '#/components/schemas/CourseDto' }),
            },
            '400': ERR_400,
            '401': ERR_401,
            '403': ERR_403,
            '409': ERR_409,
          },
        },
      },
      '/api/courses/{id}': {
        get: {
          tags: ['Courses'],
          summary: 'Get a single role-scoped course by ID',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          responses: {
            '200': {
              description: 'Course DTO',
              content: JSON_CONTENT({ $ref: '#/components/schemas/CourseDto' }),
            },
            '401': ERR_401,
            '403': ERR_403,
            '404': ERR_404,
          },
        },
        put: {
          tags: ['Courses'],
          summary: 'Update a course (admin or owning company)',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          requestBody: {
            required: true,
            content: JSON_CONTENT({ type: 'object' }),
          },
          responses: {
            '200': {
              description: 'Updated course',
              content: JSON_CONTENT({ $ref: '#/components/schemas/CourseDto' }),
            },
            '400': ERR_400,
            '401': ERR_401,
            '403': ERR_403,
            '404': ERR_404,
            '409': ERR_409,
          },
        },
        delete: {
          tags: ['Courses'],
          summary: 'Delete a course (company non-draft courses require >= 7 days notice)',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          responses: {
            '200': { description: 'Deleted confirmation' },
            '401': ERR_401,
            '403': ERR_403,
            '404': ERR_404,
            '409': ERR_409,
          },
        },
      },
      '/api/courses/{id}/claim': {
        post: {
          tags: ['Courses'],
          summary: 'Claim a published course from the Job Board (lecturer only)',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          requestBody: {
            required: true,
            content: JSON_CONTENT({
              type: 'object',
              properties: { confirmTerms: { type: 'boolean', const: true } },
              required: ['confirmTerms'],
            }),
          },
          responses: {
            '200': {
              description: 'Assigned course',
              content: JSON_CONTENT({ $ref: '#/components/schemas/CourseDto' }),
            },
            '400': ERR_400,
            '401': ERR_401,
            '403': ERR_403,
            '404': ERR_404,
            '409': ERR_409,
          },
        },
      },
      '/api/courses/{id}/cancel': {
        post: {
          tags: ['Courses'],
          summary: 'Cancel an assigned course (lecturer only, >= 14 days before start)',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          requestBody: {
            required: false,
            content: JSON_CONTENT({
              type: 'object',
              properties: { reason: { type: 'string' } },
            }),
          },
          responses: {
            '200': {
              description: 'Re-published course',
              content: JSON_CONTENT({ $ref: '#/components/schemas/CourseDto' }),
            },
            '401': ERR_401,
            '403': ERR_403,
            '404': ERR_404,
            '409': ERR_409,
          },
        },
      },
      '/api/courses/{id}/complete': {
        post: {
          tags: ['Courses'],
          summary:
            'Mark an assigned course as completed (admin, owning company, or assigned lecturer)',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          responses: {
            '200': {
              description: 'Completed course DTO',
              content: JSON_CONTENT({ $ref: '#/components/schemas/CourseDto' }),
            },
            '401': ERR_401,
            '403': ERR_403,
            '404': ERR_404,
            '409': ERR_409,
          },
        },
      },
      '/api/courses/{id}/reject-lecturer': {
        post: {
          tags: ['Courses'],
          summary: 'Unassign and optionally block the currently assigned lecturer',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          requestBody: {
            required: true,
            content: JSON_CONTENT({
              type: 'object',
              properties: {
                reason: { type: 'string' },
                blockLecturer: { type: 'boolean' },
              },
            }),
          },
          responses: {
            '200': {
              description: 'Re-published course',
              content: JSON_CONTENT({ $ref: '#/components/schemas/CourseDto' }),
            },
            '401': ERR_401,
            '403': ERR_403,
            '404': ERR_404,
            '409': ERR_409,
          },
        },
      },
      '/api/courses/{id}/save-template': {
        post: {
          tags: ['Courses'],
          summary: 'Save an existing course as a reusable course template',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          responses: {
            '201': { description: 'Created course template' },
            '401': ERR_401,
            '403': ERR_403,
            '404': ERR_404,
          },
        },
      },
      '/api/templates': {
        get: {
          tags: ['Templates'],
          summary: 'List course templates (admin or company)',
          security: SESSION_SECURITY,
          responses: {
            '200': { description: 'Array of course templates' },
            '401': ERR_401,
            '403': ERR_403,
          },
        },
        post: {
          tags: ['Templates'],
          summary: 'Create a course template (admin or company)',
          security: SESSION_SECURITY,
          requestBody: {
            required: true,
            content: JSON_CONTENT({ type: 'object' }),
          },
          responses: {
            '201': { description: 'Created template' },
            '400': ERR_400,
            '401': ERR_401,
            '403': ERR_403,
          },
        },
      },
      '/api/templates/{id}': {
        put: {
          tags: ['Templates'],
          summary: 'Update a course template',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          requestBody: {
            required: true,
            content: JSON_CONTENT({ type: 'object' }),
          },
          responses: {
            '200': { description: 'Updated template' },
            '400': ERR_400,
            '401': ERR_401,
            '403': ERR_403,
            '404': ERR_404,
          },
        },
        delete: {
          tags: ['Templates'],
          summary: 'Delete a course template',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          responses: {
            '200': { description: 'Deleted confirmation' },
            '401': ERR_401,
            '403': ERR_403,
            '404': ERR_404,
          },
        },
      },
      '/api/templates/{id}/publish': {
        post: {
          tags: ['Templates'],
          summary: 'Instantiate and publish a course from a template',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          requestBody: {
            required: true,
            content: JSON_CONTENT({
              type: 'object',
              properties: {
                status: { type: 'string', enum: ['draft', 'published', 'assigned'] },
                lecturerId: { type: ['string', 'null'] },
                sessions: {
                  type: 'array',
                  items: { $ref: '#/components/schemas/CourseSession' },
                  minItems: 1,
                },
              },
              required: ['sessions'],
            }),
          },
          responses: {
            '201': {
              description: 'Published course',
              content: JSON_CONTENT({ $ref: '#/components/schemas/CourseDto' }),
            },
            '400': ERR_400,
            '401': ERR_401,
            '403': ERR_403,
            '404': ERR_404,
            '409': ERR_409,
          },
        },
      },
      '/api/calendar/ics': {
        get: {
          tags: ['Calendar'],
          summary: 'Download iCalendar (ICS) feed authenticated via session cookie or ?token=',
          security: [{ sessionCookie: [] }, { icsTokenQuery: [] }],
          parameters: [{ name: 'token', in: 'query', schema: { type: 'string' } }],
          responses: {
            '200': {
              description: 'iCalendar schedule feed',
              content: { 'text/calendar': { schema: { type: 'string' } } },
            },
            '401': ERR_401,
          },
        },
      },
      '/api/calendar/ics-token': {
        post: {
          tags: ['Calendar'],
          summary: 'Rotate the authenticated user ICS calendar token',
          security: SESSION_SECURITY,
          responses: {
            '200': {
              description: 'New ICS token',
              content: JSON_CONTENT({
                type: 'object',
                properties: { icsToken: { type: 'string' } },
              }),
            },
            '401': ERR_401,
          },
        },
      },
      '/api/files': {
        get: {
          tags: ['Files'],
          summary: 'List visible uploaded files',
          security: SESSION_SECURITY,
          parameters: [
            {
              name: 'category',
              in: 'query',
              schema: { type: 'string', enum: [...FILE_CATEGORIES] },
            },
            { name: 'courseId', in: 'query', schema: { type: 'string' } },
            { name: 'ownerUserId', in: 'query', schema: { type: 'string' } },
          ],
          responses: {
            '200': { description: 'Array of file metadata DTOs' },
            '401': ERR_401,
          },
        },
      },
      '/api/files/upload': {
        post: {
          tags: ['Files'],
          summary: 'Upload a CV, qualification, invoice, or course material file',
          security: SESSION_SECURITY,
          requestBody: {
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
                  },
                  required: ['file', 'category'],
                },
              },
            },
          },
          responses: {
            '201': { description: 'Uploaded file metadata' },
            '400': ERR_400,
            '401': ERR_401,
            '403': ERR_403,
          },
        },
      },
      '/api/files/{id}': {
        get: {
          tags: ['Files'],
          summary: 'Download a file if authorized',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          responses: {
            '200': { description: 'Binary file download' },
            '401': ERR_401,
            '403': ERR_403,
            '404': ERR_404,
          },
        },
        delete: {
          tags: ['Files'],
          summary: 'Delete an uploaded file if authorized',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          responses: {
            '200': { description: 'Deletion confirmation' },
            '401': ERR_401,
            '403': ERR_403,
            '404': ERR_404,
          },
        },
      },
      '/api/finance/summary': {
        get: {
          tags: ['Finance'],
          summary: 'Get role-scoped financial KPIs and monthly series',
          security: SESSION_SECURITY,
          parameters: [
            {
              name: 'year',
              in: 'query',
              schema: { type: 'integer', minimum: 2020, maximum: 2100 },
            },
          ],
          responses: {
            '200': { description: 'Role-scoped finance summary DTO' },
            '401': ERR_401,
          },
        },
      },
      '/api/invoices': {
        get: {
          tags: ['Invoices'],
          summary:
            'List lecturer payout invoices (admin sees all, lecturer sees own, company forbidden)',
          security: SESSION_SECURITY,
          responses: {
            '200': {
              description: 'Array of invoices',
              content: JSON_CONTENT({
                type: 'array',
                items: { $ref: '#/components/schemas/InvoiceDto' },
              }),
            },
            '401': ERR_401,
            '403': ERR_403,
          },
        },
        post: {
          tags: ['Invoices'],
          summary: 'Submit a lecturer payout invoice',
          security: SESSION_SECURITY,
          requestBody: {
            required: true,
            content: JSON_CONTENT({
              type: 'object',
              properties: {
                invoiceNumber: { type: 'string' },
                courseId: { type: ['string', 'null'] },
                fileId: { type: ['string', 'null'] },
                amountCents: { type: 'integer', minimum: 1 },
                notes: { type: 'string' },
              },
              required: ['invoiceNumber', 'amountCents'],
            }),
          },
          responses: {
            '201': {
              description: 'Created invoice',
              content: JSON_CONTENT({ $ref: '#/components/schemas/InvoiceDto' }),
            },
            '400': ERR_400,
            '401': ERR_401,
            '403': ERR_403,
          },
        },
      },
      '/api/invoices/{id}/pay': {
        post: {
          tags: ['Invoices'],
          summary: 'Mark an invoice as paid (admin only)',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          requestBody: {
            required: false,
            content: JSON_CONTENT({
              type: 'object',
              properties: { notes: { type: 'string' } },
            }),
          },
          responses: {
            '200': {
              description: 'Updated paid invoice',
              content: JSON_CONTENT({ $ref: '#/components/schemas/InvoiceDto' }),
            },
            '401': ERR_401,
            '403': ERR_403,
            '404': ERR_404,
          },
        },
      },
      '/api/invoices/{id}/status': {
        patch: {
          tags: ['Invoices'],
          summary: 'Update invoice status (admin only)',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          requestBody: {
            required: true,
            content: JSON_CONTENT({
              type: 'object',
              properties: {
                status: { type: 'string', enum: [...INVOICE_STATUSES] },
                notes: { type: 'string' },
              },
              required: ['status'],
            }),
          },
          responses: {
            '200': {
              description: 'Updated invoice',
              content: JSON_CONTENT({ $ref: '#/components/schemas/InvoiceDto' }),
            },
            '400': ERR_400,
            '401': ERR_401,
            '403': ERR_403,
            '404': ERR_404,
          },
        },
      },
      '/api/ratings': {
        get: {
          tags: ['Ratings'],
          summary:
            'List ratings. Without lecturerId, companies see only their own ratings; with lecturerId, companies see full rating history with other tenants redacted as "Verifiziertes Unternehmen".',
          security: SESSION_SECURITY,
          parameters: [{ name: 'lecturerId', in: 'query', schema: { type: 'string' } }],
          responses: {
            '200': {
              description: 'Array of rating DTOs',
              content: JSON_CONTENT({
                type: 'array',
                items: { $ref: '#/components/schemas/RatingDto' },
              }),
            },
            '401': ERR_401,
          },
        },
        post: {
          tags: ['Ratings'],
          summary: 'Create a lecturer rating (admin or company)',
          security: SESSION_SECURITY,
          requestBody: {
            required: true,
            content: JSON_CONTENT({
              type: 'object',
              properties: {
                lecturerId: { type: 'string' },
                courseId: { type: ['string', 'null'] },
                stars: { type: 'integer', minimum: 1, maximum: 5 },
                comment: { type: 'string' },
              },
              required: ['lecturerId', 'stars', 'comment'],
            }),
          },
          responses: {
            '201': {
              description: 'Created rating',
              content: JSON_CONTENT({ $ref: '#/components/schemas/RatingDto' }),
            },
            '400': ERR_400,
            '401': ERR_401,
            '403': ERR_403,
          },
        },
      },
      '/api/ratings/{id}': {
        delete: {
          tags: ['Ratings'],
          summary: 'Delete a rating (admin or owning company)',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          responses: {
            '200': { description: 'Deletion confirmation' },
            '401': ERR_401,
            '403': ERR_403,
            '404': ERR_404,
          },
        },
      },
      '/api/support/tickets': {
        get: {
          tags: ['Support'],
          summary: 'List support tickets visible to the actor',
          security: SESSION_SECURITY,
          responses: {
            '200': {
              description: 'Array of support tickets',
              content: JSON_CONTENT({
                type: 'array',
                items: { $ref: '#/components/schemas/SupportTicketDto' },
              }),
            },
            '401': ERR_401,
          },
        },
        post: {
          tags: ['Support'],
          summary: 'Create a new support ticket',
          security: SESSION_SECURITY,
          requestBody: {
            required: true,
            content: JSON_CONTENT({
              type: 'object',
              properties: {
                subject: { type: 'string' },
                category: { type: 'string', enum: [...TICKET_CATEGORIES] },
                priority: { type: 'string', enum: [...TICKET_PRIORITIES] },
                body: { type: 'string' },
              },
              required: ['subject', 'body'],
            }),
          },
          responses: {
            '201': {
              description: 'Created ticket',
              content: JSON_CONTENT({ $ref: '#/components/schemas/SupportTicketDto' }),
            },
            '400': ERR_400,
            '401': ERR_401,
          },
        },
      },
      '/api/support/tickets/{id}': {
        get: {
          tags: ['Support'],
          summary: 'Get a single support ticket with full message thread',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          responses: {
            '200': {
              description: 'Ticket detail with messages',
              content: JSON_CONTENT({ $ref: '#/components/schemas/SupportTicketDto' }),
            },
            '401': ERR_401,
            '403': ERR_403,
            '404': ERR_404,
          },
        },
        patch: {
          tags: ['Support'],
          summary: 'Update support ticket status',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          requestBody: {
            required: true,
            content: JSON_CONTENT({
              type: 'object',
              properties: {
                status: { type: 'string', enum: [...TICKET_STATUSES] },
              },
              required: ['status'],
            }),
          },
          responses: {
            '200': {
              description: 'Updated ticket',
              content: JSON_CONTENT({ $ref: '#/components/schemas/SupportTicketDto' }),
            },
            '400': ERR_400,
            '401': ERR_401,
            '403': ERR_403,
            '404': ERR_404,
          },
        },
      },
      '/api/support/tickets/{id}/messages': {
        post: {
          tags: ['Support'],
          summary: 'Post a reply message to a support ticket',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          requestBody: {
            required: true,
            content: JSON_CONTENT({
              type: 'object',
              properties: { body: { type: 'string' } },
              required: ['body'],
            }),
          },
          responses: {
            '201': { description: 'Updated ticket with new message' },
            '400': ERR_400,
            '401': ERR_401,
            '403': ERR_403,
            '404': ERR_404,
          },
        },
      },
      '/api/wiki': {
        get: {
          tags: ['Wiki'],
          summary: 'List bilingual wiki knowledge base articles',
          security: SESSION_SECURITY,
          parameters: [
            {
              name: 'category',
              in: 'query',
              schema: { type: 'string', enum: [...WIKI_CATEGORIES] },
            },
          ],
          responses: {
            '200': {
              description: 'Array of wiki articles',
              content: JSON_CONTENT({
                type: 'array',
                items: { $ref: '#/components/schemas/WikiArticleDto' },
              }),
            },
            '401': ERR_401,
          },
        },
        post: {
          tags: ['Wiki'],
          summary: 'Create or upsert a wiki article (admin only)',
          security: SESSION_SECURITY,
          requestBody: {
            required: true,
            content: JSON_CONTENT({
              type: 'object',
              properties: {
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
              required: [
                'slug',
                'titleDe',
                'titleEn',
                'summaryDe',
                'summaryEn',
                'bodyDe',
                'bodyEn',
              ],
            }),
          },
          responses: {
            '201': {
              description: 'Created or updated wiki article',
              content: JSON_CONTENT({ $ref: '#/components/schemas/WikiArticleDto' }),
            },
            '400': ERR_400,
            '401': ERR_401,
            '403': ERR_403,
          },
        },
      },
      '/api/wiki/{id}': {
        put: {
          tags: ['Wiki'],
          summary: 'Update a wiki article (admin only)',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          requestBody: {
            required: true,
            content: JSON_CONTENT({ type: 'object' }),
          },
          responses: {
            '200': {
              description: 'Updated wiki article',
              content: JSON_CONTENT({ $ref: '#/components/schemas/WikiArticleDto' }),
            },
            '400': ERR_400,
            '401': ERR_401,
            '403': ERR_403,
            '404': ERR_404,
          },
        },
        delete: {
          tags: ['Wiki'],
          summary: 'Delete a wiki article (admin only)',
          security: SESSION_SECURITY,
          parameters: [ID_PARAM],
          responses: {
            '200': { description: 'Deletion confirmation' },
            '401': ERR_401,
            '403': ERR_403,
            '404': ERR_404,
          },
        },
      },
      '/api/export/{entity}': {
        get: {
          tags: ['Import / Export'],
          summary:
            'Export role-scoped entity data as luminovia.v1 JSON (or ZIP for courses?format=zip)',
          security: SESSION_SECURITY,
          parameters: [
            {
              name: 'entity',
              in: 'path',
              required: true,
              schema: { type: 'string', enum: [...EXPORT_ENTITIES] },
            },
            {
              name: 'format',
              in: 'query',
              schema: { type: 'string', enum: ['json', 'zip'] },
            },
          ],
          responses: {
            '200': {
              description: 'luminovia.v1 JSON envelope or application/zip archive',
              content: {
                'application/json': { schema: { type: 'object' } },
                'application/zip': { schema: { type: 'string', format: 'binary' } },
              },
            },
            '400': ERR_400,
            '401': ERR_401,
            '403': ERR_403,
          },
        },
      },
      '/api/import/parse': {
        post: {
          tags: ['Import / Export'],
          summary: 'Parse and validate course import payloads from ZIP, JSON file, or inline JSON',
          security: SESSION_SECURITY,
          requestBody: {
            required: true,
            content: {
              'multipart/form-data': {
                schema: {
                  type: 'object',
                  properties: { file: { type: 'string', format: 'binary' } },
                  required: ['file'],
                },
              },
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { json: {} },
                  required: ['json'],
                },
              },
            },
          },
          responses: {
            '200': { description: 'Validated candidates and per-item parse errors' },
            '400': ERR_400,
            '401': ERR_401,
            '403': ERR_403,
          },
        },
      },
      '/api/import/execute': {
        post: {
          tags: ['Import / Export'],
          summary: 'Atomically execute selected course/template imports from parsed preview',
          security: SESSION_SECURITY,
          requestBody: {
            required: true,
            content: JSON_CONTENT({
              type: 'object',
              properties: {
                globalTargetMode: { type: 'string', enum: [...IMPORT_TARGET_MODES] },
                globalCompanyId: { type: ['string', 'null'] },
                globalLecturerId: { type: ['string', 'null'] },
                items: { type: 'array', items: { type: 'object' }, minItems: 1 },
              },
              required: ['items'],
            }),
          },
          responses: {
            '201': { description: 'Imported courses and templates result' },
            '400': ERR_400,
            '401': ERR_401,
            '403': ERR_403,
            '409': ERR_409,
          },
        },
      },
      '/api/import/entity': {
        post: {
          tags: ['Import / Export'],
          summary:
            'Atomically import a universal luminovia.v1 JSON envelope for any supported entity or full bundle',
          security: SESSION_SECURITY,
          requestBody: {
            required: true,
            content: {
              'multipart/form-data': {
                schema: {
                  type: 'object',
                  properties: { file: { type: 'string', format: 'binary' } },
                  required: ['file'],
                },
              },
              'application/json': {
                schema: {
                  oneOf: [
                    { $ref: '#/components/schemas/UniversalImportEnvelope' },
                    {
                      type: 'object',
                      properties: { json: {} },
                      required: ['json'],
                    },
                  ],
                },
              },
            },
          },
          responses: {
            '201': {
              description: 'Universal import result counts per entity slice',
              content: JSON_CONTENT({
                type: 'object',
                properties: {
                  entity: { type: 'string', enum: [...UNIVERSAL_IMPORT_ENTITIES] },
                  importedCount: { type: 'integer' },
                  details: {
                    type: 'object',
                    additionalProperties: { type: 'integer' },
                  },
                },
              }),
            },
            '400': ERR_400,
            '401': ERR_401,
            '403': ERR_403,
          },
        },
      },
      '/api/import/sample-zip': {
        get: {
          tags: ['Import / Export'],
          summary: 'Download a 3-course sample ZIP archive conforming to luminovia.v1',
          security: SESSION_SECURITY,
          responses: {
            '200': {
              description: 'luminovia-sample-courses.zip archive',
              content: {
                'application/zip': { schema: { type: 'string', format: 'binary' } },
              },
            },
            '401': ERR_401,
          },
        },
      },
      '/api/admin/logs': {
        get: {
          tags: ['Admin'],
          summary: 'List audit logs, outbox jobs, and job counts (admin only)',
          security: SESSION_SECURITY,
          parameters: [
            { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 1000 } },
          ],
          responses: {
            '200': { description: 'Audit logs and outbox job telemetry' },
            '401': ERR_401,
            '403': ERR_403,
          },
        },
      },
      '/api/admin/jobs-flush': {
        post: {
          tags: ['Admin'],
          summary: 'Trigger immediate processing of due outbox jobs (admin only)',
          security: SESSION_SECURITY,
          responses: {
            '200': { description: 'Flushed job processing summary' },
            '401': ERR_401,
            '403': ERR_403,
          },
        },
      },
    },
  }
}
