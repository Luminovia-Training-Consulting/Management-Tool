import { randomBytes, randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, courses, lecturerProfiles, users, wikiArticles } from '../db/schema'
import { createCompanySchema } from '../../shared/schemas/auth'
import {
  isLecturerRole,
  isManagementRole,
  isPlainObject,
  resolveAutoTone,
  wikiCategoryTone,
} from '../../shared/schemas/common'
import type { CourseStatus, UserRole } from '../../shared/schemas/common'
import { courseTemplateSchema } from '../../shared/schemas/courses'
import {
  importCourseItemSchema,
  importLecturerItemSchema,
  universalEntityImportSchema,
} from '../../shared/schemas/import-export'
import { wikiArticleSchema } from '../../shared/schemas/support'
import { nowUtcIso } from '../../shared/utils/dates'
import { defaultPayoutForRole } from '../../shared/utils/money'
import { revokeInviteTokensForUsers } from '../utils/invite-tokens'
import { DaoError, generateIcsToken, insertAuditLogInTx } from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'
import {
  rejectLecturerPendingApplicationsInTx,
  unassignOpenSupportTicketsForUserInTx,
} from './cascade-cleanup.dao'
import {
  computeCourseSchedule,
  hasLecturerOverlapInTx,
  isLecturerBlockedInTx,
} from './course-rules.dao'
import { createCourseInTx } from './courses.dao'
import { resolveOrCreateImportCompanyInTx } from './course-import.dao'
import { createTemplateInTx } from './templates.dao'
import {
  hasRecordId,
  importInvoiceItemsInTx,
  importLogItemsInTx,
  importRatingItemsInTx,
  importTicketItemsInTx,
  parseImportItem,
  resolveLecturerIdInTx,
} from './universal-import-records.dao'

interface UniversalImportResult {
  entity: string
  importedCount: number
  details: Record<string, number>
}

function extractEntityItems(
  items: unknown[] | undefined,
  data: unknown,
  nestedKey: string,
): unknown[] {
  if (Array.isArray(items)) return items
  if (Array.isArray(data)) return data
  if (isPlainObject(data) && Array.isArray(data[nestedKey])) return data[nestedKey]
  throw new DaoError(
    400,
    'INVALID_IMPORT_PAYLOAD',
    `Expected an array in "items" or "data.${nestedKey}" for import`,
  )
}

function extractCandidateId(raw: unknown): string | null {
  return isPlainObject(raw) && typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : null
}

function pickId(
  tx: DbOrTx,
  table: typeof wikiArticles | typeof companies | typeof users,
  candidateId: string | null,
): string {
  return candidateId && !hasRecordId(tx, table, candidateId) ? candidateId : randomUUID()
}

function resolveAdminCompanyIdInTx(
  tx: DbOrTx,
  actor: SessionActor,
  companyId?: string | null,
  companyCode?: string | null,
  companyName?: string | null,
): string {
  const resolved = resolveOrCreateImportCompanyInTx(tx, actor, {
    itemCompanyId: companyId,
    companyCode,
    companyName,
  })?.id
  if (resolved) return resolved
  const fallback = tx.select({ id: companies.id }).from(companies).limit(1).get()
  if (!fallback) {
    throw new DaoError(400, 'COMPANY_REQUIRED', 'No company exists in the database for import')
  }
  return fallback.id
}

