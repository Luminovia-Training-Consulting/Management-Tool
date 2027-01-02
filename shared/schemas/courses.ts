import { z } from 'zod'
import {
  accessTypeSchema,
  calendarEventKindSchema,
  cancellationBillingModeSchema,
  claimModeSchema,
  clientBillingStatusSchema,
  coursePayoutModeSchema,
  courseStatusSchema,
  currencyCodeSchema,
  isoDateSchema,
  luminoviaToneSchema,
  optionalHttpUrlSchema,
  timeHhMmSchema,
} from './common'

const MAX_SESSIONS = 366

export const courseSessionSchema = z
  .object({
    id: z.string().trim().min(1).max(120).optional(),
    startDate: isoDateSchema,
    endDate: isoDateSchema,
    startTime: timeHhMmSchema.default('09:00'),
    endTime: timeHhMmSchema.default('17:00'),
    label: z.string().trim().max(160).default(''),
    lecturerId: z.string().trim().min(1).nullable().optional(),
  })
  .refine((s) => s.endDate >= s.startDate, {
    message: 'Session end date must be on or after start date',
    path: ['endDate'],
  })
  .refine((s) => s.endDate > s.startDate || s.endTime > s.startTime, {
    message: 'End time must be after start time on single-day entries',
    path: ['endTime'],
  })
export type CourseSessionInput = z.infer<typeof courseSessionSchema>

export const createCourseSchema = z
  .object({
    courseCode: z.string().trim().max(40).optional(),
    companyId: z.string().trim().min(1).optional(),
    lecturerId: z.string().trim().min(1).nullable().optional(),
    templateId: z.string().trim().min(1).nullable().optional(),
    cloneFromCourseId: z.string().trim().min(1).nullable().optional(),
    title: z.string().trim().min(2).max(200),
    description: z.string().trim().min(1).max(8000),
    className: z.string().trim().max(120).default(''),
    labels: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
    status: courseStatusSchema.default('draft'),
    currency: currencyCodeSchema.default('EUR'),
    claimMode: claimModeSchema.default('instant'),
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
    freeCancellationUntil: isoDateSchema.nullable().optional(),
    cancellationBilling: cancellationBillingModeSchema.optional(),
    deliveryNote: z.string().trim().max(2000).optional(),
    internalNotes: z.string().trim().max(4000).default(''),
    sessions: z
      .array(courseSessionSchema)
      .min(1, 'At least one session date range is required')
      .max(MAX_SESSIONS),
    saveAsTemplate: z.boolean().default(false),
  })
  .refine(
    (v) =>
      v.lecturerPayoutMode !== 'percent' ||
      ((v.lecturerPayoutValue ?? 0) <= 10000 && (v.seniorLecturerPayoutValue ?? 0) <= 10000),
    'Percentage payout values cannot exceed 100% (10000 bps)',
  )
  .refine(
    (v) => {
      if (!v.freeCancellationUntil || v.sessions.length === 0) return true
      const earliest = v.sessions.map((s) => s.startDate).sort()[0]
      return !earliest || v.freeCancellationUntil <= earliest
    },
    {
      message: 'Free cancellation deadline cannot be after the course start date',
      path: ['freeCancellationUntil'],
    },
  )
export type CreateCourseInput = z.infer<typeof createCourseSchema>

export const updateCourseSchema = z
  .object({
    companyId: z.string().trim().min(1).optional(),
    lecturerId: z.string().trim().min(1).nullable().optional(),
    title: z.string().trim().min(2).max(200).optional(),
    description: z.string().trim().min(1).max(8000).optional(),
    className: z.string().trim().max(120).optional(),
    labels: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
    status: courseStatusSchema.optional(),
    currency: currencyCodeSchema.optional(),
    claimMode: claimModeSchema.optional(),
    requiresExam: z.boolean().optional(),
    requiresCertification: z.boolean().optional(),
    accessType: accessTypeSchema.optional(),
    credentialsProvided: z.boolean().optional(),
    meetingLink: optionalHttpUrlSchema(500).nullable().optional(),
    companyPriceCents: z.number().int().min(0).max(500_000_000).optional(),
    lecturerPayoutMode: coursePayoutModeSchema.optional(),
    lecturerPayoutValue: z.number().int().min(0).max(100_000_000).nullable().optional(),
    seniorLecturerPayoutValue: z.number().int().min(0).max(100_000_000).nullable().optional(),
    clientBillingStatus: clientBillingStatusSchema.optional(),
    freeCancellationUntil: isoDateSchema.nullable().optional(),
    cancellationBilling: cancellationBillingModeSchema.optional(),
    deliveryNote: z.string().trim().max(2000).optional(),
    internalNotes: z.string().trim().max(4000).optional(),
    sessions: z.array(courseSessionSchema).min(1).max(MAX_SESSIONS).optional(),
  })
  .refine(
    (v) =>
      v.lecturerPayoutMode !== 'percent' ||
      ((v.lecturerPayoutValue ?? 0) <= 10000 && (v.seniorLecturerPayoutValue ?? 0) <= 10000),
    'Percentage payout values cannot exceed 100% (10000 bps)',
  )
  .refine(
    (v) => {
      if (!v.freeCancellationUntil || !v.sessions || v.sessions.length === 0) return true
      const earliest = v.sessions.map((s) => s.startDate).sort()[0]
      return !earliest || v.freeCancellationUntil <= earliest
    },
    {
      message: 'Free cancellation deadline cannot be after the course start date',
      path: ['freeCancellationUntil'],
    },
  )
