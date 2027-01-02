import { z } from 'zod'
import {
  coursePayoutModeSchema,
  luminoviaToneSchema,
  optionalHttpUrlSchema,
  payoutModeSchema,
  userRoleSchema,
} from './common'

const nonBlankPasswordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(200)
  .refine((v) => v.trim().length > 0, 'Password cannot consist only of whitespace')

export const loginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address').max(254),
  password: z.string().min(1, 'Password is required').max(200),
  rememberMe: z.boolean().optional().default(true),
})

export const createUserSchema = z
  .object({
    email: z.string().trim().email('Please enter a valid email address').max(254),
    name: z.string().trim().min(2).max(120),
    role: userRoleSchema,
    password: nonBlankPasswordSchema.optional(),
    sendInvite: z.boolean().optional(),
    useDefaultPassword: z.boolean().optional(),
    companyId: z.string().trim().min(1).nullable().optional(),
    isLecturer: z.boolean().optional(),
    canBookCourses: z.boolean().optional(),
    bio: z.string().trim().max(1000).optional(),
    headline: z.string().trim().max(200).optional(),
    phone: z.string().trim().max(60).optional(),
    payoutMode: payoutModeSchema.optional(),
    payoutValue: z.number().int().min(0).max(100_000_000).optional(),
  })
  .refine(
    (data) => {
      const effectiveMode =
        data.payoutMode ?? (data.role === 'admin' || data.role === 'manager' ? 'fixed' : 'percent')
      return (
        data.payoutValue === undefined || effectiveMode !== 'percent' || data.payoutValue <= 10000
      )
    },
    { message: 'Percent payout cannot exceed 10000 bps (100%)', path: ['payoutValue'] },
  )
  .transform((data) => ({
    ...data,
    sendInvite: data.sendInvite ?? !data.password,
  }))
export type CreateUserInput = z.input<typeof createUserSchema>

export const updateAdminUserSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address').max(254).optional(),
  name: z.string().trim().min(2).max(120).optional(),
  role: userRoleSchema.optional(),
  companyId: z.string().trim().min(1).nullable().optional(),
  isLecturer: z.boolean().optional(),
  canBookCourses: z.boolean().optional(),
  bio: z.string().trim().max(1000).optional(),
  password: nonBlankPasswordSchema.optional(),
})
export type UpdateAdminUserInput = z.infer<typeof updateAdminUserSchema>

export const updateAccountStatusSchema = z.object({
  isActive: z.boolean(),
})

export const updateBasicProfileSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  bio: z.string().trim().max(1000).optional(),
})
export type UpdateBasicProfileInput = z.infer<typeof updateBasicProfileSchema>

export const updateLecturerProfileSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  headline: z.string().trim().max(200).optional(),
  bio: z.string().trim().max(4000).optional(),
  qualificationsText: z.string().trim().max(4000).optional(),
  skills: z.array(z.string().trim().min(1).max(60)).max(40).optional(),
  phone: z.string().trim().max(60).optional(),
  city: z.string().trim().max(120).optional(),
  website: optionalHttpUrlSchema(300).optional(),
  canBookCourses: z.boolean().optional(),
})
export type UpdateLecturerProfileInput = z.infer<typeof updateLecturerProfileSchema>

export const updateLecturerPayoutSchema = z
  .object({
    payoutMode: payoutModeSchema,
    payoutValue: z.number().int().min(0).max(100_000_000),
    canBookCourses: z.boolean().optional(),
  })
  .refine((data) => data.payoutMode !== 'percent' || data.payoutValue <= 10000, {
    message: 'Percent payout cannot exceed 10000 bps (100%)',
    path: ['payoutValue'],
  })
export type UpdateLecturerPayoutInput = z.infer<typeof updateLecturerPayoutSchema>

const companyCodeSchema = z
  .string()
  .trim()
  .min(2)
  .max(24)
  .regex(/^[A-Za-z0-9-]+$/, 'Code may only contain letters, digits, and hyphens')

export const createCompanySchema = z
  .object({
    code: companyCodeSchema,
    name: z.string().trim().min(2).max(160),
    labelTone: luminoviaToneSchema.optional(),
    contactPerson: z.string().trim().min(2).max(120),
    contactEmail: z.string().trim().email().max(254),
    phone: z.string().trim().max(60).default(''),
    website: optionalHttpUrlSchema(300).nullable().optional(),
    address: z.string().trim().max(300).nullable().optional(),
    description: z.string().trim().max(2000).default(''),
    defaultHasCredentials: z.boolean().default(false),
    defaultLecturerPayoutMode: coursePayoutModeSchema.default('auto'),
    defaultLecturerPayoutValue: z.number().int().min(0).max(100_000_000).nullable().optional(),
    defaultSeniorPayoutValue: z.number().int().min(0).max(100_000_000).nullable().optional(),
  })
  .refine(
    (v) =>
      v.defaultLecturerPayoutMode !== 'percent' ||
      ((v.defaultLecturerPayoutValue ?? 0) <= 10000 && (v.defaultSeniorPayoutValue ?? 0) <= 10000),
    'Percentage payout values cannot exceed 100% (10000 bps)',
  )
export type CreateCompanyInput = z.infer<typeof createCompanySchema>

export const updateCompanySchema = z
  .object({
    code: companyCodeSchema.optional(),
    name: z.string().trim().min(2).max(160).optional(),
    labelTone: luminoviaToneSchema.optional(),
    contactPerson: z.string().trim().min(2).max(120).optional(),
    contactEmail: z.string().trim().email().max(254).optional(),
    phone: z.string().trim().max(60).optional(),
    website: optionalHttpUrlSchema(300).nullable().optional(),
    address: z.string().trim().max(300).nullable().optional(),
    description: z.string().trim().max(2000).optional(),
    defaultHasCredentials: z.boolean().optional(),
    defaultLecturerPayoutMode: coursePayoutModeSchema.optional(),
    defaultLecturerPayoutValue: z.number().int().min(0).max(100_000_000).nullable().optional(),
    defaultSeniorPayoutValue: z.number().int().min(0).max(100_000_000).nullable().optional(),
  })
  .refine(
    (v) =>
      v.defaultLecturerPayoutMode !== 'percent' ||
      ((v.defaultLecturerPayoutValue ?? 0) <= 10000 && (v.defaultSeniorPayoutValue ?? 0) <= 10000),
    'Percentage payout values cannot exceed 100% (10000 bps)',
  )
export type UpdateCompanyInput = z.infer<typeof updateCompanySchema>

export const blockLecturerSchema = z.object({
  lecturerId: z.string().trim().min(1),
  reason: z.string().trim().max(500).default(''),
})
export type BlockLecturerInput = z.infer<typeof blockLecturerSchema>
