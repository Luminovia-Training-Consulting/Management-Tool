import { z } from 'zod'

export const updateSystemSettingsSchema = z.object({
  smtpHost: z.string().trim().max(255).optional(),
  smtpPort: z.coerce.number().int().min(1).max(65535).optional(),
  smtpSecure: z.boolean().optional(),
  smtpUser: z.string().trim().max(255).optional(),
  smtpPass: z.string().max(500).optional(),
  clearSmtpPass: z.boolean().optional(),
  smtpFrom: z.string().trim().max(255).optional(),
  defaultLocale: z.enum(['de', 'en']).optional(),
  defaultColorMode: z.enum(['light', 'dark', 'system']).optional(),
  defaultOnboardingPassword: z
    .string()
    .max(200)
    .refine((v) => v === '' || v.trim().length >= 8, {
      message: 'Das Standard-Passwort muss leer sein oder mindestens 8 Zeichen haben.',
    })
    .optional(),
  defaultPlatformShareBps: z.coerce.number().int().min(0).max(10000).optional(),
})
export type UpdateSystemSettingsInput = z.infer<typeof updateSystemSettingsSchema>

export const smtpTestSchema = z.object({
  to: z.string().trim().email('Bitte geben Sie eine gültige Empfänger-E-Mail-Adresse ein.'),
})

export const resetDatasetSchema = z.object({
  confirmation: z.string().trim(),
  keepWiki: z.boolean().default(true),
  keepSettings: z.boolean().default(true),
})
export type ResetDatasetInput = z.infer<typeof resetDatasetSchema>

export const activateAccountSchema = z.object({
  token: z.string().trim().min(16, 'Ungültiger oder fehlender Einladungstoken.').max(256),
  password: z.string().min(8, 'Das Passwort muss mindestens 8 Zeichen lang sein.').max(200),
  name: z
    .string()
    .trim()
    .min(2, 'Der Name muss mindestens 2 Zeichen lang sein.')
    .max(120)
    .optional(),
})

export const changeOwnPasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Bitte geben Sie Ihr aktuelles Passwort ein.').max(200),
  newPassword: z.string().min(8, 'Das neue Passwort muss mindestens 8 Zeichen lang sein.').max(200),
})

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

export const NOTIFICATION_CATEGORIES = [
  'tender',
  'course',
  'finance',
  'rating',
  'support',
  'system',
] as const

const notificationCategorySchema = z.enum(NOTIFICATION_CATEGORIES)
export type NotificationCategory = z.infer<typeof notificationCategorySchema>

export const listNotificationsQuerySchema = z.object({
  unreadOnly: z.enum(['true', 'false', '1', '0']).optional(),
  category: notificationCategorySchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(40),
})
export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>

export const markNotificationReadSchema = z.object({
  isRead: z.boolean().default(true),
})
