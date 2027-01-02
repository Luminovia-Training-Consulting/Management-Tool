import { randomBytes } from 'node:crypto'
import { and, eq, ne } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, courses, users } from '../db/schema'
import { isLecturerRole, isManagementRole } from '../../shared/schemas/common'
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
import { DaoError, insertAuditLogInTx, isLecturerUserSql } from './audit.dao'
import type { DbOrTx, SessionActor } from './audit.dao'
import {
  createPlaceholderLecturerInTx,
  enrichCoursesWithCompanionEntities,
  findUniqueLecturerByNameInTx,
  maybeCreateCompanyAccountInTx,
  resolveOrCreateImportCompanyInTx,
} from './course-import-helpers.dao'
import {
  computeCourseSchedule,
  hasLecturerOverlapInTx,
  isLecturerBlockedInTx,
} from './course-rules.dao'
import { createCourseInTx } from './courses.dao'
import type { CourseDto } from './course-rules.dao'
import { createTemplateInTx } from './templates.dao'
import type { CourseTemplateDto } from './templates.dao'

export { enrichCoursesWithCompanionEntities, resolveOrCreateImportCompanyInTx }

export interface ExecuteImportResult {
  importedCount: number
  courses: CourseDto[]
  templates: CourseTemplateDto[]
  report: ImportExecutionReportDto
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
  const allUsers = db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      isLecturer: users.isLecturer,
      isActive: users.isActive,
    })
    .from(users)
    .all()
  const allLecturers = allUsers.filter(
    (u) => u.isActive && (isLecturerRole(u.role) || u.isLecturer),
  )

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
      const byId = item.lecturerId ? allLecturers.find((l) => l.id === item.lecturerId) : undefined
      const emailUser = lowerEmail
        ? allUsers.find((u) => u.email.toLowerCase() === lowerEmail)
        : undefined
      const byEmail =
        emailUser && emailUser.isActive && (isLecturerRole(emailUser.role) || emailUser.isLecturer)
          ? emailUser
          : undefined
      const blockedByEmail = Boolean(emailUser && !byEmail)
      const nameMatches =
        !blockedByEmail && lowerName
          ? allLecturers.filter((l) => l.name.trim().toLowerCase() === lowerName)
          : []
      const byUniqueName = nameMatches.length === 1 ? nameMatches[0] : undefined
      const matched = byId ?? byEmail ?? (emailUser ? undefined : byUniqueName)
      if (blockedByEmail && !byId) continue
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
  const needsHash = isMgmt && (autoCreateCompanyAccounts || autoCreateLecturers)
  const passwordHash =
    precomputedPasswordHash ??
    (needsHash ? Bun.password.hashSync(randomBytes(24).toString('base64url')) : '')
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

        const companyLookupOpts = {
          explicitCompanyId: isMgmt
            ? item.overrideCompanyId !== undefined
              ? item.overrideCompanyId
              : (request.globalCompanyId ?? null)
            : actor.companyId,
          itemCompanyId: item.companyId ?? null,
          companyCode: item.companyCode ?? null,
          companyName: item.companyName ?? null,
          contactPerson: item.companyContactPerson ?? null,
          contactEmail: item.companyContactEmail ?? null,
          phone: item.companyPhone ?? null,
          address: item.companyAddress ?? null,
          defaultHasCredentials: item.companyDefaultHasCredentials,
          defaultLecturerPayoutMode: item.companyDefaultPayoutMode,
          defaultLecturerPayoutValue: item.companyDefaultPayoutValue,
          defaultSeniorPayoutValue: item.companyDefaultSeniorPayoutValue,
        }

        const localCompanies: typeof createdCompanies = []
        const localAccounts: typeof createdAccounts = []
        const hasExplicitLecturerOverride = Boolean(
          isMgmt && (item.overrideLecturerId !== undefined || request.globalLecturerId != null),
        )
        const clearSessionLecturers =
          !isMgmt ||
          ignoreFileLecturers ||
          targetMode === 'published' ||
          hasExplicitLecturerOverride
        const rawNormalizedSessions = item.sessions.map((s) => ({
          ...s,
          startTime: s.startTime ?? '09:00',
          endTime: s.endTime ?? '17:00',
          label: s.label ?? '',
          ...(clearSessionLecturers ? { lecturerId: null } : {}),
        }))
        const schedule = computeCourseSchedule(rawNormalizedSessions)

        let cachedCompanyRes: ReturnType<typeof resolveOrCreateImportCompanyInTx> = null
        if (targetMode !== 'template' && skipDuplicates) {
          cachedCompanyRes = resolveOrCreateImportCompanyInTx(sp, actor, {
            ...companyLookupOpts,
            autoCreate: false,
          })
          const codeMatch =
            item.courseCode?.trim() && (isMgmt || cachedCompanyRes)
              ? sp
                  .select({
                    id: courses.id,
                    courseCode: courses.courseCode,
                    companyId: courses.companyId,
                  })
                  .from(courses)
                  .where(
                    isMgmt
                      ? eq(courses.courseCode, item.courseCode.trim())
                      : and(
                          eq(courses.courseCode, item.courseCode.trim()),
                          eq(courses.companyId, cachedCompanyRes!.id),
                        ),
                  )
                  .get()
              : undefined
          const keyMatch =
            !codeMatch &&
            cachedCompanyRes &&
            sp
              .select({ id: courses.id, courseCode: courses.courseCode, title: courses.title })
              .from(courses)
              .where(
                and(
                  eq(courses.companyId, cachedCompanyRes.id),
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
                companyName: cachedCompanyRes?.name ?? item.companyName ?? undefined,
                reasonCode: 'DUPLICATE_COURSE',
                message: `Übersprungen: Kurs existiert bereits (${dup.courseCode})`,
              },
            }
          }
        }

        const companyRes =
          cachedCompanyRes ??
          resolveOrCreateImportCompanyInTx(sp, actor, {
            ...companyLookupOpts,
            autoCreate: autoCreateCompanies,
          })
        if (!companyRes) {
          throw new DaoError(400, 'COMPANY_REQUIRED', `Missing company mapping for "${item.title}"`)
        }

        const normalizedSessions = rawNormalizedSessions.map((s) => {
          if (!s.lecturerId) return s
          const validSub = sp
            .select({ id: users.id })
            .from(users)
            .where(and(eq(users.id, s.lecturerId), eq(users.isActive, true), isLecturerUserSql()))
            .get()
          if (!validSub || isLecturerBlockedInTx(sp, companyRes.id, validSub.id)) {
            return { ...s, lecturerId: null }
          }
          return s
        })

        let autoCreatedCompanyAccount = false
        if (companyRes.created) {
          localCompanies.push({
            id: companyRes.id,
            code: companyRes.code,
            name: companyRes.name,
            contactEmail: companyRes.contactEmail,
          })
          if (autoCreateCompanyAccounts) {
            const acc = maybeCreateCompanyAccountInTx(sp, actor, companyRes, passwordHash, nowIso)
            if (acc) {
              autoCreatedCompanyAccount = true
              localAccounts.push(acc)
            }
          }
        }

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

        let lecturerId: string | null = !isMgmt
          ? null
          : item.overrideLecturerId !== undefined
            ? item.overrideLecturerId
            : request.globalLecturerId != null
              ? request.globalLecturerId
              : ignoreFileLecturers
                ? null
                : (item.lecturerId ?? null)
        let autoCreatedLecturerAccount = false
        let downgradeReason: { code: string; msg: string } | null = null

        if (isMgmt && lecturerId && !hasExplicitLecturerOverride) {
          const validLec = sp
            .select({ id: users.id })
            .from(users)
            .where(and(eq(users.id, lecturerId), eq(users.isActive, true), isLecturerUserSql()))
            .get()
          if (!validLec) {
            lecturerId = null
          }
        }

        if (
          isMgmt &&
          targetMode !== 'published' &&
          !lecturerId &&
          !ignoreFileLecturers &&
          !hasExplicitLecturerOverride
        ) {
          let emailMatchedAnyUser = false
          if (item.lecturerEmail) {
            const byEmail = sp
              .select({
                id: users.id,
                isActive: users.isActive,
                role: users.role,
                isLecturer: users.isLecturer,
              })
              .from(users)
              .where(eq(users.email, item.lecturerEmail.trim().toLowerCase()))
              .get()
            if (byEmail) {
              emailMatchedAnyUser = true
              if (byEmail.isActive && (isLecturerRole(byEmail.role) || byEmail.isLecturer)) {
                lecturerId = byEmail.id
              }
            }
          }
          if (!lecturerId && !emailMatchedAnyUser && item.lecturerName) {
            lecturerId = findUniqueLecturerByNameInTx(sp, item.lecturerName)?.id ?? null
          }
          if (
            !lecturerId &&
            !emailMatchedAnyUser &&
            autoCreateLecturers &&
            (item.lecturerEmail || item.lecturerName)
          ) {
            const created = createPlaceholderLecturerInTx(sp, actor, item, passwordHash, nowIso)
            lecturerId = created.id
            autoCreatedLecturerAccount = true
            localAccounts.push(created)
          }
        }

        if (
          targetMode === 'draft' &&
          lecturerId &&
          !hasExplicitLecturerOverride &&
          isLecturerBlockedInTx(sp, companyRes.id, lecturerId)
        ) {
          lecturerId = null
        }
        if (targetMode === 'assigned' && !lecturerId) {
          if (
            (ignoreFileLecturers || item.lecturerId || item.lecturerEmail || item.lecturerName) &&
            item.overrideTargetMode !== 'assigned' &&
            !hasExplicitLecturerOverride
          ) {
            targetMode = 'published'
            downgradeReason = {
              code: 'LECTURER_UNRESOLVED',
              msg: 'Veröffentlicht (Dozent nicht aufgelöst/ignoriert)',
            }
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
          (item.lecturerId || item.lecturerEmail || item.lecturerName) &&
          !hasExplicitLecturerOverride
        ) {
          const primarySessions = normalizedSessions.filter(
            (s) => !s.lecturerId || s.lecturerId === lecturerId,
          )
          const blocked = isLecturerBlockedInTx(sp, companyRes.id, lecturerId)
          const overlap =
            primarySessions.length > 0 &&
            hasLecturerOverlapInTx(sp, lecturerId, primarySessions).overlap
          if (blocked || overlap) {
            targetMode = 'draft'
            lecturerId = null
            downgradeReason = blocked
              ? {
                  code: 'LECTURER_BLOCKED',
                  msg: 'Als Entwurf importiert (Dozent beim Unternehmen gesperrt)',
                }
              : { code: 'CALENDAR_OVERLAP', msg: 'Als Entwurf importiert (Terminüberschneidung)' }
          }
        }
        const effectiveSessions = normalizedSessions.map((s) => {
          if (!s.lecturerId) return s
          if (targetMode === 'published' || !lecturerId || s.lecturerId === lecturerId) {
            return { ...s, lecturerId: null }
          }
          if (targetMode === 'assigned') {
            const subOverlap = hasLecturerOverlapInTx(sp, s.lecturerId, [s]).overlap
            if (subOverlap) return { ...s, lecturerId: null }
          }
          return s
        })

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
          clientBillingStatus: isMgmt ? item.clientBillingStatus : undefined,
          cancellationBilling: isMgmt ? item.cancellationBilling : undefined,
          deliveryNote: isMgmt ? item.deliveryNote : undefined,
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
          sessions: effectiveSessions,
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
            lecturerName: targetMode === 'published' ? null : (course.lecturerName ?? null),
            autoCreatedCompany: companyRes.created,
            autoCreatedCompanyAccount,
            autoCreatedLecturerAccount,
            ...(downgradeReason ? { reasonCode: downgradeReason.code } : {}),
            message: downgradeReason?.msg ?? '100% importiert',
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
