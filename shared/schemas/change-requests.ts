import { z } from 'zod'

export const CHANGE_REQUEST_TYPES = [
  'remove_lecturer',
  'block_lecturer',
  'cancel_course',
  'update_course',
] as const
export type ChangeRequestType = (typeof CHANGE_REQUEST_TYPES)[number]

export const changeRequestPatchSchema = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  description: z.string().trim().max(8000).optional(),
  className: z.string().trim().max(120).optional(),
  meetingLink: z.string().trim().max(500).nullable().optional(),
  credentialsProvided: z.boolean().optional(),
})
export type ChangeRequestPatch = z.infer<typeof changeRequestPatchSchema>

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
