import { z } from 'zod'
import { luminoviaToneSchema, payoutModeSchema, userRoleSchema } from './common'

export const loginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
  rememberMe: z.boolean().optional().default(true),
})
export type LoginInput = z.input<typeof loginSchema>

export const createUserSchema = z
  .object({
    email: z.string().trim().email('Please enter a valid email address'),
    name: z.string().trim().min(2).max(120),
    role: userRoleSchema,
    password: z.string().min(8, 'Password must be at least 8 characters').max(200).optional(),
    sendInvite: z.boolean().optional(),
    useDefaultPassword: z.boolean().optional(),
    companyId: z.string().trim().min(1).nullable().optional(),
    isLecturer: z.boolean().optional(),
    canBookCourses: z.boolean().optional(),
    bio: z.string().trim().max(1000).optional(),
    headline: z.string().trim().max(200).optional(),
    phone: z.string().trim().max(60).optional(),
    payoutMode: payoutModeSchema.optional(),
    payoutValue: z.number().int().min(0).optional(),
  })
  .transform((data) => ({
    ...data,
    sendInvite: data.sendInvite ?? !data.password,
  }))
export type CreateUserInput = z.input<typeof createUserSchema>

export const updateAdminUserSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address').optional(),
  name: z.string().trim().min(2).max(120).optional(),
  role: userRoleSchema.optional(),
  companyId: z.string().trim().min(1).nullable().optional(),
  isLecturer: z.boolean().optional(),
  canBookCourses: z.boolean().optional(),
  bio: z.string().trim().max(1000).optional(),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200).optional(),
})
export type UpdateAdminUserInput = z.infer<typeof updateAdminUserSchema>

export const updateAccountStatusSchema = z.object({
  isActive: z.boolean(),
})
export type UpdateAccountStatusInput = z.infer<typeof updateAccountStatusSchema>

export const updateBasicProfileSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  bio: z.string().trim().max(1000).optional(),
})
export type UpdateBasicProfileInput = z.infer<typeof updateBasicProfileSchema>

export const updateLecturerProfileSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  headline: z.string().trim().max(200).default(''),
  bio: z.string().trim().max(4000).default(''),
  qualificationsText: z.string().trim().max(4000).default(''),
  skills: z.array(z.string().trim().min(1).max(60)).max(40).default([]),
  phone: z.string().trim().max(60).default(''),
  city: z.string().trim().max(120).default(''),
  website: z.string().trim().max(300).default(''),
  canBookCourses: z.boolean().optional(),
})
export type UpdateLecturerProfileInput = z.infer<typeof updateLecturerProfileSchema>

export const updateLecturerPayoutSchema = z.object({
  payoutMode: payoutModeSchema,
  payoutValue: z.number().int().min(0).max(100_000_000),
  canBookCourses: z.boolean().optional(),
})
export type UpdateLecturerPayoutInput = z.infer<typeof updateLecturerPayoutSchema>

export const createCompanySchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(24)
    .regex(/^[A-Za-z0-9-]+$/, 'Code may only contain letters, digits, and hyphens'),
  name: z.string().trim().min(2).max(160),
  labelTone: luminoviaToneSchema.default('blue'),
  contactPerson: z.string().trim().min(2).max(120),
  contactEmail: z.string().trim().email(),
  phone: z.string().trim().max(60).default(''),
  website: z.string().trim().max(300).nullable().optional(),
  address: z.string().trim().max(300).nullable().optional(),
  description: z.string().trim().max(2000).default(''),
  defaultHasCredentials: z.boolean().default(false),
})
export type CreateCompanyInput = z.infer<typeof createCompanySchema>

export const updateCompanySchema = createCompanySchema.partial()
export type UpdateCompanyInput = z.infer<typeof updateCompanySchema>

export const blockLecturerSchema = z.object({
  lecturerId: z.string().trim().min(1),
  reason: z.string().trim().max(500).default(''),
})
export type BlockLecturerInput = z.infer<typeof blockLecturerSchema>
