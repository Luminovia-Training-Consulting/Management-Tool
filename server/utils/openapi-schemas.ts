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
import { EDITABLE_FILE_CATEGORIES, NOTIFICATION_CATEGORIES } from '../../shared/schemas/settings'
import {
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  WIKI_CATEGORIES,
} from '../../shared/schemas/support'

export {
  COURSE_STATUSES,
  EDITABLE_FILE_CATEGORIES,
  EXPORT_ENTITIES,
  FILE_CATEGORIES,
  IMPORT_TARGET_MODES,
  INVOICE_STATUSES,
  LUMINOVIA_TONES,
  NOTIFICATION_CATEGORIES,
  PAYOUT_MODES,
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  UNIVERSAL_IMPORT_ENTITIES,
  USER_ROLES,
  WIKI_CATEGORIES,
}

export type JsonObj = Record<string, unknown>

const SESSION_SECURITY = [{ sessionCookie: [] }]
const JSON_CONTENT = (schema: JsonObj) => ({ 'application/json': { schema } })
export const ID_PARAM = { name: 'id', in: 'path', required: true, schema: { type: 'string' } }
export const ref = (name: string): JsonObj => ({ $ref: `#/components/schemas/${name}` })
export const arrOf = (name: string): JsonObj => ({ type: 'array', items: ref(name) })
const err = (description: string) => ({ description, content: JSON_CONTENT(ref('ApiError')) })

const ERR = {
  400: err('Validation or bad request error'),
  401: err('Authentication required'),
  403: err('Insufficient role or tenant permissions'),
  404: err('Resource not found'),
  409: err('Domain state conflict (e.g., overlap, deadline, or uniqueness violation)'),
  410: err('Invite token invalid, expired, or already consumed'),
  413: err('Request payload or uploaded archive exceeds maximum size limit'),
  416: err('Requested byte range not satisfiable'),
  429: err('Rate limit exceeded — too many requests'),
  502: err('Upstream SMTP relay error'),
  503: err('Database or upstream service temporarily degraded'),
} as const

type ErrCode = keyof typeof ERR

export function q(
  name: string,
  schema: JsonObj,
  required = false,
  inLoc: 'query' | 'path' = 'query',
) {
  return { name, in: inLoc, ...(required ? { required: true } : {}), schema }
}