export type UpdateCourseInput = z.infer<typeof updateCourseSchema>

export const bulkDeleteCoursesSchema = z.object({
  ids: z.array(z.string().trim().min(1)).min(1).max(200),
})

export const bulkPublishCoursesSchema = z.object({
  ids: z.array(z.string().trim().min(1)).min(1).max(200),
  status: z.literal('published').default('published'),
})

export const claimCourseSchema = z.object({
  confirmTerms: z.literal(true, {
    error: 'You must confirm the course conditions before taking this course',
  }),
})
export type ClaimCourseInput = z.infer<typeof claimCourseSchema>

export const cancelCourseSchema = z.object({
  reason: z.string().trim().max(500).optional().default(''),
})

export const completeCourseSchema = z.object({
  deliveryNote: z.string().trim().max(2000).optional(),
})
export type CompleteCourseInput = z.infer<typeof completeCourseSchema>

export const applyCourseSchema = z.object({
  note: z.string().trim().max(1000).optional().default(''),
  withdraw: z.boolean().optional().default(false),
})
export type ApplyCourseInput = z.infer<typeof applyCourseSchema>

export const resolveCourseApplicantSchema = z.object({
  lecturerId: z.string().trim().min(1),
  decision: z.enum(['approve', 'reject']),
  note: z.string().trim().max(500).optional().default(''),
})
export type ResolveCourseApplicantInput = z.infer<typeof resolveCourseApplicantSchema>

export const payoutSplitItemSchema = z.object({
  lecturerId: z.string().trim().min(1),
  amountCents: z.number().int().min(0).max(100_000_000),
  days: z.number().int().min(0).max(366).optional(),
  note: z.string().trim().max(300).optional().default(''),
})

export const substituteSessionsSchema = z.object({
  sessionIds: z.array(z.string().trim().min(1)).min(1).max(MAX_SESSIONS),
  substituteLecturerId: z.string().trim().min(1).nullable(),
  splits: z.array(payoutSplitItemSchema).max(20).optional(),
})
export type SubstituteSessionsInput = z.infer<typeof substituteSessionsSchema>

export const archiveCourseSchema = z
  .object({
    archived: z.boolean().optional(),
    stornoMode: z.enum(['billable', 'no_fee']).optional(),
    reason: z.string().trim().max(500).optional().default(''),
  })
  .refine((v) => v.archived !== undefined || v.stornoMode !== undefined, {
    message: 'Either archived or stornoMode must be specified',
  })
export type ArchiveCourseInput = z.infer<typeof archiveCourseSchema>

export const updateCourseBillingSchema = z.object({
  clientBillingStatus: clientBillingStatusSchema,
})

export const rejectLecturerSchema = z.object({
  reason: z.string().trim().max(500).default(''),
  blockLecturer: z.boolean().default(false),
})
export type RejectLecturerInput = z.infer<typeof rejectLecturerSchema>

export const courseTemplateSchema = z
  .object({
    companyId: z.string().trim().min(1).optional(),
    title: z.string().trim().min(2).max(200),
    description: z.string().trim().min(1).max(8000),
    className: z.string().trim().max(120).default(''),
    labels: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
    currency: currencyCodeSchema.default('EUR'),
    claimMode: claimModeSchema.default('instant'),
    requiresExam: z.boolean().default(false),
    requiresCertification: z.boolean().default(false),
    accessType: accessTypeSchema.default('company_credentials'),
    credentialsProvided: z.boolean().default(false),
    meetingLink: optionalHttpUrlSchema(500).nullable().optional(),
    companyPriceCents: z.number().int().min(0).max(500_000_000).default(0),
    lecturerPayoutOverrideMode: coursePayoutModeSchema.default('auto'),
    lecturerPayoutOverrideValue: z.number().int().min(0).max(100_000_000).nullable().optional(),
    seniorLecturerPayoutOverrideValue: z
      .number()
      .int()
      .min(0)
      .max(100_000_000)
      .nullable()
      .optional(),
    defaultSessions: z.array(courseSessionSchema).max(MAX_SESSIONS).default([]),
    internalNotes: z.string().trim().max(4000).default(''),
  })
  .refine(
    (v) =>
      v.lecturerPayoutOverrideMode !== 'percent' ||
      ((v.lecturerPayoutOverrideValue ?? 0) <= 10000 &&
        (v.seniorLecturerPayoutOverrideValue ?? 0) <= 10000),
    'Percentage payout values cannot exceed 100% (10000 bps)',
  )
export type CourseTemplateInput = z.infer<typeof courseTemplateSchema>