function importWikiItemsInTx(tx: DbOrTx, rawItems: unknown[], nowIso: string): number {
  let count = 0
  const existingWiki = tx
    .select({ id: wikiArticles.id, slug: wikiArticles.slug })
    .from(wikiArticles)
    .all()
  const wikiIdBySlug = new Map(existingWiki.map((w) => [w.slug, w.id]))
  const usedWikiIds = new Set(existingWiki.map((w) => w.id))
  for (let i = 0; i < rawItems.length; i += 1) {
    const raw = rawItems[i]
    const input = parseImportItem(
      wikiArticleSchema,
      raw,
      'INVALID_WIKI_ITEM',
      `Wiki item #${i + 1}`,
    )
    const slug = input.slug.trim().toLowerCase()
    const payload = {
      category: input.category,
      tone: input.tone ?? wikiCategoryTone(input.category),
      titleDe: input.titleDe.trim(),
      titleEn: input.titleEn.trim(),
      summaryDe: input.summaryDe.trim(),
      summaryEn: input.summaryEn.trim(),
      bodyDe: input.bodyDe.trim(),
      bodyEn: input.bodyEn.trim(),
      sortOrder: input.sortOrder,
      updatedAt: nowIso,
    }
    const existingId = wikiIdBySlug.get(slug)
    if (existingId) {
      tx.update(wikiArticles).set(payload).where(eq(wikiArticles.id, existingId)).run()
    } else {
      const candidate = extractCandidateId(raw)
      const nextId = candidate && !usedWikiIds.has(candidate) ? candidate : randomUUID()
      tx.insert(wikiArticles)
        .values({ id: nextId, slug, ...payload })
        .run()
      wikiIdBySlug.set(slug, nextId)
      usedWikiIds.add(nextId)
    }
    count += 1
  }
  return count
}

function importCompanyItemsInTx(
  tx: DbOrTx,
  rawItems: unknown[],
  nowIso: string,
  revokedUserIds: string[],
): number {
  const existingCompanies = tx
    .select({
      id: companies.id,
      code: companies.code,
      labelTone: companies.labelTone,
      description: companies.description,
      isActive: companies.isActive,
    })
    .from(companies)
    .all()
  const companyByCode = new Map(existingCompanies.map((c) => [c.code, c]))
  const usedCompanyIds = new Set(existingCompanies.map((c) => c.id))
  const usedTones = existingCompanies.map((c) => c.labelTone)
  let count = 0
  for (let i = 0; i < rawItems.length; i += 1) {
    const raw = rawItems[i]
    const input = parseImportItem(
      createCompanySchema,
      raw,
      'INVALID_COMPANY_ITEM',
      `Company item #${i + 1}`,
    )
    const code = input.code.trim().toUpperCase()
    const existing = companyByCode.get(code)
    const rawHasDescription = isPlainObject(raw) && typeof raw.description === 'string'
    const rawHasIsActive = isPlainObject(raw) && typeof raw.isActive === 'boolean'
    const nextTone =
      input.labelTone ??
      existing?.labelTone ??
      resolveAutoTone(`${code} ${input.name.trim()}`, usedTones)
    const payload = {
      name: input.name.trim(),
      labelTone: nextTone,
      contactPerson: input.contactPerson.trim(),
      contactEmail: input.contactEmail.trim().toLowerCase(),
      phone: input.phone.trim(),
      website: input.website?.trim() || null,
      address: input.address?.trim() || null,
      description: rawHasDescription
        ? input.description.trim()
        : (existing?.description ?? input.description.trim()),
      isActive: rawHasIsActive
        ? Boolean((raw as { isActive: boolean }).isActive)
        : (existing?.isActive ?? true),
      defaultHasCredentials: input.defaultHasCredentials,
      defaultLecturerPayoutMode: input.defaultLecturerPayoutMode ?? 'auto',
      defaultLecturerPayoutValue: input.defaultLecturerPayoutValue ?? null,
      defaultSeniorPayoutValue: input.defaultSeniorPayoutValue ?? null,
      updatedAt: nowIso,
    }
    if (existing) {
      tx.update(companies).set(payload).where(eq(companies.id, existing.id)).run()
      if (existing.isActive && !payload.isActive) {
        const linkedUsers = tx
          .select({ id: users.id, sessionVersion: users.sessionVersion })
          .from(users)
          .where(eq(users.companyId, existing.id))
          .all()
        for (const u of linkedUsers) {
          tx.update(users)
            .set({
              sessionVersion: u.sessionVersion + 1,
              icsToken: generateIcsToken(),
              updatedAt: nowIso,
            })
            .where(eq(users.id, u.id))
            .run()
          revokedUserIds.push(u.id)
        }
      }
      companyByCode.set(code, {
        ...existing,
        labelTone: nextTone,
        description: payload.description,
        isActive: payload.isActive,
      })
    } else {
      const candidate = extractCandidateId(raw)
      const nextId = candidate && !usedCompanyIds.has(candidate) ? candidate : randomUUID()
      tx.insert(companies)
        .values({
          id: nextId,
          code,
          ...payload,
          createdAt: nowIso,
        })
        .run()
      companyByCode.set(code, {
        id: nextId,
        code,
        labelTone: nextTone,
        description: payload.description,
        isActive: payload.isActive,
      })
      usedCompanyIds.add(nextId)
      usedTones.push(nextTone)
    }
    count += 1
  }
  return count
}

