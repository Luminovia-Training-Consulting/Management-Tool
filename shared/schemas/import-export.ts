import { z } from 'zod'
import {
  accessTypeSchema,
  cancellationBillingModeSchema,
  claimModeSchema,
  clientBillingStatusSchema,
  coursePayoutModeSchema,
  courseStatusSchema,
  currencyCodeSchema,
  isoDateSchema,
  isoTimestampSchema,
  isManagementRole,
  isValidPercentBps,
  optionalHttpUrlSchema,
  payoutModeSchema,
} from './common'
import { courseSessionSchema } from './courses'
import { invoiceStatusSchema } from './finance'
import { TICKET_CATEGORIES, TICKET_PRIORITIES, TICKET_STATUSES } from './support'

export const IMPORT_EXPORT_SCHEMA_VERSION = 'luminovia.v1' as const

export const EXPORT_ENTITIES = [
  'courses',
  'templates',
  'companies',
  'lecturers',
  'finance',
  'invoices',
  'logs',
  'ratings',
  'tickets',
  'wiki',
  'bundle',
] as const
export type ExportEntity = (typeof EXPORT_ENTITIES)[number]
export const exportEntitySchema = z.enum(EXPORT_ENTITIES)

export const UNIVERSAL_IMPORT_ENTITIES = [
  'courses',
  'templates',
  'companies',
  'lecturers',
  'invoices',
  'ratings',
  'tickets',
  'wiki',
  'logs',
  'bundle',
] as const
export type UniversalImportEntity = (typeof UNIVERSAL_IMPORT_ENTITIES)[number]
const universalImportEntitySchema = z.enum(UNIVERSAL_IMPORT_ENTITIES)

export const universalEntityImportSchema = z.object({
  schemaVersion: z.literal(IMPORT_EXPORT_SCHEMA_VERSION).optional(),
  entity: universalImportEntitySchema,
  exportedAt: z.string().optional(),
  items: z.array(z.unknown()).max(5000).optional(),
  data: z.unknown().optional(),
})

export const IMPORT_TARGET_MODES = ['draft', 'published', 'assigned', 'template'] as const
export type ImportTargetMode = (typeof IMPORT_TARGET_MODES)[number]
const importTargetModeSchema = z.enum(IMPORT_TARGET_MODES)

const optNullableEmail = z
  .union([z.string().trim().email().max(254), z.literal('')])
  .nullable()
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : undefined))

const optNullTimestamp = isoTimestampSchema.nullable().optional()