export const updateCourseTemplateSchema = z
  .object({
    companyId: z.string().trim().min(1).optional(),
    title: z.string().trim().min(2).max(200).optional(),
    description: z.string().trim().min(1).max(8000).optional(),
    className: z.string().trim().max(120).optional(),
    labels: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
    currency: currencyCodeSchema.optional(),
    claimMode: claimModeSchema.optional(),
    requiresExam: z.boolean().optional(),
    requiresCertification: z.boolean().optional(),
    accessType: accessTypeSchema.optional(),
    credentialsProvided: z.boolean().optional(),
    meetingLink: optionalHttpUrlSchema(500).nullable().optional(),
    companyPriceCents: z.number().int().min(0).max(500_000_000).optional(),
    lecturerPayoutOverrideMode: coursePayoutModeSchema.optional(),
    lecturerPayoutOverrideValue: z.number().int().min(0).max(100_000_000).nullable().optional(),
    seniorLecturerPayoutOverrideValue: z
      .number()
      .int()
      .min(0)
      .max(100_000_000)
      .nullable()
      .optional(),
    defaultSessions: z.array(courseSessionSchema).max(MAX_SESSIONS).optional(),
    internalNotes: z.string().trim().max(4000).optional(),
  })
  .refine(
    (obj) => Object.values(obj).some((v) => v !== undefined),
    'At least one template field must be provided',
  )
  .refine(
    (v) =>
      v.lecturerPayoutOverrideMode !== 'percent' ||
      ((v.lecturerPayoutOverrideValue ?? 0) <= 10000 &&
        (v.seniorLecturerPayoutOverrideValue ?? 0) <= 10000),
    'Percentage payout values cannot exceed 100% (10000 bps)',
  )

export const publishTemplateSchema = z.object({
  status: z.enum(['draft', 'published', 'assigned']).default('published'),
  lecturerId: z.string().trim().min(1).nullable().optional(),
  sessions: z.array(courseSessionSchema).min(1).max(MAX_SESSIONS),
})
export type PublishTemplateInput = z.infer<typeof publishTemplateSchema>

export const createLabelSchema = z.object({
  name: z.string().trim().min(1, 'Label name is required').max(60),
  tone: luminoviaToneSchema.optional(),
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
    tone: luminoviaToneSchema.optional(),
    kind: calendarEventKindSchema.optional(),
    isBlackout: z.boolean().optional(),
  })
  .refine((event) => event.endDate >= event.startDate, {
    message: 'End date must be on or after start date',
    path: ['endDate'],
  })
  .refine((event) => event.endDate > event.startDate || event.endTime > event.startTime, {
    message: 'End time must be after start time on single-day entries',
    path: ['endTime'],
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
    kind: calendarEventKindSchema.optional(),
    isBlackout: z.boolean().optional(),
  })
  .refine((event) => !event.startDate || !event.endDate || event.endDate >= event.startDate, {
    message: 'End date must be on or after start date',
    path: ['endDate'],
  })
  .refine(
    (event) =>
      !event.startDate ||
      !event.endDate ||
      !event.startTime ||
      !event.endTime ||
      event.endDate > event.startDate ||
      event.endTime > event.startTime,
    {
      message: 'End time must be after start time on single-day entries',
      path: ['endTime'],
    },
  )
  .refine(
    (event) =>
      event.title !== undefined ||
      event.description !== undefined ||
      event.startDate !== undefined ||
      event.endDate !== undefined ||
      event.startTime !== undefined ||
      event.endTime !== undefined ||
      event.tone !== undefined ||
      event.kind !== undefined ||
      event.isBlackout !== undefined,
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
  description: z.string().trim().min(1).max(8000).optional(),
  className: z.string().trim().max(120).optional(),
  accessType: accessTypeSchema.optional(),
  requiresExam: z.boolean().optional(),
  requiresCertification: z.boolean().optional(),
  meetingLink: optionalHttpUrlSchema(500).nullable().optional(),
  credentialsProvided: z.boolean().optional(),
  sessions: z.array(courseSessionSchema).min(1).max(MAX_SESSIONS).optional(),
})
type ChangeRequestPatch = z.infer<typeof changeRequestPatchSchema>

export const createChangeRequestSchema = z
  .object({
    courseId: z.string().trim().min(1).nullable().optional(),
    lecturerId: z.string().trim().min(1).nullable().optional(),
    requestType: z.enum(CHANGE_REQUEST_TYPES),
    reason: z.string().trim().min(3).max(2000),
    patch: changeRequestPatchSchema.optional(),
  })
  .superRefine((val, ctx) => {
    if (
      (val.requestType === 'remove_lecturer' ||
        val.requestType === 'cancel_course' ||
        val.requestType === 'update_course') &&
      !val.courseId
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'courseId is required for this request type',
        path: ['courseId'],
      })
    }
    if (val.requestType === 'block_lecturer' && !val.lecturerId && !val.courseId) {
      ctx.addIssue({
        code: 'custom',
        message: 'lecturerId or courseId is required to block a lecturer',
        path: ['lecturerId'],
      })
    }
    if (
      val.requestType === 'update_course' &&
      (!val.patch || Object.values(val.patch).every((v) => v === undefined))
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'At least one patch field is required for update_course',
        path: ['patch'],
      })
    }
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
