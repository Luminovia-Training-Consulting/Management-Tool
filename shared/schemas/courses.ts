import { z } from 'zod'
import {
  accessTypeSchema,
  coursePayoutModeSchema,
  courseStatusSchema,
  isoDateSchema,
  luminoviaToneSchema,
  timeHhMmSchema,
} from './common'

export const courseSessionSchema = z
  .object({
    id: z.string().optional(),
    startDate: isoDateSchema,
    endDate: isoDateSchema,
    startTime: timeHhMmSchema.default('09:00'),
    endTime: timeHhMmSchema.default('17:00'),
    label: z.string().trim().max(160).default(''),
  })
  .refine((s) => s.endDate >= s.startDate, {
    message: 'Session end date must be on or after start date',
    path: ['endDate'],
  })
export type CourseSessionInput = z.infer<typeof courseSessionSchema>

export const createCourseSchema = z.object({
  courseCode: z.string().trim().max(40).optional(),
  companyId: z.string().trim().min(1).optional(),
  lecturerId: z.string().trim().min(1).nullable().optional(),
  templateId: z.string().trim().min(1).nullable().optional(),
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().min(1).max(8000),
  className: z.string().trim().max(120).default(''),
  labels: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
  status: courseStatusSchema.default('draft'),
  requiresExam: z.boolean().default(false),
  requiresCertification: z.boolean().default(false),
  accessType: accessTypeSchema.default('company_credentials'),
  credentialsProvided: z.boolean().default(false),
  meetingLink: z.string().trim().max(500).nullable().optional(),
  companyPriceCents: z.number().int().min(0).max(500_000_000).default(0),
  lecturerPayoutMode: coursePayoutModeSchema.default('auto'),
  lecturerPayoutValue: z.number().int().min(0).max(100_000_000).nullable().optional(),
  internalNotes: z.string().trim().max(4000).default(''),
  sessions: z.array(courseSessionSchema).min(1, 'At least one session date range is required'),
  saveAsTemplate: z.boolean().default(false),
})
export type CreateCourseInput = z.infer<typeof createCourseSchema>

export const updateCourseSchema = z.object({
  companyId: z.string().trim().min(1).optional(),
  lecturerId: z.string().trim().min(1).nullable().optional(),
  title: z.string().trim().min(2).max(200).optional(),
  description: z.string().trim().min(1).max(8000).optional(),
  className: z.string().trim().max(120).optional(),
  labels: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  status: courseStatusSchema.optional(),
  requiresExam: z.boolean().optional(),
  requiresCertification: z.boolean().optional(),
  accessType: accessTypeSchema.optional(),
  credentialsProvided: z.boolean().optional(),
  meetingLink: z.string().trim().max(500).nullable().optional(),
  companyPriceCents: z.number().int().min(0).max(500_000_000).optional(),
  lecturerPayoutMode: coursePayoutModeSchema.optional(),
  lecturerPayoutValue: z.number().int().min(0).max(100_000_000).nullable().optional(),
  internalNotes: z.string().trim().max(4000).optional(),
  sessions: z.array(courseSessionSchema).min(1).optional(),
})
export type UpdateCourseInput = z.infer<typeof updateCourseSchema>

export const claimCourseSchema = z.object({
  confirmTerms: z.literal(true, {
    error: 'You must confirm the course conditions before taking this course',
  }),
})
export type ClaimCourseInput = z.infer<typeof claimCourseSchema>

export const rejectLecturerSchema = z.object({
  reason: z.string().trim().max(500).default(''),
  blockLecturer: z.boolean().default(false),
})
export type RejectLecturerInput = z.infer<typeof rejectLecturerSchema>

export const courseTemplateSchema = z.object({
  companyId: z.string().trim().min(1).optional(),
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().min(1).max(8000),
  className: z.string().trim().max(120).default(''),
  labels: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
  requiresExam: z.boolean().default(false),
  requiresCertification: z.boolean().default(false),
  accessType: accessTypeSchema.default('company_credentials'),
  credentialsProvided: z.boolean().default(false),
  meetingLink: z.string().trim().max(500).nullable().optional(),
  companyPriceCents: z.number().int().min(0).max(500_000_000).default(0),
  lecturerPayoutOverrideMode: coursePayoutModeSchema.default('auto'),
  lecturerPayoutOverrideValue: z.number().int().min(0).max(100_000_000).nullable().optional(),
  defaultSessions: z.array(courseSessionSchema).default([]),
  internalNotes: z.string().trim().max(4000).default(''),
})
export type CourseTemplateInput = z.infer<typeof courseTemplateSchema>

export const publishTemplateSchema = z.object({
  status: z.enum(['draft', 'published', 'assigned']).default('published'),
  lecturerId: z.string().trim().min(1).nullable().optional(),
  sessions: z.array(courseSessionSchema).min(1),
})
export type PublishTemplateInput = z.infer<typeof publishTemplateSchema>

export const createLabelSchema = z.object({
  name: z.string().trim().min(1, 'Label name is required').max(60),
  tone: luminoviaToneSchema.default('blue'),
  companyId: z.string().trim().min(1).nullable().optional(),
})
export type CreateLabelInput = z.infer<typeof createLabelSchema>