export const importCourseItemSchema = z
  .object({
    id: z.string().trim().min(1).max(120).optional(),
    clientKey: z.string().trim().min(1).max(120).optional(),
    sourceFile: z.string().trim().max(260).optional(),
    courseCode: z.string().trim().max(40).optional(),
    status: courseStatusSchema.optional(),
    title: z.string().trim().min(2).max(200),
    description: z.string().trim().min(1).max(8000),
    className: z.string().trim().max(120).default(''),
    labels: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
    currency: currencyCodeSchema.default('EUR'),
    claimMode: claimModeSchema.default('instant'),
    companyCode: z
      .string()
      .trim()
      .max(40)
      .nullable()
      .optional()
      .transform((v) => v ?? undefined),
    companyName: z
      .string()
      .trim()
      .max(160)
      .nullable()
      .optional()
      .transform((v) => v ?? undefined),
    companyId: z.string().trim().min(1).nullable().optional(),
    lecturerEmail: optNullableEmail,
    lecturerName: z
      .string()
      .trim()
      .max(160)
      .nullable()
      .optional()
      .transform((v) => v ?? undefined),
    lecturerId: z.string().trim().min(1).nullable().optional(),
    companyContactPerson: z
      .string()
      .trim()
      .max(160)
      .nullable()
      .optional()
      .transform((v) => v ?? undefined),
    companyContactEmail: optNullableEmail,
    companyPhone: z
      .string()
      .trim()
      .max(80)
      .nullable()
      .optional()
      .transform((v) => v ?? undefined),
    companyAddress: z
      .string()
      .trim()
      .max(300)
      .nullable()
      .optional()
      .transform((v) => v ?? undefined),
    companyDefaultHasCredentials: z.boolean().optional(),
    companyDefaultPayoutMode: coursePayoutModeSchema.optional(),
    companyDefaultPayoutValue: z.number().int().min(0).max(100_000_000).nullable().optional(),
    companyDefaultSeniorPayoutValue: z.number().int().min(0).max(100_000_000).nullable().optional(),
    lecturerRole: z
      .enum(['lecturer', 'senior_lecturer'])
      .nullable()
      .optional()
      .transform((v) => v ?? undefined),
    lecturerPhone: z
      .string()
      .trim()
      .max(80)
      .nullable()
      .optional()
      .transform((v) => v ?? undefined),
    lecturerBio: z
      .string()
      .trim()
      .max(4000)
      .nullable()
      .optional()
      .transform((v) => v ?? undefined),
    lecturerSkills: z.array(z.string().trim().min(1).max(80)).max(40).optional(),
    lecturerProfilePayoutMode: payoutModeSchema.optional(),
    lecturerProfilePayoutValue: z.number().int().min(0).max(100_000_000).optional(),
    requiresExam: z.boolean().default(false),
    requiresCertification: z.boolean().default(false),
    accessType: accessTypeSchema.default('company_credentials'),
    credentialsProvided: z.boolean().default(false),
    meetingLink: optionalHttpUrlSchema(500).nullable().optional(),
    companyPriceCents: z.number().int().min(0).max(500_000_000).default(0),
    lecturerPayoutMode: coursePayoutModeSchema.default('auto'),
    lecturerPayoutValue: z.number().int().min(0).max(100_000_000).nullable().optional(),
    seniorLecturerPayoutValue: z.number().int().min(0).max(100_000_000).nullable().optional(),
    clientBillingStatus: clientBillingStatusSchema.optional(),
    clientInvoicedAt: optNullTimestamp,
    clientPaidAt: optNullTimestamp,
    freeCancellationUntil: isoDateSchema.nullable().optional(),
    cancellationBilling: cancellationBillingModeSchema.optional(),
    deliveryNote: z.string().trim().max(2000).optional(),
    completedAt: optNullTimestamp,
    archivedAt: optNullTimestamp,
    internalNotes: z.string().trim().max(4000).default(''),
    sessions: z.array(courseSessionSchema).min(1).max(366),
    targetMode: importTargetModeSchema.optional(),
  })
  .refine(
    (v) =>
      isValidPercentBps(v.lecturerPayoutMode, v.lecturerPayoutValue, v.seniorLecturerPayoutValue) &&
      isValidPercentBps(
        v.companyDefaultPayoutMode ?? 'auto',
        v.companyDefaultPayoutValue,
        v.companyDefaultSeniorPayoutValue,
      ) &&
      isValidPercentBps(v.lecturerProfilePayoutMode ?? 'fixed', v.lecturerProfilePayoutValue),
    'Percentage payout values cannot exceed 100% (10000 bps)',
  )
export type ImportCourseItem = z.infer<typeof importCourseItemSchema>

const importParseErrorSchema = z.object({
  sourceFile: z.string().trim().max(260),
  index: z.number().int().min(0),
  title: z.string().trim().max(200).optional(),
  message: z.string().trim().min(1).max(1000),
})
export type ImportParseError = z.infer<typeof importParseErrorSchema>

export interface ImportDetectedEntityDto {
  key: string
  label: string
  email?: string
  code?: string
  role?: 'lecturer' | 'senior_lecturer'
  status: 'existing' | 'will_create'
  existingId?: string
  courseCount: number
}

