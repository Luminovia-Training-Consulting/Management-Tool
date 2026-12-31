import { z } from 'zod'
import { accessTypeSchema, coursePayoutModeSchema } from './common'
import { courseSessionSchema } from './courses'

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
export const universalImportEntitySchema = z.enum(UNIVERSAL_IMPORT_ENTITIES)

export const universalEntityImportSchema = z.object({
  schemaVersion: z.literal(IMPORT_EXPORT_SCHEMA_VERSION).optional(),
  entity: universalImportEntitySchema,
  exportedAt: z.string().optional(),
  items: z.array(z.unknown()).optional(),
  data: z.unknown().optional(),
})
export type UniversalEntityImportInput = z.infer<typeof universalEntityImportSchema>

export const IMPORT_TARGET_MODES = ['draft', 'published', 'assigned', 'template'] as const
export type ImportTargetMode = (typeof IMPORT_TARGET_MODES)[number]
export const importTargetModeSchema = z.enum(IMPORT_TARGET_MODES)

export const importCourseItemSchema = z.object({
  clientKey: z.string().trim().min(1).max(120).optional(),
  sourceFile: z.string().trim().max(260).optional(),
  courseCode: z.string().trim().max(40).optional(),
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().min(1).max(8000),
  className: z.string().trim().max(120).default(''),
  labels: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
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
  lecturerEmail: z
    .string()
    .trim()
    .email()
    .nullable()
    .optional()
    .transform((v) => v ?? undefined),
  lecturerName: z
    .string()
    .trim()
    .max(160)
    .nullable()
    .optional()
    .transform((v) => v ?? undefined),
  lecturerId: z.string().trim().min(1).nullable().optional(),
  requiresExam: z.boolean().default(false),
  requiresCertification: z.boolean().default(false),
  accessType: accessTypeSchema.default('company_credentials'),
  credentialsProvided: z.boolean().default(false),
  meetingLink: z.string().trim().max(500).nullable().optional(),
  companyPriceCents: z.number().int().min(0).max(500_000_000).default(0),
  lecturerPayoutMode: coursePayoutModeSchema.default('auto'),
  lecturerPayoutValue: z.number().int().min(0).max(100_000_000).nullable().optional(),
  internalNotes: z.string().trim().max(4000).default(''),
  sessions: z.array(courseSessionSchema).min(1),
  targetMode: importTargetModeSchema.optional(),
})
export type ImportCourseItem = z.infer<typeof importCourseItemSchema>

export const importEnvelopeSchema = z.object({
  schemaVersion: z.literal(IMPORT_EXPORT_SCHEMA_VERSION).optional(),
  entity: z.string().optional(),
  exportedAt: z.string().optional(),
  items: z.array(importCourseItemSchema).optional(),
  courses: z.array(importCourseItemSchema).optional(),
})

export const executeImportItemSchema = importCourseItemSchema.extend({
  selected: z.boolean().default(true),
  overrideCompanyId: z.string().trim().min(1).nullable().optional(),
  overrideLecturerId: z.string().trim().min(1).nullable().optional(),
  overrideTargetMode: importTargetModeSchema.optional(),
})
export type ExecuteImportItem = z.infer<typeof executeImportItemSchema>

export const executeImportRequestSchema = z.object({
  globalTargetMode: importTargetModeSchema.default('draft'),
  globalCompanyId: z.string().trim().min(1).nullable().optional(),
  globalLecturerId: z.string().trim().min(1).nullable().optional(),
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
