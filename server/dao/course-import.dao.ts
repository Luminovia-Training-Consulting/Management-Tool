import { randomBytes, randomUUID } from 'node:crypto'
import { and, eq, ne } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, courses, lecturerProfiles, users } from '../db/schema'
import {
  isLecturerRole,
  isManagementRole,
  isPlainObject,
  resolveAutoTone,
} from '../../shared/schemas/common'
import { IMPORT_EXPORT_SCHEMA_VERSION } from '../../shared/schemas/import-export'
import type {
  ExecuteImportRequest,
  ExecuteImportRequestInput,
  ImportCourseItem,
  ImportDetectedEntityDto,
  ImportExecutionReportDto,
  ImportReportItemDto,
  ImportTargetMode,
} from '../../shared/schemas/import-export'
import { nowUtcIso } from '../../shared/utils/dates'
import { defaultPayoutForRole } from '../../shared/utils/money'
import { DaoError, insertAuditLogInTx, isLecturerUserSql } from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'
import {
  computeCourseSchedule,
  hasLecturerOverlapInTx,
  isLecturerBlockedInTx,
} from './course-rules.dao'
import { createCourseInTx } from './courses.dao'
import type { CourseDto } from './course-rules.dao'
import { createTemplateInTx } from './templates.dao'
import type { CourseTemplateDto } from './templates.dao'

export interface ExecuteImportResult {
  importedCount: number
  courses: CourseDto[]
  templates: CourseTemplateDto[]
  report: ImportExecutionReportDto
}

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
    const name = (trimmedName || trimmedCode).slice(0, 160)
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
    const contactEmail = opts.contactEmail?.trim().toLowerCase() || `kontakt@${emailDomain}.example`
    const nowIso = nowUtcIso()
    const newId = randomUUID()
    tx.insert(companies)
      .values({
        id: newId,
        code,
        name,
        labelTone,
        contactPerson: (opts.contactPerson?.trim() || name).slice(0, 160),
        contactEmail,
        phone: opts.phone?.trim().slice(0, 80) || '',
        website: null,
        address: opts.address?.trim().slice(0, 300) || null,
        description: '',
        logoFileId: null,
        isActive: true,
        defaultHasCredentials: false,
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
      item.companyName ??= readStr(cMatch, ['name'])
      item.companyCode ??= readStr(cMatch, ['code'])
      item.companyContactPerson ??= readStr(cMatch, ['contactPerson', 'contact_person'])
      item.companyContactEmail ??= readStr(cMatch, ['contactEmail', 'contact_email', 'email'])
      item.companyPhone ??= readStr(cMatch, ['phone'])
      item.companyAddress ??= readStr(cMatch, ['address'])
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
      item.lecturerName ??= readStr(lMatch, ['name'])
      item.lecturerEmail ??= readStr(lMatch, ['email'])
      const role = readStr(lMatch, ['role'])
      if (!item.lecturerRole && (role === 'lecturer' || role === 'senior_lecturer')) {
        item.lecturerRole = role
      }
      item.lecturerPhone ??= readStr(lMatch, ['phone'])
      item.lecturerBio ??= readStr(lMatch, ['bio'])
      if (!item.lecturerSkills && Array.isArray(lMatch.skills)) {
        item.lecturerSkills = lMatch.skills
          .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
          .slice(0, 30)
      }
    }
  }
}