export interface ImportReportItemDto {
  clientKey: string
  sourceFile: string
  title: string
  targetMode: ImportTargetMode | 'parse_error'
  outcome: 'imported' | 'skipped' | 'failed'
  courseCode?: string
  entityId?: string
  companyName?: string
  lecturerName?: string | null
  autoCreatedCompany?: boolean
  autoCreatedCompanyAccount?: boolean
  autoCreatedLecturerAccount?: boolean
  reasonCode?: string
  message: string
}

export interface ImportExecutionReportDto {
  schemaVersion: typeof IMPORT_EXPORT_SCHEMA_VERSION
  entity: 'import_report'
  executedAt: string
  summary: {
    totalCandidates: number
    imported: number
    skipped: number
    failed: number
    createdCompanies: number
    createdCompanyAccounts: number
    createdLecturerAccounts: number
  }
  createdCompanies: Array<{ id: string; code: string; name: string; contactEmail: string }>
  createdAccounts: Array<{
    id: string
    email: string
    name: string
    role: 'company' | 'lecturer' | 'senior_lecturer'
  }>
  items: ImportReportItemDto[]
}

export const importEnvelopeSchema = z.object({
  schemaVersion: z.literal(IMPORT_EXPORT_SCHEMA_VERSION).optional(),
  entity: z.string().optional(),
  exportedAt: z.string().optional(),
  items: z.array(importCourseItemSchema).max(5000).optional(),
  courses: z.array(importCourseItemSchema).max(5000).optional(),
})

const executeImportItemSchema = importCourseItemSchema.extend({
  selected: z.boolean().default(true),
  overrideCompanyId: z.string().trim().min(1).nullable().optional(),
  overrideLecturerId: z.string().trim().min(1).nullable().optional(),
  overrideTargetMode: importTargetModeSchema.optional(),
})

export const executeImportRequestSchema = z.object({
  globalTargetMode: importTargetModeSchema.optional(),
  globalCompanyId: z.string().trim().min(1).nullable().optional(),
  globalLecturerId: z.string().trim().min(1).nullable().optional(),
  ignoreFileLecturers: z.boolean().default(false),
  autoCreateCompanies: z.boolean().default(true),
  autoCreateCompanyAccounts: z.boolean().default(false),
  autoCreateLecturers: z.boolean().default(false),
  skipDuplicates: z.boolean().default(false),
  continueOnError: z.boolean().default(false),
  initialParseErrors: z.array(importParseErrorSchema).max(500).default([]),
  items: z.array(executeImportItemSchema).min(1).max(500),
})
export type ExecuteImportRequest = z.infer<typeof executeImportRequestSchema>
export type ExecuteImportRequestInput = z.input<typeof executeImportRequestSchema>

export const SAMPLE_COURSE_IMPORT_JSON = {
  schemaVersion: IMPORT_EXPORT_SCHEMA_VERSION,
  entity: 'courses',
  items: [
    {
      title: 'TypeScript & Nuxt 4 Architektur',
      description: 'Praxis-Workshop zu Nuxt 4, Tailwind CSS v4, Drizzle ORM und Bun SQLite.',
      requiresExam: true,
      requiresCertification: true,
      accessType: 'meeting_link',
      credentialsProvided: false,
      meetingLink: 'https://meet.luminovia.example/ts-nuxt4',
      companyPriceCents: 400000,
      lecturerPayoutMode: 'auto',
      sessions: [
        {
          startDate: '2027-03-15',
          endDate: '2027-03-16',
          startTime: '09:00',
          endTime: '16:30',
          label: 'Modul 1 & 2',
        },
      ],
    },
  ],
}

const optId = z.string().trim().min(1).max(120).optional()
const optNullId = z.string().trim().min(1).max(120).nullable().optional()
const optEmail = z.union([z.string().trim().email().max(254), z.literal('')]).optional()

