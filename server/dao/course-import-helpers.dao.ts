import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { companies, lecturerProfiles, users } from '../db/schema'
import { isManagementRole, isPlainObject, resolveAutoTone } from '../../shared/schemas/common'
import type { ImportCourseItem } from '../../shared/schemas/import-export'
import { nowUtcIso } from '../../shared/utils/dates'
import { defaultPayoutForRole } from '../../shared/utils/money'
import { DaoError, generateIcsToken, insertAuditLogInTx, isLecturerUserSql } from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'

const EMAIL_VALIDATOR = z.string().email().max(254)
const MAX_PAYOUT_VALUE = 100_000_000
const isValidEmail = (val: string) => EMAIL_VALIDATOR.safeParse(val).success

function slugifyAscii(raw: string, fallback = 'item'): string {
  const s = raw
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 48)
    .replace(/\.+$/g, '')
  return s || fallback
}

function deriveCompanyCode(rawName: string): string {
  const stripped = rawName
    .replace(
      /\b(?:gmbh\s*&\s*co\.?\s*kg|gmbh|ug\s*\(haftungsbeschr(?:ä|ae)nkt\)|ug|ag|kg|ohg|gbr|mbh|se|inc\.?|ltd\.?|llc)\b/gi,
      ' ',
    )
    .replace(/\be\.?\s*v\.?(?=\s|$)/gi, ' ')
    .replace(/ä/gi, 'ae')
    .replace(/ö/gi, 'oe')
    .replace(/ü/gi, 'ue')
    .replace(/ß/g, 'ss')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
    .replace(/-+$/g, '')
  if (stripped.length >= 2) return stripped
  if (stripped.length === 1) return `${stripped}-CO`
  return 'COMP'
}