export function previewCourseImportResolution(
  actor: SessionActor,
  items: readonly ImportCourseItem[],
  db: AppDatabase = getDb().db,
): {
  detectedCompanies: ImportDetectedEntityDto[]
  detectedLecturers: ImportDetectedEntityDto[]
} {
  if (!isManagementRole(actor.role)) {
    return { detectedCompanies: [], detectedLecturers: [] }
  }
  const allCompanies = db
    .select({ id: companies.id, code: companies.code, name: companies.name })
    .from(companies)
    .all()
  const allLecturers = db
    .select({ id: users.id, name: users.name, email: users.email, role: users.role })
    .from(users)
    .where(and(eq(users.isActive, true), isLecturerUserSql()))
    .all()

  const compMap = new Map<string, ImportDetectedEntityDto>()
  const lecMap = new Map<string, ImportDetectedEntityDto>()

  for (const item of items) {
    const cLabel = item.companyName?.trim() || item.companyCode?.trim() || ''
    if (cLabel || item.companyId) {
      const matched = allCompanies.find(
        (c) =>
          (item.companyId && c.id === item.companyId) ||
          (item.companyCode && c.code.toUpperCase() === item.companyCode.toUpperCase()) ||
          (item.companyName && c.name.toLowerCase() === item.companyName.toLowerCase()),
      )
      const key = matched ? `id:${matched.id}` : `new:${(item.companyCode || cLabel).toLowerCase()}`
      const existing = compMap.get(key)
      if (existing) {
        existing.courseCount += 1
      } else {
        compMap.set(key, {
          key,
          label: matched?.name ?? cLabel,
          code: matched?.code ?? item.companyCode,
          email: item.companyContactEmail,
          status: matched ? 'existing' : 'will_create',
          existingId: matched?.id,
          courseCount: 1,
        })
      }
    }

    const lLabel = item.lecturerName?.trim() || item.lecturerEmail?.trim() || ''
    if (lLabel || item.lecturerId) {
      const lowerEmail = item.lecturerEmail?.trim().toLowerCase()
      const lowerName = item.lecturerName?.trim().toLowerCase()
      const matched = allLecturers.find(
        (l) =>
          (item.lecturerId && l.id === item.lecturerId) ||
          (lowerEmail && l.email.toLowerCase() === lowerEmail) ||
          (lowerName && l.name.toLowerCase() === lowerName),
      )
      const key = matched ? `id:${matched.id}` : `new:${lowerEmail || lowerName}`
      const existing = lecMap.get(key)
      if (existing) {
        existing.courseCount += 1
      } else {
        const resolvedRole: 'lecturer' | 'senior_lecturer' =
          matched?.role === 'senior_lecturer' || item.lecturerRole === 'senior_lecturer'
            ? 'senior_lecturer'
            : 'lecturer'
        lecMap.set(key, {
          key,
          label: matched?.name ?? lLabel,
          email: matched?.email ?? item.lecturerEmail,
          role: resolvedRole,
          status: matched ? 'existing' : 'will_create',
          existingId: matched?.id,
          courseCount: 1,
        })
      }
    }
  }

  return {
    detectedCompanies: [...compMap.values()],
    detectedLecturers: [...lecMap.values()],
  }
}