export const importInvoiceItemSchema = z.object({
  id: optId,
  invoiceNumber: z.string().trim().min(1).max(80),
  lecturerId: optNullId,
  lecturerEmail: optEmail,
  courseId: optNullId,
  courseCode: z.string().trim().max(40).nullable().optional(),
  fileId: optNullId,
  currency: currencyCodeSchema.default('EUR'),
  amountCents: z.number().int().min(1).max(500_000_000),
  status: invoiceStatusSchema.default('open'),
  dueDate: isoDateSchema.nullable().optional(),
  notes: z.string().trim().max(1000).default(''),
  checkedAt: optNullTimestamp,
  checkedByUserId: optNullId,
  paidAt: optNullTimestamp,
  paidByUserId: optNullId,
  createdAt: isoTimestampSchema.optional(),
  updatedAt: isoTimestampSchema.optional(),
})

export const importRatingItemSchema = z.object({
  id: optId,
  lecturerId: z.string().trim().min(1).optional(),
  lecturerEmail: optEmail,
  companyId: optNullId,
  courseId: optNullId,
  courseCode: z.string().trim().max(40).nullable().optional(),
  authorUserId: optNullId,
  authorName: z.string().trim().max(160).optional(),
  stars: z.number().int().min(1).max(5),
  comment: z.string().trim().min(1).max(2000),
  createdAt: isoTimestampSchema.optional(),
})

export const importTicketItemSchema = z.object({
  id: optId,
  ticketCode: z.string().trim().max(40).optional(),
  authorUserId: z.string().trim().min(1).optional(),
  assignedToUserId: optNullId,
  subject: z.string().trim().min(2).max(200),
  category: z.enum(TICKET_CATEGORIES).default('course'),
  priority: z.enum(TICKET_PRIORITIES).default('normal'),
  status: z.enum(TICKET_STATUSES).default('open'),
  createdAt: isoTimestampSchema.optional(),
  updatedAt: isoTimestampSchema.optional(),
  messages: z
    .array(
      z.object({
        id: optId,
        authorUserId: optNullId,
        authorName: z.string().trim().max(160).optional(),
        authorRole: z.string().trim().max(40).optional(),
        body: z.string().trim().min(1).max(5000),
        createdAt: isoTimestampSchema.optional(),
      }),
    )
    .max(500)
    .optional(),
})

export const importLogItemSchema = z.object({
  id: optId,
  actorUserId: z
    .string()
    .trim()
    .max(120)
    .nullable()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null)),
  actorEmail: z.string().trim().min(1).max(200).default('imported@luminovia.system'),
  actorRole: z.string().trim().min(1).max(40).default('system'),
  action: z.string().trim().min(1).max(120),
  entityType: z.string().trim().min(1).max(120),
  entityId: z.string().trim().min(1).max(200),
  summary: z.string().trim().min(1).max(1000),
  details: z.record(z.string(), z.unknown()).optional(),
  detailsJson: z.string().max(32_768).optional(),
  createdAt: isoTimestampSchema.optional(),
})

export const importLecturerItemSchema = z
  .object({
    id: optId,
    email: z.string().trim().email().max(254),
    name: z.string().trim().min(2).max(160),
    role: z.enum(['lecturer', 'senior_lecturer', 'admin', 'manager']).optional(),
    isActive: z.boolean().default(true),
    canBookCourses: z.boolean().optional(),
    headline: z.string().trim().max(240).default(''),
    bio: z.string().trim().max(4000).default(''),
    qualificationsText: z.string().trim().max(4000).default(''),
    skills: z.array(z.string().trim().min(1).max(80)).max(40).default([]),
    phone: z.string().trim().max(80).default(''),
    city: z.string().trim().max(120).default(''),
    website: optionalHttpUrlSchema(300).default(''),
    payoutMode: payoutModeSchema.optional(),
    payoutValue: z.number().int().min(0).max(100_000_000).optional(),
  })
  .refine(
    (v) =>
      isValidPercentBps(
        v.payoutMode ?? (isManagementRole(v.role ?? 'lecturer') ? 'fixed' : 'percent'),
        v.payoutValue,
      ),
    'Percentage payout value cannot exceed 100% (10000 bps)',
  )
