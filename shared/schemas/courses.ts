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

export const createCalendarEventSchema = z
  .object({
    title: z.string().trim().min(1, 'Title is required').max(160),
    description: z.string().trim().max(2000).default(''),
    startDate: isoDateSchema,
    endDate: isoDateSchema,
    startTime: timeHhMmSchema.default('09:00'),
    endTime: timeHhMmSchema.default('10:00'),
    tone: luminoviaToneSchema.default('sky'),
  })
  .refine((event) => event.endDate >= event.startDate, {
    message: 'End date must be on or after start date',
    path: ['endDate'],
  })
export type CreateCalendarEventInput = z.infer<typeof createCalendarEventSchema>

export const updateCalendarEventSchema = z
  .object({
    title: z.string().trim().min(1, 'Title is required').max(160).optional(),
    description: z.string().trim().max(2000).optional(),
    startDate: isoDateSchema.optional(),
    endDate: isoDateSchema.optional(),
    startTime: timeHhMmSchema.optional(),
    endTime: timeHhMmSchema.optional(),
    tone: luminoviaToneSchema.optional(),
  })
  .refine((event) => !event.startDate || !event.endDate || event.endDate >= event.startDate, {
    message: 'End date must be on or after start date',
    path: ['endDate'],
  })
  .refine(
    (event) =>
      event.title !== undefined ||
      event.description !== undefined ||
      event.startDate !== undefined ||
      event.endDate !== undefined ||
      event.startTime !== undefined ||
      event.endTime !== undefined ||
      event.tone !== undefined,
    'At least one calendar event field must be provided',
  )
export type UpdateCalendarEventInput = z.infer<typeof updateCalendarEventSchema>

const CHANGE_REQUEST_TYPES = [
  'remove_lecturer',
  'block_lecturer',
  'cancel_course',
  'update_course',
] as const
export type ChangeRequestType = (typeof CHANGE_REQUEST_TYPES)[number]

const changeRequestPatchSchema = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  description: z.string().trim().max(8000).optional(),
  className: z.string().trim().max(120).optional(),
  meetingLink: z.string().trim().max(500).nullable().optional(),
  credentialsProvided: z.boolean().optional(),
})
type ChangeRequestPatch = z.infer<typeof changeRequestPatchSchema>

export const createChangeRequestSchema = z.object({
  courseId: z.string().trim().min(1).nullable().optional(),
  lecturerId: z.string().trim().min(1).nullable().optional(),
  requestType: z.enum(CHANGE_REQUEST_TYPES),
  reason: z.string().trim().min(3).max(2000),
  patch: changeRequestPatchSchema.optional(),
})
export type CreateChangeRequestInput = z.infer<typeof createChangeRequestSchema>

export const resolveChangeRequestSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  resolutionNote: z.string().trim().max(1000).optional().default(''),
})
export type ResolveChangeRequestInput = z.infer<typeof resolveChangeRequestSchema>

export interface ChangeRequestDto {
  id: string
  companyId: string
  companyName: string
  requestedByUserId: string
  requestedByName: string
  courseId: string | null
  courseCode: string | null
  courseTitle: string | null
  lecturerId: string | null
  lecturerName: string | null
  requestType: ChangeRequestType
  reason: string
  patch?: ChangeRequestPatch
  createdAt: string
}