export function resolveOrCreateImportCompanyInTx(
  tx: DbOrTx,
  actor: SessionActor,
  opts: {
    explicitCompanyId?: string | null
    itemCompanyId?: string | null
    companyCode?: string | null
    companyName?: string | null
    contactPerson?: string | null
    contactEmail?: string | null
    phone?: string | null
    address?: string | null
    defaultHasCredentials?: boolean
    defaultLecturerPayoutMode?: 'auto' | 'percent' | 'fixed' | 'daily'
    defaultLecturerPayoutValue?: number | null
    defaultSeniorPayoutValue?: number | null
    autoCreate?: boolean
  },
): { id: string; name: string; code: string; contactEmail: string; created: boolean } | null {
  if (actor.role === 'company') {
    if (!actor.companyId) return null
    const own = tx
      .select({
        id: companies.id,
        name: companies.name,
        code: companies.code,
        contactEmail: companies.contactEmail,
      })
      .from(companies)
      .where(eq(companies.id, actor.companyId))
      .get()
    return own ? { ...own, created: false } : null
  }
  if (opts.explicitCompanyId) {
    const exp = tx
      .select({
        id: companies.id,
        name: companies.name,
        code: companies.code,
        contactEmail: companies.contactEmail,
      })
      .from(companies)
      .where(eq(companies.id, opts.explicitCompanyId))
      .get()
    if (exp) return { ...exp, created: false }
    throw new DaoError(
      404,
      'COMPANY_NOT_FOUND',
      `Selected company "${opts.explicitCompanyId}" was not found`,
    )
  }
  if (opts.itemCompanyId) {
    const byId = tx
      .select({
        id: companies.id,
        name: companies.name,
        code: companies.code,
        contactEmail: companies.contactEmail,
      })
      .from(companies)
      .where(eq(companies.id, opts.itemCompanyId))
      .get()
    if (byId) return { ...byId, created: false }
  }

  const trimmedCode = opts.companyCode?.trim().toUpperCase() || ''
  if (trimmedCode) {
    const byCode = tx
      .select({
        id: companies.id,
        name: companies.name,
        code: companies.code,
        contactEmail: companies.contactEmail,
      })
      .from(companies)
      .where(eq(companies.code, trimmedCode))
      .get()
    if (byCode) return { ...byCode, created: false }
  }

  const trimmedName = opts.companyName?.trim() || ''
  const allowCreate = opts.autoCreate !== false && isManagementRole(actor.role)
  const allCompanies =
    trimmedName || (allowCreate && (trimmedName || trimmedCode))
      ? tx
          .select({
            id: companies.id,
            code: companies.code,
            name: companies.name,
            contactEmail: companies.contactEmail,
            labelTone: companies.labelTone,
          })
          .from(companies)
          .all()
      : []

  if (trimmedName) {
    const lowerName = trimmedName.toLowerCase()
    const byName = allCompanies.find((c) => c.name.trim().toLowerCase() === lowerName)
    if (byName) return { ...byName, created: false }
  }

  if (allowCreate && (trimmedName || trimmedCode)) {
    const rawName = (trimmedName || trimmedCode).slice(0, 160)
    const name = rawName.length >= 2 ? rawName : `${rawName}_`
    const baseCode = deriveCompanyCode(trimmedCode || name)
    const takenCodes = new Set(allCompanies.map((c) => c.code.toUpperCase()))
    let code = baseCode
    let suffix = 2
    while (takenCodes.has(code)) {
      const tag = `-${suffix}`
      code = `${baseCode.slice(0, Math.max(2, 24 - tag.length))}${tag}`
      suffix += 1
    }
    const labelTone = resolveAutoTone(
      `${code} ${name}`,
      allCompanies.map((c) => c.labelTone),
    )
    const emailDomain = code.toLowerCase().replace(/[^a-z0-9-]/g, '') || 'company'
    const candidateEmail = opts.contactEmail?.trim().toLowerCase()
    const contactEmail =
      candidateEmail && isValidEmail(candidateEmail)
        ? candidateEmail
        : `kontakt@${emailDomain}.example`
    const rawContactPerson = (opts.contactPerson?.trim() || name).slice(0, 120)
    const contactPerson = rawContactPerson.length >= 2 ? rawContactPerson : 'Kontakt'
    const nowIso = nowUtcIso()
    const newId = randomUUID()
    tx.insert(companies)
      .values({
        id: newId,
        code,
        name,
        labelTone,
        contactPerson,
        contactEmail,
        phone: opts.phone?.trim().slice(0, 60) || '',
        website: null,
        address: opts.address?.trim().slice(0, 300) || null,
        description: '',
        logoFileId: null,
        isActive: true,
        defaultHasCredentials: opts.defaultHasCredentials ?? false,
        defaultLecturerPayoutMode: opts.defaultLecturerPayoutMode ?? 'auto',
        defaultLecturerPayoutValue:
          opts.defaultLecturerPayoutMode === 'percent' && opts.defaultLecturerPayoutValue != null
            ? Math.min(10000, opts.defaultLecturerPayoutValue)
            : (opts.defaultLecturerPayoutValue ?? null),
        defaultSeniorPayoutValue:
          opts.defaultLecturerPayoutMode === 'percent' && opts.defaultSeniorPayoutValue != null
            ? Math.min(10000, opts.defaultSeniorPayoutValue)
            : (opts.defaultSeniorPayoutValue ?? null),
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run()

    insertAuditLogInTx(tx, {
      actor,
      action: 'company.created',
      entityType: 'company',
      entityId: newId,
      summary: `Auto-created company ${name} (${code}) during course import`,
      details: { code, name, contactEmail, autoCreated: true },
      nowIso,
    })

    return { id: newId, name, code, contactEmail, created: true }
  }
  return null
}

function readStr(obj: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const k of keys) {
    const v = obj[k]
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return undefined
}

function readEmail(obj: Record<string, unknown>, keys: readonly string[]): string | undefined {
  const val = readStr(obj, keys)?.toLowerCase()
  return val && isValidEmail(val) ? val : undefined
}

export function enrichCoursesWithCompanionEntities(
  sources: Array<{ sourceFile: string; parsed: unknown }>,
  items: ImportCourseItem[],
): void {
  const companyList: Array<Record<string, unknown>> = []
  const lecturerList: Array<Record<string, unknown>> = []

  const collect = (raw: unknown) => {
    if (!isPlainObject(raw)) return
    const entity = typeof raw.entity === 'string' ? raw.entity.toLowerCase() : ''
    if (entity === 'companies' && Array.isArray(raw.items)) {
      for (const x of raw.items) if (isPlainObject(x)) companyList.push(x)
    }
    if (entity === 'lecturers' && Array.isArray(raw.items)) {
      for (const x of raw.items) if (isPlainObject(x)) lecturerList.push(x)
    }
    if (entity === 'bundle' && isPlainObject(raw.data)) {
      if (Array.isArray(raw.data.companies)) {
        for (const x of raw.data.companies) if (isPlainObject(x)) companyList.push(x)
      }
      if (Array.isArray(raw.data.lecturers)) {
        for (const x of raw.data.lecturers) if (isPlainObject(x)) lecturerList.push(x)
      }
    }
  }
  for (const s of sources) collect(s.parsed)
  if (companyList.length === 0 && lecturerList.length === 0) return

  for (const item of items) {
    const cMatch = companyList.find(
      (c) =>
        (item.companyId && c.id === item.companyId) ||
        (item.companyCode &&
          readStr(c, ['code'])?.toUpperCase() === item.companyCode.toUpperCase()) ||
        (item.companyName &&
          readStr(c, ['name'])?.toLowerCase() === item.companyName.toLowerCase()),
    )
    if (cMatch) {
      item.companyName ??= readStr(cMatch, ['name'])?.slice(0, 160)
      item.companyCode ??= readStr(cMatch, ['code'])?.slice(0, 24)
      item.companyContactPerson ??= readStr(cMatch, ['contactPerson', 'contact_person'])?.slice(
        0,
        160,
      )
      item.companyContactEmail ??= readEmail(cMatch, ['contactEmail', 'contact_email', 'email'])
      item.companyPhone ??= readStr(cMatch, ['phone'])?.slice(0, 80)
      item.companyAddress ??= readStr(cMatch, ['address'])?.slice(0, 300)
      if (
        item.companyDefaultHasCredentials === undefined &&
        typeof cMatch.defaultHasCredentials === 'boolean'
      ) {
        item.companyDefaultHasCredentials = cMatch.defaultHasCredentials
      }
      const cPayoutMode = readStr(cMatch, ['defaultLecturerPayoutMode'])
      if (
        item.companyDefaultPayoutMode === undefined &&
        (cPayoutMode === 'auto' ||
          cPayoutMode === 'percent' ||
          cPayoutMode === 'fixed' ||
          cPayoutMode === 'daily')
      ) {
        item.companyDefaultPayoutMode = cPayoutMode
      }
      if (
        item.companyDefaultPayoutValue === undefined &&
        typeof cMatch.defaultLecturerPayoutValue === 'number' &&
        Number.isInteger(cMatch.defaultLecturerPayoutValue) &&
        cMatch.defaultLecturerPayoutValue >= 0
      ) {
        item.companyDefaultPayoutValue =
          item.companyDefaultPayoutMode === 'percent'
            ? Math.min(10000, cMatch.defaultLecturerPayoutValue)
            : Math.min(MAX_PAYOUT_VALUE, cMatch.defaultLecturerPayoutValue)
      }
      if (
        item.companyDefaultSeniorPayoutValue === undefined &&
        typeof cMatch.defaultSeniorPayoutValue === 'number' &&
        Number.isInteger(cMatch.defaultSeniorPayoutValue) &&
        cMatch.defaultSeniorPayoutValue >= 0
      ) {
        item.companyDefaultSeniorPayoutValue =
          item.companyDefaultPayoutMode === 'percent'
            ? Math.min(10000, cMatch.defaultSeniorPayoutValue)
            : Math.min(MAX_PAYOUT_VALUE, cMatch.defaultSeniorPayoutValue)
      }
    }

    const lMatch = lecturerList.find(
      (l) =>
        (item.lecturerId && l.id === item.lecturerId) ||
        (item.lecturerEmail &&
          readStr(l, ['email'])?.toLowerCase() === item.lecturerEmail.toLowerCase()) ||
        (item.lecturerName &&
          readStr(l, ['name'])?.toLowerCase() === item.lecturerName.toLowerCase()),
    )
    if (lMatch) {
      item.lecturerName ??= readStr(lMatch, ['name'])?.slice(0, 160)
      item.lecturerEmail ??= readEmail(lMatch, ['email'])
      const role = readStr(lMatch, ['role'])
      if (!item.lecturerRole && (role === 'lecturer' || role === 'senior_lecturer')) {
        item.lecturerRole = role
      }
      item.lecturerPhone ??= readStr(lMatch, ['phone'])?.slice(0, 80)
      item.lecturerBio ??= readStr(lMatch, ['bio'])?.slice(0, 4000)
      const lPayoutMode = readStr(lMatch, ['payoutMode'])
      if (
        item.lecturerProfilePayoutMode === undefined &&
        (lPayoutMode === 'percent' || lPayoutMode === 'fixed' || lPayoutMode === 'daily')
      ) {
        item.lecturerProfilePayoutMode = lPayoutMode
      }
      if (
        item.lecturerProfilePayoutValue === undefined &&
        typeof lMatch.payoutValue === 'number' &&
        Number.isInteger(lMatch.payoutValue) &&
        lMatch.payoutValue >= 0
      ) {
        item.lecturerProfilePayoutValue =
          item.lecturerProfilePayoutMode === 'percent'
            ? Math.min(10000, lMatch.payoutValue)
            : Math.min(MAX_PAYOUT_VALUE, lMatch.payoutValue)
      }
      if (!item.lecturerSkills && Array.isArray(lMatch.skills)) {
        item.lecturerSkills = lMatch.skills
          .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
          .map((s) => s.trim().slice(0, 80))
          .slice(0, 30)
      }
    }
  }
}

export function findUniqueLecturerByNameInTx(
  tx: DbOrTx,
  name: string,
): { id: string; name: string } | null {
  const lower = name.trim().toLowerCase()
  if (!lower) return null
  const matches = tx
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(eq(users.isActive, true), isLecturerUserSql()))
    .all()
    .filter((u) => u.name.trim().toLowerCase() === lower)
  return matches.length === 1 ? matches[0]! : null
}

export function createPlaceholderLecturerInTx(
  tx: DbOrTx,
  actor: SessionActor,
  item: {
    lecturerEmail?: string | null
    lecturerName?: string | null
    lecturerRole?: 'lecturer' | 'senior_lecturer' | null
    lecturerBio?: string | null
    lecturerPhone?: string | null
    lecturerSkills?: string[] | null
    lecturerProfilePayoutMode?: 'percent' | 'fixed' | 'daily'
    lecturerProfilePayoutValue?: number
  },
  passwordHash: string,
  nowIso: string,
): { id: string; email: string; name: string; role: 'lecturer' | 'senior_lecturer' } {
  const rawEmail = item.lecturerEmail?.trim().toLowerCase()
  const rawBaseName = (item.lecturerName?.trim() || rawEmail?.split('@')[0] || 'Dozent').slice(
    0,
    160,
  )
  const baseName = rawBaseName.length >= 2 ? rawBaseName : 'Dozent'
  const role: 'lecturer' | 'senior_lecturer' =
    item.lecturerRole === 'senior_lecturer' ? 'senior_lecturer' : 'lecturer'

  let email = rawEmail || `${slugifyAscii(baseName, 'dozent')}@dozent.luminovia.example`
  if (rawEmail) {
    const existing = tx
      .select({ id: users.id, role: users.role })
      .from(users)
      .where(eq(users.email, rawEmail))
      .get()
    if (existing) {
      throw new DaoError(
        409,
        'EMAIL_ROLE_CONFLICT',
        `Lecturer email "${rawEmail}" already belongs to a non-lecturer account`,
      )
    }
  } else {
    let suffix = 2
    while (tx.select({ id: users.id }).from(users).where(eq(users.email, email)).get()) {
      email = `${slugifyAscii(baseName, 'dozent')}.${suffix}@dozent.luminovia.example`
      suffix += 1
    }
  }

  const userId = randomUUID()
  tx.insert(users)
    .values({
      id: userId,
      email,
      name: baseName,
      role,
      companyId: null,
      isLecturer: true,
      canBookCourses: true,
      passwordHash,
      isActive: true,
      sessionVersion: 1,
      icsToken: generateIcsToken(),
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    .run()

  const def = defaultPayoutForRole(role)
  const payoutMode = item.lecturerProfilePayoutMode ?? def.mode
  const rawPayoutValue = item.lecturerProfilePayoutValue ?? def.value
  const payoutValue = payoutMode === 'percent' ? Math.min(10000, rawPayoutValue) : rawPayoutValue
  tx.insert(lecturerProfiles)
    .values({
      userId,
      headline: role === 'senior_lecturer' ? 'Senior Dozent' : '',
      bio: item.lecturerBio?.trim().slice(0, 4000) || '',
      qualificationsText: '',
      skillsJson: JSON.stringify(item.lecturerSkills ?? []),
      phone: item.lecturerPhone?.trim().slice(0, 80) || '',
      city: '',
      website: '',
      payoutMode,
      payoutValue,
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    .run()

  insertAuditLogInTx(tx, {
    actor,
    action: 'user.auto_created_on_import',
    entityType: 'user',
    entityId: userId,
    summary: `Auto-created ${role} account ${baseName} (${email}) during course import`,
    details: { email, role, autoCreated: true },
    nowIso,
  })
  return { id: userId, email, name: baseName, role }
}

export function maybeCreateCompanyAccountInTx(
  tx: DbOrTx,
  actor: SessionActor,
  company: { id: string; name: string; contactEmail: string },
  passwordHash: string,
  nowIso: string,
): { id: string; email: string; name: string; role: 'company' } | null {
  const email = company.contactEmail.trim().toLowerCase()
  if (!email || !isValidEmail(email) || email.endsWith('.example')) return null
  const existing = tx.select({ id: users.id }).from(users).where(eq(users.email, email)).get()
  if (existing) return null
  const userId = randomUUID()
  tx.insert(users)
    .values({
      id: userId,
      email,
      name: company.name.slice(0, 160),
      role: 'company',
      companyId: company.id,
      isLecturer: false,
      canBookCourses: false,
      passwordHash,
      isActive: true,
      sessionVersion: 1,
      icsToken: generateIcsToken(),
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    .run()
  insertAuditLogInTx(tx, {
    actor,
    action: 'user.auto_created_on_import',
    entityType: 'user',
    entityId: userId,
    summary: `Auto-created company account ${company.name} (${email}) during course import`,
    details: { email, role: 'company', companyId: company.id, autoCreated: true },
    nowIso,
  })
  return { id: userId, email, name: company.name.slice(0, 160), role: 'company' }
}