function findUniqueLecturerByNameInTx(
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

function createPlaceholderLecturerInTx(
  tx: DbOrTx,
  actor: SessionActor,
  item: {
    lecturerEmail?: string | null
    lecturerName?: string | null
    lecturerRole?: 'lecturer' | 'senior_lecturer' | null
    lecturerBio?: string | null
    lecturerPhone?: string | null
    lecturerSkills?: string[] | null
  },
  passwordHash: string,
  nowIso: string,
): { id: string; email: string; name: string; role: 'lecturer' | 'senior_lecturer' } {
  const rawEmail = item.lecturerEmail?.trim().toLowerCase()
  const baseName = (item.lecturerName?.trim() || rawEmail?.split('@')[0] || 'Dozent').slice(0, 160)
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
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    .run()

  const def = defaultPayoutForRole(role)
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
      payoutMode: def.mode,
      payoutValue: def.value,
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

function maybeCreateCompanyAccountInTx(
  tx: DbOrTx,
  actor: SessionActor,
  company: { id: string; name: string; contactEmail: string },
  passwordHash: string,
  nowIso: string,
): { id: string; email: string; name: string; role: 'company' } | null {
  const email = company.contactEmail.trim().toLowerCase()
  if (!email) return null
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

export async function executeCourseImportWithProvisioning(
  actor: SessionActor,
  request: ExecuteImportRequest | ExecuteImportRequestInput,
  db: AppDatabase = getDb().db,
): Promise<ExecuteImportResult> {
  const needsHash =
    isManagementRole(actor.role) &&
    (request.autoCreateCompanyAccounts === true || request.autoCreateLecturers === true)
  const precomputedPasswordHash = needsHash
    ? await Bun.password.hash(randomBytes(24).toString('base64url'))
    : undefined
  return executeCourseImport(actor, request, db, precomputedPasswordHash)
}

export function executeCourseImport(
  actor: SessionActor,
  request: ExecuteImportRequest | ExecuteImportRequestInput,
  db: AppDatabase = getDb().db,
  precomputedPasswordHash?: string,
): ExecuteImportResult {
  if (isLecturerRole(actor.role)) {
    throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot import courses or templates')
  }
  const selectedItems = request.items.filter((item) => item.selected !== false)
  if (selectedItems.length === 0) {
    throw new DaoError(400, 'NO_ITEMS_SELECTED', 'Select at least one item to import')
  }

  const isMgmt = isManagementRole(actor.role)
  const continueOnError = request.continueOnError === true
  const ignoreFileLecturers = request.ignoreFileLecturers === true
  const autoCreateCompanies = isMgmt && request.autoCreateCompanies !== false
  const autoCreateCompanyAccounts = isMgmt && request.autoCreateCompanyAccounts === true
  const autoCreateLecturers = isMgmt && request.autoCreateLecturers === true
  const skipDuplicates = request.skipDuplicates === true
  const passwordHash =
    precomputedPasswordHash ?? Bun.password.hashSync(randomBytes(24).toString('base64url'))
  const nowIso = nowUtcIso()

  return db.transaction(
    (tx) => {
      const createdCourses: CourseDto[] = []
      const createdTemplates: CourseTemplateDto[] = []
      const createdCompanies: ImportExecutionReportDto['createdCompanies'] = []
      const createdAccounts: ImportExecutionReportDto['createdAccounts'] = []
      const reportItems: ImportReportItemDto[] = []

      for (const err of request.initialParseErrors ?? []) {
        reportItems.push({
          clientKey: `parse-${err.sourceFile}#${err.index + 1}`,
          sourceFile: err.sourceFile,
          title: err.title ?? err.sourceFile,
          targetMode: 'parse_error',
          outcome: 'failed',
          reasonCode: 'SCHEMA_VALIDATION_FAILED',
          message: err.message,
        })
      }

      const processSingleItem = (sp: DbOrTx, item: (typeof request.items)[number], idx: number) => {
        const clientKey = item.clientKey ?? `import-row-${idx + 1}`
        const sourceFile = item.sourceFile ?? 'import.json'
        let targetMode: ImportTargetMode =
          item.overrideTargetMode ?? request.globalTargetMode ?? item.targetMode ?? 'draft'
        if (!isMgmt && targetMode === 'assigned') targetMode = 'published'

        const companyRes = resolveOrCreateImportCompanyInTx(sp, actor, {
          explicitCompanyId: isMgmt
            ? (item.overrideCompanyId ?? request.globalCompanyId ?? null)
            : actor.companyId,
          itemCompanyId: item.companyId ?? null,
          companyCode: item.companyCode ?? null,
          companyName: item.companyName ?? null,
          contactPerson: item.companyContactPerson ?? null,
          contactEmail: item.companyContactEmail ?? null,
          phone: item.companyPhone ?? null,
          address: item.companyAddress ?? null,
          autoCreate: autoCreateCompanies,
        })
        if (!companyRes) {
          throw new DaoError(400, 'COMPANY_REQUIRED', `Missing company mapping for "${item.title}"`)
        }
        let autoCreatedCompanyAccount = false
        const localCompanies: typeof createdCompanies = []
        const localAccounts: typeof createdAccounts = []
        if (companyRes.created) {
          localCompanies.push({
            id: companyRes.id,
            code: companyRes.code,
            name: companyRes.name,
            contactEmail: companyRes.contactEmail,
          })
        }
        if (companyRes.created && autoCreateCompanyAccounts) {
          const acc = maybeCreateCompanyAccountInTx(sp, actor, companyRes, passwordHash, nowIso)
          if (acc) {
            autoCreatedCompanyAccount = true
            localAccounts.push(acc)
          }
        }

        const hasExplicitLecturerOverride = Boolean(
          isMgmt && (item.overrideLecturerId || request.globalLecturerId),
        )
        let lecturerId: string | null = !isMgmt
          ? null
          : item.overrideLecturerId !== undefined
            ? item.overrideLecturerId
            : request.globalLecturerId !== undefined
              ? request.globalLecturerId
              : ignoreFileLecturers
                ? null
                : (item.lecturerId ?? null)
        let autoCreatedLecturerAccount = false
        let resolvedLecturerName: string | null = item.lecturerName ?? null

        if (isMgmt && !lecturerId && !ignoreFileLecturers && !hasExplicitLecturerOverride) {
          if (item.lecturerEmail) {
            const lec = sp
              .select({ id: users.id, name: users.name })
              .from(users)
              .where(
                and(
                  eq(users.email, item.lecturerEmail.trim().toLowerCase()),
                  eq(users.isActive, true),
                  isLecturerUserSql(),
                ),
              )
              .get()
            if (lec) {
              lecturerId = lec.id
              resolvedLecturerName = lec.name
            }
          }
          if (!lecturerId && item.lecturerName) {
            const byName = findUniqueLecturerByNameInTx(sp, item.lecturerName)
            if (byName) {
              lecturerId = byName.id
              resolvedLecturerName = byName.name
            }
          }
          if (!lecturerId && autoCreateLecturers && (item.lecturerEmail || item.lecturerName)) {
            const created = createPlaceholderLecturerInTx(sp, actor, item, passwordHash, nowIso)
            lecturerId = created.id
            resolvedLecturerName = created.name
            autoCreatedLecturerAccount = true
            localAccounts.push(created)
          }
        }

        const normalizedSessions = item.sessions.map((s) => ({
          ...s,
          startTime: s.startTime ?? '09:00',
          endTime: s.endTime ?? '17:00',
          label: s.label ?? '',
        }))
        const schedule = computeCourseSchedule(normalizedSessions)

        if (targetMode === 'template') {
          const tpl = createTemplateInTx(sp, actor, {
            companyId: companyRes.id,
            title: item.title,
            description: item.description,
            className: item.className ?? '',
            labels: item.labels ?? [],
            currency: item.currency ?? 'EUR',
            claimMode: item.claimMode ?? 'instant',
            requiresExam: item.requiresExam ?? false,
            requiresCertification: item.requiresCertification ?? false,
            accessType: item.accessType ?? 'company_credentials',
            credentialsProvided: item.credentialsProvided ?? false,
            meetingLink: item.meetingLink ?? null,
            companyPriceCents: item.companyPriceCents ?? 0,
            lecturerPayoutOverrideMode: isMgmt ? (item.lecturerPayoutMode ?? 'auto') : 'auto',
            lecturerPayoutOverrideValue: isMgmt ? (item.lecturerPayoutValue ?? null) : null,
            seniorLecturerPayoutOverrideValue: isMgmt
              ? (item.seniorLecturerPayoutValue ?? null)
              : null,
            defaultSessions: normalizedSessions,
            internalNotes: isMgmt ? (item.internalNotes ?? '') : '',
          })
          return {
            kind: 'template' as const,
            tpl,
            localCompanies,
            localAccounts,
            report: {
              clientKey,
              sourceFile,
              title: item.title,
              targetMode,
              outcome: 'imported' as const,
              entityId: tpl.id,
              companyName: companyRes.name,
              autoCreatedCompany: companyRes.created,
              autoCreatedCompanyAccount,
              message: '100% als Vorlage importiert',
            },
          }
        }

        if (skipDuplicates) {
          const codeMatch = item.courseCode?.trim()
            ? sp
                .select({ id: courses.id, courseCode: courses.courseCode })
                .from(courses)
                .where(eq(courses.courseCode, item.courseCode.trim()))
                .get()
            : undefined
          const keyMatch =
            !codeMatch &&
            sp
              .select({ id: courses.id, courseCode: courses.courseCode, title: courses.title })
              .from(courses)
              .where(
                and(
                  eq(courses.companyId, companyRes.id),
                  eq(courses.firstStartDate, schedule.firstStartDate),
                  ne(courses.status, 'cancelled'),
                ),
              )
              .all()
              .find((c) => c.title.trim().toLowerCase() === item.title.trim().toLowerCase())
          const dup = codeMatch || keyMatch
          if (dup) {
            return {
              kind: 'skipped' as const,
              localCompanies,
              localAccounts,
              report: {
                clientKey,
                sourceFile,
                title: item.title,
                targetMode,
                outcome: 'skipped' as const,
                courseCode: dup.courseCode,
                entityId: dup.id,
                companyName: companyRes.name,
                reasonCode: 'DUPLICATE_COURSE',
                message: `Übersprungen: Kurs existiert bereits (${dup.courseCode})`,
              },
            }
          }
        }

        if (targetMode === 'assigned' && !lecturerId) {
          if (
            (ignoreFileLecturers || item.lecturerEmail || item.lecturerName) &&
            item.overrideTargetMode !== 'assigned' &&
            !hasExplicitLecturerOverride
          ) {
            targetMode = 'published'
          } else {
            throw new DaoError(
              400,
              'LECTURER_REQUIRED',
              `An assigned import requires a lecturer for "${item.title}"`,
            )
          }
        }
        if (
          targetMode === 'assigned' &&
          lecturerId &&
          (item.lecturerEmail || item.lecturerName) &&
          !hasExplicitLecturerOverride
        ) {
          const blocked = isLecturerBlockedInTx(sp, companyRes.id, lecturerId)
          const overlap = hasLecturerOverlapInTx(sp, lecturerId, schedule.sortedSessions).overlap
          if (blocked || overlap) {
            targetMode = 'draft'
            lecturerId = null
            resolvedLecturerName = null
          }
        }

        const course = createCourseInTx(sp, actor, {
          courseCode: item.courseCode,
          companyId: companyRes.id,
          lecturerId: targetMode === 'published' ? null : lecturerId,
          templateId: null,
          title: item.title,
          description: item.description,
          className: item.className ?? '',
          labels: item.labels ?? [],
          currency: item.currency ?? 'EUR',
          claimMode: item.claimMode ?? 'instant',
          freeCancellationUntil: item.freeCancellationUntil ?? null,
          status: targetMode,
          requiresExam: item.requiresExam ?? false,
          requiresCertification: item.requiresCertification ?? false,
          accessType: item.accessType ?? 'company_credentials',
          credentialsProvided: item.credentialsProvided ?? false,
          meetingLink: item.meetingLink ?? null,
          companyPriceCents: item.companyPriceCents ?? 0,
          lecturerPayoutMode: isMgmt ? (item.lecturerPayoutMode ?? 'auto') : 'auto',
          lecturerPayoutValue: isMgmt ? (item.lecturerPayoutValue ?? null) : null,
          seniorLecturerPayoutValue: isMgmt ? (item.seniorLecturerPayoutValue ?? null) : null,
          internalNotes: isMgmt ? (item.internalNotes ?? '') : '',
          sessions: normalizedSessions,
          saveAsTemplate: false,
        })
        return {
          kind: 'course' as const,
          course,
          localCompanies,
          localAccounts,
          report: {
            clientKey,
            sourceFile,
            title: item.title,
            targetMode,
            outcome: 'imported' as const,
            courseCode: course.courseCode,
            entityId: course.id,
            companyName: companyRes.name,
            lecturerName: targetMode === 'published' ? null : resolvedLecturerName,
            autoCreatedCompany: companyRes.created,
            autoCreatedCompanyAccount,
            autoCreatedLecturerAccount,
            message: '100% importiert',
          },
        }
      }

      for (let idx = 0; idx < request.items.length; idx += 1) {
        const item = request.items[idx]!
        if (item.selected === false) {
          reportItems.push({
            clientKey: item.clientKey ?? `import-row-${idx + 1}`,
            sourceFile: item.sourceFile ?? 'import.json',
            title: item.title,
            targetMode:
              item.overrideTargetMode ?? request.globalTargetMode ?? item.targetMode ?? 'draft',
            outcome: 'skipped',
            reasonCode: 'DESELECTED_BY_USER',
            message: 'Übersprungen: Manuell abgewählt',
          })
          continue
        }
        try {
          const outcome = continueOnError
            ? tx.transaction((sp) => processSingleItem(sp, item, idx))
            : processSingleItem(tx, item, idx)
          createdCompanies.push(...outcome.localCompanies)
          createdAccounts.push(...outcome.localAccounts)
          if (outcome.kind === 'course') createdCourses.push(outcome.course)
          else if (outcome.kind === 'template') createdTemplates.push(outcome.tpl)
          reportItems.push(outcome.report)
        } catch (err) {
          if (!continueOnError) throw err
          const code = err instanceof DaoError ? err.code : 'IMPORT_ITEM_FAILED'
          const msg = err instanceof Error ? err.message : 'Unbekannter Importfehler'
          reportItems.push({
            clientKey: item.clientKey ?? `import-row-${idx + 1}`,
            sourceFile: item.sourceFile ?? 'import.json',
            title: item.title,
            targetMode:
              item.overrideTargetMode ?? request.globalTargetMode ?? item.targetMode ?? 'draft',
            outcome: 'failed',
            reasonCode: code,
            message: msg,
          })
        }
      }

      const importedCount = createdCourses.length + createdTemplates.length
      const skippedCount = reportItems.filter((r) => r.outcome === 'skipped').length
      const failedCount = reportItems.filter((r) => r.outcome === 'failed').length
      const createdCompanyAccounts = createdAccounts.filter((a) => a.role === 'company').length
      const createdLecturerAccounts = createdAccounts.filter((a) => a.role !== 'company').length

      insertAuditLogInTx(tx, {
        actor,
        action: 'import.executed',
        entityType: 'import',
        entityId: nowIso,
        summary: `Imported ${createdCourses.length} course(s), ${createdTemplates.length} template(s), skipped ${skippedCount}, failed ${failedCount}`,
        details: {
          coursesCount: createdCourses.length,
          templatesCount: createdTemplates.length,
          skippedCount,
          failedCount,
          createdCompanies: createdCompanies.length,
          createdCompanyAccounts,
          createdLecturerAccounts,
          globalTargetMode: request.globalTargetMode ?? 'draft',
        },
        nowIso,
      })

      return {
        importedCount,
        courses: createdCourses,
        templates: createdTemplates,
        report: {
          schemaVersion: IMPORT_EXPORT_SCHEMA_VERSION,
          entity: 'import_report',
          executedAt: nowIso,
          summary: {
            totalCandidates: reportItems.length,
            imported: importedCount,
            skipped: skippedCount,
            failed: failedCount,
            createdCompanies: createdCompanies.length,
            createdCompanyAccounts,
            createdLecturerAccounts,
          },
          createdCompanies,
          createdAccounts,
          items: reportItems,
        },
      }
    },
    { behavior: 'immediate' },
  )
}