export function body(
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

export function refBody(name: string, optional = false): JsonObj {
  return {
    required: !optional,
    content: JSON_CONTENT(ref(name)),
  }
}

export function op(
  tag: string,
  summary: string,
  opts: {
    operationId?: string
    auth?: boolean | JsonObj[]
    params?: JsonObj[]
    req?: JsonObj
    ok?: [string, string, JsonObj?]
    errs?: ErrCode[]
    extraResponses?: Record<string, JsonObj>
  } = {},
): JsonObj {
  const [okCode = '200', okDesc = 'Success', okSchema] = opts.ok ?? ['200', 'Success']
  const responses: JsonObj = {
    [okCode]: okSchema
      ? { description: okDesc, content: JSON_CONTENT(okSchema) }
      : { description: okDesc },
    ...opts.extraResponses,
  }
  for (const code of opts.errs ?? []) {
    responses[String(code)] = ERR[code]
  }
  const security =
    opts.auth === false ? undefined : Array.isArray(opts.auth) ? opts.auth : SESSION_SECURITY
  return {
    tags: [tag],
    summary,
    ...(opts.operationId ? { operationId: opts.operationId } : {}),
    ...(security ? { security } : {}),
    ...(opts.params ? { parameters: opts.params } : {}),
    ...(opts.req ? { requestBody: opts.req } : {}),
    responses,
  }
}

export const deletedIdSchema: JsonObj = {
  type: 'object',
  properties: { deleted: { type: 'boolean' }, id: { type: 'string' } },
  required: ['deleted', 'id'],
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

export const fileUploadReq: JsonObj = {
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
}

export const importParseReq: JsonObj = {
  required: true,
  content: {
    ...multipartFile.content,
    ...JSON_CONTENT({ type: 'object', properties: { json: {} }, required: ['json'] }),
  },
}

export const importEntityReq: JsonObj = {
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
}

export const statusPatchBody = body({ isActive: { type: 'boolean' } }, { required: ['isActive'] })

export const userCreateReq = body(
  {
    email: { type: 'string', format: 'email' },
    name: { type: 'string' },
    role: { type: 'string', enum: [...USER_ROLES] },
    password: { type: 'string', minLength: 8, maxLength: 200 },
    sendInvite: { type: 'boolean' },
    useDefaultPassword: { type: 'boolean' },
    companyId: { type: ['string', 'null'] },
    isLecturer: { type: 'boolean' },
    canBookCourses: { type: 'boolean' },
    bio: { type: 'string' },
    headline: { type: 'string' },
    phone: { type: 'string' },
    payoutMode: { type: 'string', enum: [...PAYOUT_MODES] },
    payoutValue: { type: 'integer' },
  },
  { required: ['email', 'name', 'role'] },
)

export const courseCreateReq = body(
  {
    courseCode: { type: 'string' },
    companyId: { type: 'string' },
    lecturerId: { type: ['string', 'null'] },
    title: { type: 'string' },
    description: { type: 'string' },
    className: { type: 'string' },
    labels: { type: 'array', items: { type: 'string' } },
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
)

export const wikiUpsertReq = body(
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
    required: ['slug', 'titleDe', 'titleEn', 'summaryDe', 'summaryEn', 'bodyDe', 'bodyEn'],
  },
)

const INVOICE_URGENCIES = [
  'paid',
  'rejected',
  'overdue',
  'immediate',
  'very_important',
  'due_soon',
  'important',
  'normal',
] as const

export const OPENAPI_TAGS = [
  { name: 'System', description: 'Health check, public defaults, and OpenAPI specification' },
  { name: 'Auth', description: 'Session login, logout, and RAM invite activation (/activate)' },
  {
    name: 'Profile',
    description: 'Current authenticated user profile, bio, avatar, and password change',
  },
  {
    name: 'Users',
    description: 'Management user administration, invite links, locking, and cascading delete',
  },
  { name: 'Companies', description: 'Client companies, locks, deletes, and lecturer blocks' },
  {
    name: 'Lecturers',
    description: 'Lecturer directory, profiles, booking approval, and payout rules',
  },
  {
    name: 'Courses',
    description: 'Course lifecycle, job board claiming, completion, and templates',
  },
  { name: 'Labels', description: 'Course topic labels and company-scoped tag catalog' },
  { name: 'Templates', description: 'Reusable course templates' },
  {
    name: 'Calendar',
    description: 'Personal calendar events, iCalendar (ICS) feed, and token rotation',
  },
  {
    name: 'Files',
    description: 'CV, qualification, invoice, avatar, and shared course script files',
  },
  { name: 'Finance', description: 'Role-scoped financial KPI summaries' },
  { name: 'Invoices', description: 'Lecturer payout invoice submission, editing, and settlement' },
  {
    name: 'Ratings',
    description: 'Lecturer ratings with editing and cross-tenant redaction on profiles',
  },
  {
    name: 'Support',
    description: 'Support tickets, assignee routing, threaded messages, and moderation',
  },
  { name: 'Wiki', description: 'Bilingual knowledge base articles (DE/EN)' },
  {
    name: 'Notifications',
    description: 'In-app notification bell mirrored from email outbox and tender alerts',
  },
  { name: 'Import / Export', description: 'luminovia.v1 JSON and ZIP import/export endpoints' },
  {
    name: 'Admin',
    description: 'Platform settings, SMTP test, dataset reset, audit logs, and outbox job queue',
  },
]

export const OPENAPI_SECURITY_SCHEMES = {
  sessionCookie: {
    type: 'apiKey',
    in: 'cookie',
    name: 'nuxt-auth-session',
    description:
      'Encrypted nuxt-auth-utils session cookie issued by POST /api/auth/login or POST /api/auth/activate.',
  },
  icsTokenQuery: {
    type: 'apiKey',
    in: 'query',
    name: 'token',
    description: 'Per-user ICS calendar feed token rotated via POST /api/calendar/ics-token.',
  },
}

export const OPENAPI_SCHEMAS: Record<string, JsonObj> = {
  ApiError: {
    type: 'object',
    properties: {
      statusCode: { type: 'integer' },
      statusMessage: { type: 'string' },
      data: { type: 'object', additionalProperties: true },
    },
    required: ['statusCode', 'statusMessage'],
  },
  SafeUserDto: {
    type: 'object',
    properties: {
      id: { type: 'string' },
      email: { type: 'string', format: 'email' },
      name: { type: 'string' },
      role: { type: 'string', enum: [...USER_ROLES] },
      companyId: { type: ['string', 'null'] },
      companyName: { type: ['string', 'null'] },
      isLecturer: { type: 'boolean' },
      canBookCourses: { type: 'boolean' },
      bio: { type: 'string' },
      avatarFileId: { type: ['string', 'null'] },
      isActive: { type: 'boolean' },
      sessionVersion: { type: 'integer' },
      icsToken: { type: ['string', 'null'] },
      payoutMode: { type: 'string', enum: [...PAYOUT_MODES] },
      payoutValue: { type: 'integer' },
      createdAt: { type: 'string', format: 'date-time' },
      updatedAt: { type: 'string', format: 'date-time' },
    },
  },
  PublicPlatformDefaultsDto: {
    type: 'object',
    properties: {
      defaultLocale: { type: 'string', enum: ['de', 'en'] },
      defaultColorMode: { type: 'string', enum: ['light', 'dark', 'system'] },
    },
    required: ['defaultLocale', 'defaultColorMode'],
  },
  SystemSettingsDto: {
    type: 'object',
    description: 'Admin platform settings. smtpPass is masked as smtpPassSet.',
    properties: {
      smtpHost: { type: 'string' },
      smtpPort: { type: 'integer', minimum: 1, maximum: 65535 },
      smtpSecure: { type: 'boolean' },
      smtpUser: { type: 'string' },
      smtpPassSet: { type: 'boolean' },
      smtpFrom: { type: 'string' },
      smtpConfigured: { type: 'boolean' },
      defaultLocale: { type: 'string', enum: ['de', 'en'] },
      defaultColorMode: { type: 'string', enum: ['light', 'dark', 'system'] },
      defaultOnboardingPassword: { type: 'string' },
      defaultPlatformShareBps: { type: 'integer', minimum: 0, maximum: 10000 },
      updatedAt: { type: ['string', 'null'], format: 'date-time' },
    },
  },
  InviteResponseDto: {
    type: 'object',
    properties: {
      inviteUrl: { type: 'string', format: 'uri' },
      expiresAt: { type: 'string', format: 'date-time' },
    },
    required: ['inviteUrl', 'expiresAt'],
  },
  JobDto: {
    type: 'object',
    properties: {
      id: { type: 'string' },
      type: { type: 'string' },
      payload: {},
      status: { type: 'string', enum: ['pending', 'processing', 'completed', 'failed'] },
      attempts: { type: 'integer' },
      maxAttempts: { type: 'integer' },
      runAfter: { type: 'string', format: 'date-time' },
      lockedUntil: { type: ['string', 'null'], format: 'date-time' },
      lastError: { type: ['string', 'null'] },
      createdAt: { type: 'string', format: 'date-time' },
      updatedAt: { type: 'string', format: 'date-time' },
    },
  },
  CourseLabelDto: {
    type: 'object',
    properties: {
      id: { type: 'string' },
      name: { type: 'string' },
      tone: { type: 'string', enum: [...LUMINOVIA_TONES] },
      companyId: { type: ['string', 'null'] },
      createdByUserId: { type: ['string', 'null'] },
      createdAt: { type: 'string', format: 'date-time' },
    },
    required: ['id', 'name', 'tone', 'companyId', 'createdByUserId', 'createdAt'],
  },
  CalendarEventDto: {
    type: 'object',
    properties: {
      id: { type: 'string' },
      userId: { type: 'string' },
      title: { type: 'string' },
      description: { type: 'string' },
      startDate: { type: 'string', format: 'date' },
      endDate: { type: 'string', format: 'date' },
      startTime: { type: 'string', example: '09:00' },
      endTime: { type: 'string', example: '10:00' },
      tone: { type: 'string', enum: [...LUMINOVIA_TONES] },
      createdAt: { type: 'string', format: 'date-time' },
      updatedAt: { type: 'string', format: 'date-time' },
    },
    required: [
      'id',
      'userId',
      'title',
      'description',
      'startDate',
      'endDate',
      'startTime',
      'endTime',
      'tone',
      'createdAt',
      'updatedAt',
    ],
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
      'Role-scoped course representation. Company omits lecturer fee/payout/margin/platformSharePercent/internalNotes. Lecturer omits companyPriceCents/marginCents/platformSharePercent/payout rule/internalNotes.',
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
      className: { type: 'string' },
      labels: { type: 'array', items: { type: 'string' } },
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
      platformSharePercent: { type: 'number' },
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
      templateId: { type: ['string', 'null'] },
      templateTitle: { type: ['string', 'null'] },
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
      dueDate: { type: ['string', 'null'], format: 'date' },
      urgency: { type: 'string', enum: [...INVOICE_URGENCIES] },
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
      authorAvatarFileId: { type: ['string', 'null'] },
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
      assignedToUserId: { type: ['string', 'null'] },
      assignedToName: { type: ['string', 'null'] },
      assignedToAvatarFileId: { type: ['string', 'null'] },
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
  NotificationDto: {
    type: 'object',
    properties: {
      id: { type: 'string' },
      userId: { type: 'string' },
      category: { type: 'string', enum: [...NOTIFICATION_CATEGORIES] },
      title: { type: 'string' },
      body: { type: 'string' },
      link: { type: 'string' },
      isRead: { type: 'boolean' },
      readAt: { type: ['string', 'null'], format: 'date-time' },
      createdAt: { type: 'string', format: 'date-time' },
    },
    required: ['id', 'userId', 'category', 'title', 'body', 'link', 'isRead', 'createdAt'],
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
  ChangeRequestDto: {
    type: 'object',
    properties: {
      id: { type: 'string' },
      companyId: { type: 'string' },
      companyName: { type: 'string' },
      requestedByUserId: { type: 'string' },
      requestedByName: { type: 'string' },
      courseId: { type: ['string', 'null'] },
      courseCode: { type: ['string', 'null'] },
      courseTitle: { type: ['string', 'null'] },
      lecturerId: { type: ['string', 'null'] },
      lecturerName: { type: ['string', 'null'] },
      requestType: {
        type: 'string',
        enum: ['remove_lecturer', 'block_lecturer', 'cancel_course', 'update_course'],
      },
      reason: { type: 'string' },
      createdAt: { type: 'string', format: 'date-time' },
    },
    required: ['id', 'companyId', 'companyName', 'requestType', 'reason', 'createdAt'],
  },
  CreateChangeRequestInput: {
    type: 'object',
    properties: {
      courseId: { type: ['string', 'null'] },
      lecturerId: { type: ['string', 'null'] },
      requestType: {
        type: 'string',
        enum: ['remove_lecturer', 'block_lecturer', 'cancel_course', 'update_course'],
      },
      reason: { type: 'string', minLength: 3, maxLength: 2000 },
      patch: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          description: { type: 'string' },
          className: { type: 'string' },
          meetingLink: { type: ['string', 'null'] },
          credentialsProvided: { type: 'boolean' },
        },
      },
    },
    required: ['requestType', 'reason'],
  },
  ResolveChangeRequestInput: {
    type: 'object',
    properties: {
      decision: { type: 'string', enum: ['approve', 'reject'] },
      resolutionNote: { type: 'string', maxLength: 1000 },
    },
    required: ['decision'],
  },
}
