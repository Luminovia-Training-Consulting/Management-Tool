import { z } from 'zod'

export const updateSystemSettingsSchema = z.object({
  smtpHost: z.string().trim().max(255).default(''),
  smtpPort: z.coerce.number().int().min(1).max(65535).default(587),
  smtpSecure: z.boolean().default(false),
  smtpUser: z.string().trim().max(255).default(''),
  smtpPass: z.string().max(500).optional(),
  clearSmtpPass: z.boolean().optional(),
  smtpFrom: z.string().trim().max(255).default('noreply@luminovia.org'),
  defaultLocale: z.enum(['de', 'en']).default('de'),
  defaultColorMode: z.enum(['light', 'dark', 'system']).default('light'),
  defaultOnboardingPassword: z.string().max(200).default(''),
  defaultPlatformShareBps: z.coerce.number().int().min(0).max(10000).default(5000),
})
export type UpdateSystemSettingsInput = z.infer<typeof updateSystemSettingsSchema>

export const smtpTestSchema = z.object({
  to: z.string().trim().email('Bitte geben Sie eine gültige Empfänger-E-Mail-Adresse ein.'),
})
export type SmtpTestInput = z.infer<typeof smtpTestSchema>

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
export type ActivateAccountInput = z.infer<typeof activateAccountSchema>

export const changeOwnPasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Bitte geben Sie Ihr aktuelles Passwort ein.').max(200),
  newPassword: z.string().min(8, 'Das neue Passwort muss mindestens 8 Zeichen lang sein.').max(200),
})
export type ChangeOwnPasswordInput = z.infer<typeof changeOwnPasswordSchema>