function importLecturerItemsInTx(
  tx: DbOrTx,
  actor: SessionActor,
  rawItems: unknown[],
  fallbackPasswordHash: string,
  nowIso: string,
  revokedUserIds: string[],
  skipForbiddenManagement = false,
): number {
  let count = 0
  for (let i = 0; i < rawItems.length; i += 1) {
    const input = parseImportItem(
      importLecturerItemSchema,
      rawItems[i],
      'INVALID_LECTURER_ITEM',
      `Lecturer item #${i + 1}`,
    )
    const email = input.email.trim().toLowerCase()
    const existing = tx.select().from(users).where(eq(users.email, email)).get()
    const existingProfile = existing
      ? tx
          .select({
            userId: lecturerProfiles.userId,
            payoutMode: lecturerProfiles.payoutMode,
            payoutValue: lecturerProfiles.payoutValue,
          })
          .from(lecturerProfiles)
          .where(eq(lecturerProfiles.userId, existing.id))
          .get()
      : undefined

    let lecturerId: string
    let resolvedPayoutMode: 'percent' | 'fixed' | 'daily'
    let payoutValue: number
    if (existing) {
      if (!isLecturerRole(existing.role) && !existing.isLecturer) {
        if (skipForbiddenManagement && isManagementRole(existing.role)) continue
        throw new DaoError(
          409,
          'EMAIL_ROLE_CONFLICT',
          `Lecturer item #${i + 1}: Email ${email} belongs to a non-lecturer account`,
        )
      }
      if (
        actor.role !== 'admin' &&
        (!isLecturerRole(existing.role) ||
          (input.role !== undefined && !isLecturerRole(input.role)))
      ) {
        if (skipForbiddenManagement) continue
        throw new DaoError(
          403,
          'FORBIDDEN',
          `Lecturer item #${i + 1}: Only admins may modify management accounts`,
        )
      }
      lecturerId = existing.id
      const nextRole: UserRole =
        isLecturerRole(existing.role) && input.role && isLecturerRole(input.role)
          ? input.role
          : existing.role
      const roleDefault = defaultPayoutForRole(nextRole)
      const preserveExistingPayout = Boolean(existingProfile) && nextRole === existing.role
      resolvedPayoutMode =
        input.payoutMode ??
        (preserveExistingPayout ? existingProfile!.payoutMode : roleDefault.mode)
      const rawPayoutValue =
        input.payoutValue ??
        (preserveExistingPayout && resolvedPayoutMode === existingProfile!.payoutMode
          ? existingProfile!.payoutValue
          : roleDefault.value)
      payoutValue =
        resolvedPayoutMode === 'percent' ? Math.min(10000, rawPayoutValue) : rawPayoutValue

      const nextIsActive = isLecturerRole(existing.role) ? input.isActive : existing.isActive
      const nextCanBook = input.canBookCourses ?? existing.canBookCourses
      const shouldBumpSession =
        nextRole !== existing.role ||
        (existing.isActive && !nextIsActive) ||
        existing.canBookCourses !== nextCanBook
      tx.update(users)
        .set({
          name: input.name.trim(),
          role: nextRole,
          ...(isLecturerRole(existing.role) ? { isActive: nextIsActive } : {}),
          ...(input.canBookCourses !== undefined ? { canBookCourses: input.canBookCourses } : {}),
          ...(shouldBumpSession
            ? { sessionVersion: existing.sessionVersion + 1, icsToken: generateIcsToken() }
            : {}),
          updatedAt: nowIso,
        })
        .where(eq(users.id, existing.id))
        .run()
      if (existing.isActive && !nextIsActive) {
        revokedUserIds.push(existing.id)
      }
      if (!nextIsActive || !nextCanBook) {
        rejectLecturerPendingApplicationsInTx(tx, existing.id, nowIso)
      }
      if (!nextIsActive) {
        unassignOpenSupportTicketsForUserInTx(tx, existing.id, nowIso)
      }
    } else {
      const targetRole: UserRole = input.role ?? 'lecturer'
      if (actor.role !== 'admin' && !isLecturerRole(targetRole)) {
        if (skipForbiddenManagement) continue
        throw new DaoError(
          403,
          'FORBIDDEN',
          `Lecturer item #${i + 1}: Only admins may create management accounts`,
        )
      }
      const roleDefault = defaultPayoutForRole(targetRole)
      resolvedPayoutMode = input.payoutMode ?? roleDefault.mode
      const rawPayoutValue = input.payoutValue ?? roleDefault.value
      payoutValue =
        resolvedPayoutMode === 'percent' ? Math.min(10000, rawPayoutValue) : rawPayoutValue
      lecturerId = pickId(tx, users, input.id?.trim() || null)
      tx.insert(users)
        .values({
          id: lecturerId,
          email,
          name: input.name.trim(),
          role: targetRole,
          companyId: null,
          isLecturer: true,
          canBookCourses: input.canBookCourses ?? true,
          icsToken: generateIcsToken(),
          passwordHash: fallbackPasswordHash,
          isActive: input.isActive,
          sessionVersion: 1,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run()
    }

    const profilePayload = {
      headline: input.headline,
      bio: input.bio,
      qualificationsText: input.qualificationsText,
      skillsJson: JSON.stringify(input.skills),
      phone: input.phone,
      city: input.city,
      website: input.website,
      payoutMode: resolvedPayoutMode,
      payoutValue,
      updatedAt: nowIso,
    }
    if (existingProfile) {
      tx.update(lecturerProfiles)
        .set(profilePayload)
        .where(eq(lecturerProfiles.userId, lecturerId))
        .run()
    } else {
      tx.insert(lecturerProfiles)
        .values({ userId: lecturerId, ...profilePayload, createdAt: nowIso })
        .run()
    }
    count += 1
  }
  return count
}

function importTemplateItemsInTx(tx: DbOrTx, actor: SessionActor, rawItems: unknown[]): number {
  const isMgmt = isManagementRole(actor.role)
  let count = 0
  for (let i = 0; i < rawItems.length; i += 1) {
    const raw = rawItems[i]
    const input = parseImportItem(
      courseTemplateSchema,
      raw,
      'INVALID_TEMPLATE_ITEM',
      `Template item #${i + 1}`,
    )
    const companyCode =
      isPlainObject(raw) && typeof raw.companyCode === 'string' ? raw.companyCode : null
    const companyName =
      isPlainObject(raw) && typeof raw.companyName === 'string' ? raw.companyName : null
    const companyId =
      actor.role === 'company'
        ? actor.companyId
        : resolveAdminCompanyIdInTx(tx, actor, input.companyId, companyCode, companyName)
    if (!companyId) {
      throw new DaoError(400, 'COMPANY_REQUIRED', `Template item #${i + 1} requires a company`)
    }
    const sanitizedDefaultSessions = input.defaultSessions.map((s) => {
      if (!isMgmt || !s.lecturerId) return { ...s, lecturerId: null }
      const validSub = resolveLecturerIdInTx(tx, s.lecturerId, null, true)
      if (!validSub || isLecturerBlockedInTx(tx, companyId, validSub)) {
        return { ...s, lecturerId: null }
      }
      return { ...s, lecturerId: validSub }
    })
    createTemplateInTx(tx, actor, {
      ...input,
      companyId,
      className: input.className ?? '',
      labels: input.labels ?? [],
      defaultSessions: sanitizedDefaultSessions,
      lecturerPayoutOverrideMode: isMgmt ? input.lecturerPayoutOverrideMode : 'auto',
      lecturerPayoutOverrideValue: isMgmt ? (input.lecturerPayoutOverrideValue ?? null) : null,
      seniorLecturerPayoutOverrideValue: isMgmt
        ? (input.seniorLecturerPayoutOverrideValue ?? null)
        : null,
      internalNotes: isMgmt ? input.internalNotes : '',
    })
    count += 1
  }
  return count
}

function importCourseItemsInTx(
  tx: DbOrTx,
  actor: SessionActor,
  rawItems: unknown[],
  nowIso: string,
): number {
  const isMgmt = isManagementRole(actor.role)
  let count = 0
  for (let i = 0; i < rawItems.length; i += 1) {
    const raw = rawItems[i]
    const item = parseImportItem(
      importCourseItemSchema,
      raw,
      'INVALID_COURSE_ITEM',
      `Course item #${i + 1}`,
    )
    const companyId =
      actor.role === 'company'
        ? actor.companyId
        : resolveAdminCompanyIdInTx(tx, actor, item.companyId, item.companyCode, item.companyName)
    if (!companyId) {
      throw new DaoError(400, 'COMPANY_REQUIRED', `Course item #${i + 1} requires a company`)
    }

    let lecturerId = isMgmt
      ? resolveLecturerIdInTx(tx, item.lecturerId, item.lecturerEmail, true)
      : null
    const rawStatus = isPlainObject(raw) && typeof raw.status === 'string' ? raw.status : undefined
    let status: CourseStatus =
      item.targetMode === 'published' ||
      item.targetMode === 'assigned' ||
      item.targetMode === 'draft'
        ? item.targetMode
        : rawStatus === 'published' ||
            rawStatus === 'assigned' ||
            rawStatus === 'draft' ||
            (isMgmt && (rawStatus === 'completed' || rawStatus === 'cancelled'))
          ? rawStatus
          : 'draft'

    if (!isMgmt && status !== 'draft' && status !== 'published') {
      status = 'draft'
      lecturerId = null
    }
    if (lecturerId && isLecturerBlockedInTx(tx, companyId, lecturerId)) {
      lecturerId = null
    }
    if (status === 'published' || status === 'cancelled') {
      lecturerId = null
    }
    const isArchivedImport = isMgmt && Boolean(item.archivedAt)
    const rawSchedule = computeCourseSchedule(item.sessions)
    const sanitizedSessions = rawSchedule.sortedSessions.map((s) => {
      if (
        !isMgmt ||
        !s.lecturerId ||
        status === 'published' ||
        status === 'cancelled' ||
        (lecturerId && s.lecturerId === lecturerId)
      ) {
        return { ...s, lecturerId: null }
      }
      const validSub = resolveLecturerIdInTx(tx, s.lecturerId, null, true)
      if (!validSub || isLecturerBlockedInTx(tx, companyId, validSub)) {
        return { ...s, lecturerId: null }
      }
      return { ...s, lecturerId: validSub }
    })

    if (status === 'assigned' || status === 'completed') {
      if (!lecturerId) {
        status = 'draft'
      } else if (status === 'assigned' && !isArchivedImport) {
        const primarySessions = sanitizedSessions.filter(
          (s) => !s.lecturerId || s.lecturerId === lecturerId,
        )
        if (
          primarySessions.length > 0 &&
          hasLecturerOverlapInTx(tx, lecturerId, primarySessions).overlap
        ) {
          status = 'draft'
          lecturerId = null
        }
      }
    }

    const finalSessions = sanitizedSessions.map((s) => {
      if (!s.lecturerId) return s
      if (!lecturerId || s.lecturerId === lecturerId) return { ...s, lecturerId: null }
      if (status === 'assigned' && !isArchivedImport) {
        if (hasLecturerOverlapInTx(tx, s.lecturerId, [s]).overlap) {
          return { ...s, lecturerId: null }
        }
      }
      return s
    })

    const rawCode = item.courseCode?.trim() || undefined
    const existingByCode = rawCode
      ? tx.select({ id: courses.id }).from(courses).where(eq(courses.courseCode, rawCode)).get()
      : undefined
    const created = createCourseInTx(
      tx,
      actor,
      {
        courseCode: existingByCode ? undefined : rawCode,
        companyId,
        lecturerId,
        templateId: null,
        title: item.title,
        description: item.description,
        className: item.className ?? '',
        labels: item.labels ?? [],
        currency: item.currency ?? 'EUR',
        claimMode: item.claimMode ?? 'instant',
        freeCancellationUntil: item.freeCancellationUntil ?? null,
        cancellationBilling: isMgmt ? item.cancellationBilling : undefined,
        deliveryNote: isMgmt ? item.deliveryNote : undefined,
        clientBillingStatus: isMgmt ? item.clientBillingStatus : undefined,
        status,
        requiresExam: item.requiresExam,
        requiresCertification: item.requiresCertification,
        accessType: item.accessType,
        credentialsProvided: item.credentialsProvided,
        meetingLink: item.meetingLink ?? null,
        companyPriceCents: item.companyPriceCents,
        lecturerPayoutMode: isMgmt ? item.lecturerPayoutMode : 'auto',
        lecturerPayoutValue: isMgmt ? (item.lecturerPayoutValue ?? null) : null,
        seniorLecturerPayoutValue: isMgmt ? (item.seniorLecturerPayoutValue ?? null) : null,
        internalNotes: isMgmt ? item.internalNotes : '',
        sessions: finalSessions,
        saveAsTemplate: false,
      },
      undefined,
      { archivedAt: isArchivedImport ? item.archivedAt : null },
    )
    if (
      isMgmt &&
      (Boolean(item.clientInvoicedAt) || Boolean(item.clientPaidAt) || Boolean(item.completedAt))
    ) {
      const canInvoiced =
        created.clientBillingStatus === 'invoiced' || created.clientBillingStatus === 'paid'
      const canPaid = created.clientBillingStatus === 'paid'
      const patch = {
        ...(item.clientInvoicedAt && canInvoiced
          ? { clientInvoicedAt: item.clientInvoicedAt }
          : {}),
        ...(item.clientPaidAt && canPaid ? { clientPaidAt: item.clientPaidAt } : {}),
        ...(item.completedAt && status === 'completed' ? { completedAt: item.completedAt } : {}),
      }
      if (Object.keys(patch).length > 0) {
        tx.update(courses)
          .set({ ...patch, updatedAt: nowIso })
          .where(eq(courses.id, created.id))
          .run()
      }
    }
    count += 1
  }
  return count
}

function normalizeSingleCourseEnvelope(raw: unknown): unknown {
  if (!isPlainObject(raw)) return raw
  if (typeof raw.entity === 'string' && raw.entity.trim().toLowerCase() === 'course') {
    if (Array.isArray(raw.items) || raw.data !== undefined) {
      return { ...raw, entity: 'courses' }
    }
    return {
      schemaVersion: typeof raw.schemaVersion === 'string' ? raw.schemaVersion : 'luminovia.v1',
      entity: 'courses',
      items: [raw],
    }
  }
  if (
    raw.entity === 'courses' &&
    !Array.isArray(raw.items) &&
    raw.data === undefined &&
    Array.isArray(raw.courses)
  ) {
    return { ...raw, items: raw.courses }
  }
  return raw
}

export function importEntityEnvelope(
  actor: SessionActor,
  rawPayload: unknown,
  db: AppDatabase = getDb().db,
): UniversalImportResult {
  const envelope = parseImportItem(
    universalEntityImportSchema,
    normalizeSingleCourseEnvelope(rawPayload),
    'INVALID_IMPORT_ENVELOPE',
    'Invalid import envelope',
  )
  const nowIso = nowUtcIso()
  const isMgmt = isManagementRole(actor.role)
  const needsLecturerHash =
    isMgmt && (envelope.entity === 'lecturers' || envelope.entity === 'bundle')
  const fallbackPasswordHash = needsLecturerHash
    ? Bun.password.hashSync(randomBytes(24).toString('base64url'), { algorithm: 'argon2id' })
    : ''
  const revokedUserIds: string[] = []

  const result = db.transaction(
    (tx) => {
      const details: Record<string, number> = {}
      const getItems = (key: string) => extractEntityItems(envelope.items, envelope.data, key)
      switch (envelope.entity) {
        case 'wiki':
          if (!isMgmt)
            throw new DaoError(403, 'FORBIDDEN', 'Only management can import wiki articles')
          details.wiki = importWikiItemsInTx(tx, getItems('wiki'), nowIso)
          break
        case 'companies':
          if (!isMgmt) throw new DaoError(403, 'FORBIDDEN', 'Only management can import companies')
          details.companies = importCompanyItemsInTx(
            tx,
            getItems('companies'),
            nowIso,
            revokedUserIds,
          )
          break
        case 'lecturers':
          if (!isMgmt) throw new DaoError(403, 'FORBIDDEN', 'Only management can import lecturers')
          details.lecturers = importLecturerItemsInTx(
            tx,
            actor,
            getItems('lecturers'),
            fallbackPasswordHash,
            nowIso,
            revokedUserIds,
          )
          break
        case 'templates':
          if (isLecturerRole(actor.role))
            throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot import course templates')
          details.templates = importTemplateItemsInTx(tx, actor, getItems('templates'))
          break
        case 'courses':
          if (isLecturerRole(actor.role))
            throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot import courses')
          details.courses = importCourseItemsInTx(tx, actor, getItems('courses'), nowIso)
          break
        case 'invoices':
          if (actor.role === 'company')
            throw new DaoError(403, 'FORBIDDEN', 'Companies cannot import lecturer invoices')
          details.invoices = importInvoiceItemsInTx(tx, actor, getItems('invoices'), nowIso)
          break
        case 'ratings':
          if (isLecturerRole(actor.role))
            throw new DaoError(403, 'FORBIDDEN', 'Lecturers cannot import ratings')
          details.ratings = importRatingItemsInTx(tx, actor, getItems('ratings'), nowIso)
          break
        case 'tickets':
          details.tickets = importTicketItemsInTx(tx, actor, getItems('tickets'), nowIso)
          break
        case 'logs':
          if (actor.role !== 'admin')
            throw new DaoError(403, 'FORBIDDEN', 'Only admins can import audit logs')
          details.logs = importLogItemsInTx(tx, getItems('auditLogs'), nowIso)
          break
        case 'bundle': {
          if (!isPlainObject(envelope.data)) {
            throw new DaoError(
              400,
              'INVALID_BUNDLE',
              'Bundle import requires a "data" object containing entity arrays',
            )
          }
          const d = envelope.data
          if (isMgmt && Array.isArray(d.companies))
            details.companies = importCompanyItemsInTx(tx, d.companies, nowIso, revokedUserIds)
          if (isMgmt && Array.isArray(d.lecturers))
            details.lecturers = importLecturerItemsInTx(
              tx,
              actor,
              d.lecturers,
              fallbackPasswordHash,
              nowIso,
              revokedUserIds,
              actor.role !== 'admin',
            )
          if (isMgmt && Array.isArray(d.wiki))
            details.wiki = importWikiItemsInTx(tx, d.wiki, nowIso)
          if ((isMgmt || actor.role === 'company') && Array.isArray(d.templates))
            details.templates = importTemplateItemsInTx(tx, actor, d.templates)
          if ((isMgmt || actor.role === 'company') && Array.isArray(d.courses))
            details.courses = importCourseItemsInTx(tx, actor, d.courses, nowIso)
          if (
            (isMgmt || isLecturerRole(actor.role) || actor.isLecturer) &&
            Array.isArray(d.invoices)
          )
            details.invoices = importInvoiceItemsInTx(tx, actor, d.invoices, nowIso)
          if ((isMgmt || actor.role === 'company') && Array.isArray(d.ratings))
            details.ratings = importRatingItemsInTx(tx, actor, d.ratings, nowIso)
          if (Array.isArray(d.tickets))
            details.tickets = importTicketItemsInTx(tx, actor, d.tickets, nowIso)
          if (actor.role === 'admin' && d.logs !== undefined) {
            const logItems = Array.isArray(d.logs)
              ? d.logs
              : isPlainObject(d.logs) && Array.isArray(d.logs.auditLogs)
                ? d.logs.auditLogs
                : null
            if (logItems) details.logs = importLogItemsInTx(tx, logItems, nowIso)
          }
          break
        }
      }

      const importedCount = Object.values(details).reduce((sum, n) => sum + n, 0)
      insertAuditLogInTx(tx, {
        actor,
        action: 'import.entity_executed',
        entityType: 'import',
        entityId: envelope.entity,
        summary: `Imported ${importedCount} record(s) for entity "${envelope.entity}"`,
        details,
        nowIso,
      })
      return { entity: envelope.entity, importedCount, details }
    },
    { behavior: 'immediate' },
  )
  if (revokedUserIds.length > 0) revokeInviteTokensForUsers(revokedUserIds)
  return result
}
