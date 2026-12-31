import { z } from 'zod'

export const EDITABLE_FILE_CATEGORIES = ['cv', 'qualification', 'invoice', 'material'] as const
export type EditableFileCategory = (typeof EDITABLE_FILE_CATEGORIES)[number]

export const updateFileMetadataSchema = z
  .object({
    label: z.string().trim().max(160).optional(),
    category: z.enum(EDITABLE_FILE_CATEGORIES).optional(),
    courseId: z.string().trim().min(1).nullable().optional(),
    templateId: z.string().trim().min(1).nullable().optional(),
  })
  .refine(
    (data) =>
      data.label !== undefined ||
      data.category !== undefined ||
      data.courseId !== undefined ||
      data.templateId !== undefined,
    'At least one file metadata field must be provided',
  )
export type UpdateFileMetadataInput = z.infer<typeof updateFileMetadataSchema>
