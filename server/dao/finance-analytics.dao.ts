import { and, eq, gte, inArray, lte, or } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, courses, courseSessions, invoices, ratings, users } from '../db/schema'
import type { CourseRow, InvoiceRow } from '../db/schema'
import { isLecturerRole, isManagementRole } from '../../shared/schemas/common'
import type { CurrencyCode } from '../../shared/schemas/common'
import {
  countInclusiveDays,
  formatBerlinDate,
  STANDARD_WORKING_DAYS_PER_YEAR,
} from '../../shared/utils/dates'
import {
  computeAvgRating,
  convertMoneyCents,
  isCrossCurrencyAmountMismatch,
} from '../../shared/utils/money'
import { getCachedExchangeRates } from '../utils/fx-rates'
import { isLecturerUserSql, safeJsonParse } from './audit.dao'
import type { SessionActor } from './audit.dao'

const MONTHS = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'] as const
const QUARTER_MONTHS = [
  ['Q1', ['01', '02', '03']],
  ['Q2', ['04', '05', '06']],
  ['Q3', ['07', '08', '09']],
  ['Q4', ['10', '11', '12']],
] as const
const pct1 = (num: number, den: number) => (den > 0 ? Math.round((num / den) * 1000) / 10 : 0)
const sumBy = <T>(items: T[], fn: (item: T) => number) => items.reduce((acc, it) => acc + fn(it), 0)
const toEurCents = (cents: number, currency: CurrencyCode): number =>
  convertMoneyCents(cents, currency, 'EUR', getCachedExchangeRates())

function utilizationPct(taughtDays: number, yearSpan = 1): number {
  const denom = STANDARD_WORKING_DAYS_PER_YEAR * Math.max(1, yearSpan)
  return Math.min(100, Math.round((taughtDays / denom) * 1000) / 10)
}

export function resolveExpectedAmount(
  course:
    | {
        lecturerId: string | null
        currency: CurrencyCode
        lecturerFeeCents: number
        payoutSplitsJson: string
      }
    | null
    | undefined,
  lecturerId: string,
): number | null {
  if (!course) return null
  const splits = safeJsonParse<Array<{ lecturerId?: string; amountCents?: number }>>(
    course.payoutSplitsJson,
    [],
  )
  if (splits.length > 0) {
    const own = splits.find((s) => s.lecturerId === lecturerId)
    return typeof own?.amountCents === 'number' ? own.amountCents : null
  }
  return course.lecturerId === lecturerId ? course.lecturerFeeCents : null
}

function invoiceMismatchCount(
  invs: readonly InvoiceRow[],
  courseById: ReadonlyMap<string, CourseRow>,
): number {
  let count = 0
  const rates = getCachedExchangeRates()
  for (const inv of invs) {
    if (inv.status === 'rejected' || !inv.courseId) continue
    const course = courseById.get(inv.courseId)
    if (!course) continue
    const expected = resolveExpectedAmount(course, inv.lecturerId)
    if (expected === null) continue
    if (inv.currency === course.currency) {
      if (inv.amountCents !== expected) count += 1
    } else if (
      isCrossCurrencyAmountMismatch(inv.amountCents, inv.currency, expected, course.currency, rates)
    ) {
      count += 1
    }
  }
  return count
}

import type {
  AdminFinanceSummaryDto,
  CompanyFinanceSummaryDto,
  FinanceSummaryDto,
  LecturerFinanceSummaryDto,
  OperationalCourseItem,
  PipelineBucket,
} from './finance-analytics.types'

export type {
  AdminFinanceSummaryDto,
  CompanyFinanceSummaryDto,
  FinanceSummaryDto,
  LecturerFinanceSummaryDto,
  OperationalCourseItem,
  PipelineBucket,
}

function bucket(items: readonly InvoiceRow[], status: InvoiceRow['status']): PipelineBucket {
  const matched = items.filter((i) => i.status === status)
  return {
    count: matched.length,
    amountCents: sumBy(matched, (i) => toEurCents(i.amountCents, i.currency)),
  }
}

function billingBucket(
  items: readonly CourseRow[],
  status: CourseRow['clientBillingStatus'],
): PipelineBucket {
  const matched = items.filter((c) => c.clientBillingStatus === status)
  return {
    count: matched.length,
    amountCents: sumBy(matched, (c) => toEurCents(c.companyPriceCents, c.currency)),
  }
}

function toOperationalItem(
  c: CourseRow,
  companyName: string,
  lecturerName: string | null,
  roleView: 'admin' | 'lecturer' | 'company',
): OperationalCourseItem {
  const item: OperationalCourseItem = {
    id: c.id,
    courseCode: c.courseCode,
    title: c.title,
    companyName,
    lecturerName,
    firstStartDate: c.firstStartDate,
    lastEndDate: c.lastEndDate,
    totalDays: c.totalDays,
    currency: c.currency,
    status: c.status,
  }
  if (roleView === 'admin') {
    item.clientBillingStatus = c.clientBillingStatus
    item.companyPriceCents = c.companyPriceCents
    item.lecturerFeeCents = c.lecturerFeeCents
    item.marginCents = c.companyPriceCents - c.lecturerFeeCents
  } else if (roleView === 'company') {
    item.clientBillingStatus = c.clientBillingStatus
    item.companyPriceCents = c.companyPriceCents
  } else {
    item.lecturerFeeCents = c.lecturerFeeCents
  }
  return item
}

function buildAdminSummary(
  db: AppDatabase,
  year: number | undefined,
  courseYear: ReturnType<typeof and> | undefined,
  invYear: ReturnType<typeof and> | undefined,
  ratingYear: ReturnType<typeof and> | undefined,
  todayBerlin: string,
): AdminFinanceSummaryDto {
  const allCourses = db.select().from(courses).where(courseYear).all()
  const allInvoices = db.select().from(invoices).where(invYear).all()
  const allRatings = db.select().from(ratings).where(ratingYear).all()
  const allCompanies = db.select().from(companies).all()
  const allUsers = db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      isLecturer: users.isLecturer,
      avatarFileId: users.avatarFileId,
    })
    .from(users)
    .all()
  const companyById = new Map(allCompanies.map((c) => [c.id, c]))
  const userById = new Map(allUsers.map((u) => [u.id, u]))
  const courseById = new Map(allCourses.map((c) => [c.id, c]))
  const missingInvCourseIds = [
    ...new Set(
      allInvoices
        .map((i) => i.courseId)
        .filter((id): id is string => Boolean(id) && !courseById.has(id!)),
    ),
  ]
  if (missingInvCourseIds.length > 0) {
    for (const c of db
      .select()
      .from(courses)
      .where(inArray(courses.id, missingInvCourseIds))
      .all()) {
      courseById.set(c.id, c)
    }
  }

  const billable = allCourses.filter(
    (c) =>
      c.status === 'assigned' ||
      c.status === 'completed' ||
      (c.status === 'cancelled' && c.cancellationBilling === 'billable'),
  )
  const activeNonArchived = allCourses.filter((c) => !c.archivedAt && c.status !== 'cancelled')
  const totalRevenueCents = sumBy(billable, (c) => toEurCents(c.companyPriceCents, c.currency))
  const totalLecturerFeesCents = sumBy(billable, (c) => toEurCents(c.lecturerFeeCents, c.currency))
  const yearSpanFor = (list: Array<{ firstStartDate: string }>) =>
    year === undefined
      ? Math.max(1, new Set(list.map((c) => c.firstStartDate.slice(0, 4))).size)
      : 1

  const apSummary = {
    open: bucket(allInvoices, 'open'),
    checked: bucket(allInvoices, 'checked'),
    paid: bucket(allInvoices, 'paid'),
    rejected: bucket(allInvoices, 'rejected'),
  }
  const arSummary = {
    unbilled: billingBucket(billable, 'unbilled'),
    invoiced: billingBucket(billable, 'invoiced'),
    paid: billingBucket(billable, 'paid'),
  }

  const cancelledBillable = allCourses.filter(
    (c) => c.status === 'cancelled' && c.cancellationBilling === 'billable',
  )
  const cancelledNoFee = allCourses.filter(
    (c) => c.status === 'cancelled' && c.cancellationBilling !== 'billable',
  )
  const perCurrencyMap = new Map<
    CurrencyCode,
    {
      currency: CurrencyCode
      coursesCount: number
      revenueCents: number
      feesCents: number
      profitCents: number
      openApCents: number
    }
  >()
  for (const c of billable) {
    const entry = perCurrencyMap.get(c.currency) ?? {
      currency: c.currency,
      coursesCount: 0,
      revenueCents: 0,
      feesCents: 0,
      profitCents: 0,
      openApCents: 0,
    }
    entry.coursesCount += 1
    entry.revenueCents += c.companyPriceCents
    entry.feesCents += c.lecturerFeeCents
    entry.profitCents += c.companyPriceCents - c.lecturerFeeCents
    perCurrencyMap.set(c.currency, entry)
  }
  for (const inv of allInvoices) {
    if (inv.status !== 'open' && inv.status !== 'checked') continue
    const entry = perCurrencyMap.get(inv.currency) ?? {
      currency: inv.currency,
      coursesCount: 0,
      revenueCents: 0,
      feesCents: 0,
      profitCents: 0,
      openApCents: 0,
    }
    entry.openApCents += inv.amountCents
    perCurrencyMap.set(inv.currency, entry)
  }

  let cumRev = 0
  let cumProfit = 0
  const monthlySeries = MONTHS.map((month) => {
    const mCourses = billable.filter((c) => c.firstStartDate.slice(5, 7) === month)
    const mInvs = allInvoices.filter((i) => i.createdAt.slice(5, 7) === month)
    const revenueCents = sumBy(mCourses, (c) => toEurCents(c.companyPriceCents, c.currency))
    const feesCents = sumBy(mCourses, (c) => toEurCents(c.lecturerFeeCents, c.currency))
    const profitCents = revenueCents - feesCents
    cumRev += revenueCents
    cumProfit += profitCents
    return {
      month,
      revenueCents,
      feesCents,
      profitCents,
      cumulativeRevenueCents: cumRev,
      cumulativeProfitCents: cumProfit,
      arUnbilledCents: sumBy(
        mCourses.filter((c) => c.clientBillingStatus === 'unbilled'),
        (c) => toEurCents(c.companyPriceCents, c.currency),
      ),
      arInvoicedCents: sumBy(
        mCourses.filter((c) => c.clientBillingStatus === 'invoiced'),
        (c) => toEurCents(c.companyPriceCents, c.currency),
      ),
      arPaidCents: sumBy(
        mCourses.filter((c) => c.clientBillingStatus === 'paid'),
        (c) => toEurCents(c.companyPriceCents, c.currency),
      ),
      apPaidCents: sumBy(
        mInvs.filter((i) => i.status === 'paid'),
        (i) => toEurCents(i.amountCents, i.currency),
      ),
      apPendingCents: sumBy(
        mInvs.filter((i) => i.status === 'open' || i.status === 'checked'),
        (i) => toEurCents(i.amountCents, i.currency),
      ),
      coursesCount: mCourses.length,
    }
  })

  const lecStats = new Map<
    string,
    { coursesCount: number; taughtDays: number; totalFeeCents: number; courses: CourseRow[] }
  >()
  for (const c of billable) {
    const splits = safeJsonParse<
      Array<{ lecturerId?: string; amountCents?: number; days?: number }>
    >(c.payoutSplitsJson, [])
    if (splits.length > 0) {
      const totalSplitDays = sumBy(splits, (s) => (typeof s.days === 'number' ? s.days : 0))
      const seenLecturers = new Set<string>()
      for (const s of splits) {
        if (!s.lecturerId) continue
        const bucket = lecStats.get(s.lecturerId) ?? {
          coursesCount: 0,
          taughtDays: 0,
          totalFeeCents: 0,
          courses: [],
        }
        if (!seenLecturers.has(s.lecturerId)) {
          bucket.coursesCount += 1
          bucket.courses.push(c)
          seenLecturers.add(s.lecturerId)
        }
        bucket.taughtDays +=
          typeof s.days === 'number'
            ? s.days
            : totalSplitDays === 0
              ? Math.round(c.totalDays / splits.length)
              : 0
        bucket.totalFeeCents += toEurCents(
          typeof s.amountCents === 'number' ? s.amountCents : 0,
          c.currency,
        )
        lecStats.set(s.lecturerId, bucket)
      }
    } else if (c.lecturerId) {
      const bucket = lecStats.get(c.lecturerId) ?? {
        coursesCount: 0,
        taughtDays: 0,
        totalFeeCents: 0,
        courses: [],
      }
      bucket.coursesCount += 1
      bucket.taughtDays += c.totalDays
      bucket.totalFeeCents += toEurCents(c.lecturerFeeCents, c.currency)
      bucket.courses.push(c)
      lecStats.set(c.lecturerId, bucket)
    }
  }

  const perLecturer = db
    .select()
    .from(users)
    .where(isLecturerUserSql())
    .all()
    .map((lec) => {
      const stats = lecStats.get(lec.id)
      const lecCourses = stats?.courses ?? []
      const taughtDays = stats?.taughtDays ?? 0
      const totalFeeCents = stats?.totalFeeCents ?? 0
      const lecInvs = allInvoices.filter((i) => i.lecturerId === lec.id)
      const stars = allRatings.filter((r) => r.lecturerId === lec.id).map((r) => r.stars)
      return {
        lecturerId: lec.id,
        lecturerName: lec.name,
        lecturerEmail: lec.email,
        lecturerAvatarFileId: lec.avatarFileId ?? null,
        coursesCount: stats?.coursesCount ?? 0,
        taughtDays,
        totalFeeCents,
        paidCents: sumBy(
          lecInvs.filter((i) => i.status === 'paid'),
          (i) => toEurCents(i.amountCents, i.currency),
        ),
        checkedInvoicesCents: sumBy(
          lecInvs.filter((i) => i.status === 'checked'),
          (i) => toEurCents(i.amountCents, i.currency),
        ),
        openInvoicesCents: sumBy(
          lecInvs.filter((i) => i.status === 'open'),
          (i) => toEurCents(i.amountCents, i.currency),
        ),
        utilizationPercent: utilizationPct(taughtDays, yearSpanFor(lecCourses)),
        avgDayRateCents: taughtDays > 0 ? Math.round(totalFeeCents / taughtDays) : 0,
        avgRating: computeAvgRating(stars),
        ratingCount: stars.length,
      }
    })

  const perCompany = allCompanies.map((comp) => {
    const compCourses = billable.filter((c) => c.companyId === comp.id)
    const totalSpendCents = sumBy(compCourses, (c) => toEurCents(c.companyPriceCents, c.currency))
    const totalFeesCents = sumBy(compCourses, (c) => toEurCents(c.lecturerFeeCents, c.currency))
    const totalProfitCents = totalSpendCents - totalFeesCents
    return {
      companyId: comp.id,
      companyName: comp.name,
      companyCode: comp.code,
      logoFileId: comp.logoFileId ?? null,
      labelTone: comp.labelTone,
      coursesCount: compCourses.length,
      totalSpendCents,
      totalFeesCents,
      totalProfitCents,
      marginPercent:
        totalSpendCents > 0 ? Math.round((totalProfitCents / totalSpendCents) * 1000) / 10 : 0,
      unbilledCents: sumBy(
        compCourses.filter((c) => c.clientBillingStatus === 'unbilled'),
        (c) => toEurCents(c.companyPriceCents, c.currency),
      ),
      invoicedCents: sumBy(
        compCourses.filter((c) => c.clientBillingStatus === 'invoiced'),
        (c) => toEurCents(c.companyPriceCents, c.currency),
      ),
      paidCents: sumBy(
        compCourses.filter((c) => c.clientBillingStatus === 'paid'),
        (c) => toEurCents(c.companyPriceCents, c.currency),
      ),
    }
  })

  const mapOp = (c: CourseRow) =>
    toOperationalItem(
      c,
      companyById.get(c.companyId)?.name ?? 'Unknown',
      c.lecturerId ? (userById.get(c.lecturerId)?.name ?? null) : null,
      'admin',
    )

  const totalProfitCents = totalRevenueCents - totalLecturerFeesCents
  const totalBillableDays = sumBy(billable, (c) => c.totalDays)
  const completedBillable = billable.filter(
    (c) =>
      c.status === 'completed' ||
      (c.status === 'cancelled' && c.cancellationBilling === 'billable'),
  )
  const assignedBillable = billable.filter((c) => c.status === 'assigned')
  const realizedRevenueCents = sumBy(completedBillable, (c) =>
    toEurCents(c.companyPriceCents, c.currency),
  )
  const realizedFeesCents = sumBy(completedBillable, (c) =>
    toEurCents(c.lecturerFeeCents, c.currency),
  )
  const scheduledRevenueCents = sumBy(assignedBillable, (c) =>
    toEurCents(c.companyPriceCents, c.currency),
  )
  const scheduledFeesCents = sumBy(assignedBillable, (c) =>
    toEurCents(c.lecturerFeeCents, c.currency),
  )

  return {
    role: 'admin',
    year: year ?? null,
    totalRevenueCents,
    totalLecturerFeesCents,
    totalProfitCents,
    marginRatePercent: pct1(totalProfitCents, totalRevenueCents),
    avgRevenuePerCourseCents:
      billable.length > 0 ? Math.round(totalRevenueCents / billable.length) : 0,
    avgRevenuePerDayCents:
      totalBillableDays > 0 ? Math.round(totalRevenueCents / totalBillableDays) : 0,
    avgMarginPerDayCents:
      totalBillableDays > 0 ? Math.round(totalProfitCents / totalBillableDays) : 0,
    collectionRatePercent: pct1(arSummary.paid.amountCents, totalRevenueCents),
    netCashPositionCents:
      arSummary.unbilled.amountCents +
      arSummary.invoiced.amountCents -
      (apSummary.open.amountCents + apSummary.checked.amountCents),
    realizedRevenueCents,
    realizedMarginCents: realizedRevenueCents - realizedFeesCents,
    scheduledRevenueCents,
    scheduledMarginCents: scheduledRevenueCents - scheduledFeesCents,
    totalCourses: activeNonArchived.length,
    openInvoicesCount: apSummary.open.count,
    openInvoicesCents: apSummary.open.amountCents,
    checkedInvoicesCount: apSummary.checked.count,
    checkedInvoicesCents: apSummary.checked.amountCents,
    rejectedInvoicesCount: apSummary.rejected.count,
    paidInvoicesCents: apSummary.paid.amountCents,
    mismatchInvoicesCount: invoiceMismatchCount(allInvoices, courseById),
    avgRating: computeAvgRating(allRatings.map((r) => r.stars)),
    arSummary,
    apSummary,
    stornoSummary: {
      billableCount: cancelledBillable.length,
      billableCents: sumBy(cancelledBillable, (c) => toEurCents(c.companyPriceCents, c.currency)),
      noFeeCount: cancelledNoFee.length,
      noFeeCents: sumBy(cancelledNoFee, (c) => toEurCents(c.companyPriceCents, c.currency)),
      archivedCount: allCourses.filter((c) => Boolean(c.archivedAt)).length,
    },
    perCurrency: Array.from(perCurrencyMap.values()),
    runningCourses: activeNonArchived
      .filter((c) => c.firstStartDate <= todayBerlin && c.lastEndDate >= todayBerlin)
      .slice(0, 8)
      .map(mapOp),
    upcomingCourses: activeNonArchived
      .filter((c) => c.firstStartDate > todayBerlin)
      .sort((a, b) => a.firstStartDate.localeCompare(b.firstStartDate))
      .slice(0, 8)
      .map(mapOp),
    unbilledCompletedCourses: completedBillable
      .filter((c) => c.clientBillingStatus === 'unbilled')
      .slice(0, 10)
      .map(mapOp),
    perLecturer,
    perCompany,
    monthlySeries,
    quarterlySeries: QUARTER_MONTHS.map(([quarter, months]) => {
      const mSet = new Set<string>(months)
      const qRows = monthlySeries.filter((m) => mSet.has(m.month))
      return {
        quarter,
        revenueCents: sumBy(qRows, (m) => m.revenueCents),
        lecturerCostCents: sumBy(qRows, (m) => m.feesCents),
        marginCents: sumBy(qRows, (m) => m.profitCents),
        coursesCount: sumBy(qRows, (m) => m.coursesCount),
      }
    }),
  }
}

export function getFinanceSummary(
  actor: SessionActor,
  year?: number,
  db: AppDatabase = getDb().db,
  scope?: 'platform' | 'personal',
): FinanceSummaryDto {
  const courseYear = year
    ? and(
        gte(courses.firstStartDate, `${year}-01-01`),
        lte(courses.firstStartDate, `${year}-12-31`),
      )
    : undefined
  const invYear = year
    ? and(
        gte(invoices.createdAt, `${year}-01-01T00:00:00.000Z`),
        lte(invoices.createdAt, `${year}-12-31T23:59:59.999Z`),
      )
    : undefined
  const ratingYear = year
    ? and(
        gte(ratings.createdAt, `${year}-01-01T00:00:00.000Z`),
        lte(ratings.createdAt, `${year}-12-31T23:59:59.999Z`),
      )
    : undefined
  const whereAll = (
    ...conds: Array<ReturnType<typeof eq> | ReturnType<typeof and> | undefined>
  ) => {
    const active = conds.filter((c): c is NonNullable<typeof c> => Boolean(c))
    return active.length > 0 ? and(...active) : undefined
  }
  const yearSpanFor = (list: Array<{ firstStartDate: string }>) =>
    year === undefined
      ? Math.max(1, new Set(list.map((c) => c.firstStartDate.slice(0, 4))).size)
      : 1
  const todayBerlin = formatBerlinDate()

  if (isManagementRole(actor.role) && scope !== 'personal') {
    return buildAdminSummary(db, year, courseYear, invYear, ratingYear, todayBerlin)
  }

  if (isLecturerRole(actor.role) || (isManagementRole(actor.role) && scope === 'personal')) {
    const subCourseIds = [
      ...new Set(
        db
          .select({ courseId: courseSessions.courseId })
          .from(courseSessions)
          .where(eq(courseSessions.lecturerId, actor.id))
          .all()
          .map((r) => r.courseId),
      ),
    ]
    const courseOwnerFilter =
      subCourseIds.length > 0
        ? or(eq(courses.lecturerId, actor.id), inArray(courses.id, subCourseIds))
        : eq(courses.lecturerId, actor.id)
    const ownCourses = db
      .select()
      .from(courses)
      .where(whereAll(courseOwnerFilter, courseYear))
      .all()
    const ownCourseIds = ownCourses.map((c) => c.id)
    const sessByCourse = new Map<
      string,
      Array<{ lecturerId: string | null; startDate: string; endDate: string }>
    >()
    if (ownCourseIds.length > 0) {
      for (const s of db
        .select({
          courseId: courseSessions.courseId,
          lecturerId: courseSessions.lecturerId,
          startDate: courseSessions.startDate,
          endDate: courseSessions.endDate,
        })
        .from(courseSessions)
        .where(inArray(courseSessions.courseId, ownCourseIds))
        .all()) {
        const list = sessByCourse.get(s.courseId) ?? []
        list.push({ lecturerId: s.lecturerId, startDate: s.startDate, endDate: s.endDate })
        sessByCourse.set(s.courseId, list)
      }
    }
    const actorShareFor = (c: CourseRow): { feeCents: number; days: number } => {
      const splits = safeJsonParse<
        Array<{ lecturerId?: string; amountCents?: number; days?: number }>
      >(c.payoutSplitsJson, [])
      if (splits.length > 0) {
        const own = splits.find((s) => s.lecturerId === actor.id)
        const feeCents = typeof own?.amountCents === 'number' ? own.amountCents : 0
        const sessDays = (sessByCourse.get(c.id) ?? [])
          .filter((s) => (s.lecturerId ?? c.lecturerId) === actor.id)
          .reduce((sum, s) => sum + countInclusiveDays(s.startDate, s.endDate), 0)
        const days = typeof own?.days === 'number' ? own.days : Math.max(0, sessDays)
        return { feeCents, days }
      }
      if (c.lecturerId === actor.id) return { feeCents: c.lecturerFeeCents, days: c.totalDays }
      return { feeCents: 0, days: 0 }
    }
    const ownInvs = db
      .select()
      .from(invoices)
      .where(whereAll(eq(invoices.lecturerId, actor.id), invYear))
      .all()
    const ownStars = db
      .select({ stars: ratings.stars })
      .from(ratings)
      .where(whereAll(eq(ratings.lecturerId, actor.id), ratingYear))
      .all()
      .map((r) => r.stars)
    const billable = ownCourses
      .filter((c) => c.status === 'assigned' || c.status === 'completed')
      .map((c) => ({ course: c, ...actorShareFor(c) }))
      .filter((e) => e.feeCents > 0 || e.days > 0 || e.course.lecturerId === actor.id)
    const taughtDays = sumBy(billable, (e) => e.days)
    const totalEarnedCents = sumBy(billable, (e) => toEurCents(e.feeCents, e.course.currency))
    const invoicePipeline = {
      open: bucket(ownInvs, 'open'),
      checked: bucket(ownInvs, 'checked'),
      paid: bucket(ownInvs, 'paid'),
      rejected: bucket(ownInvs, 'rejected'),
    }
    const coursesByStatus = { draft: 0, published: 0, assigned: 0, completed: 0, cancelled: 0 }
    for (const c of ownCourses) coursesByStatus[c.status] += 1

    const companyIds = [...new Set(ownCourses.map((c) => c.companyId))]
    const compNames = new Map(
      companyIds.length > 0
        ? db
            .select({ id: companies.id, name: companies.name })
            .from(companies)
            .where(inArray(companies.id, companyIds))
            .all()
            .map((c) => [c.id, c.name])
        : [],
    )
    const perCurrencyMap = new Map<
      CurrencyCode,
      {
        currency: CurrencyCode
        coursesCount: number
        earnedCents: number
        paidCents: number
        pendingCents: number
      }
    >()
    for (const { course: c, feeCents } of billable) {
      const e = perCurrencyMap.get(c.currency) ?? {
        currency: c.currency,
        coursesCount: 0,
        earnedCents: 0,
        paidCents: 0,
        pendingCents: 0,
      }
      e.coursesCount += 1
      e.earnedCents += feeCents
      perCurrencyMap.set(c.currency, e)
    }
    for (const i of ownInvs) {
      const e = perCurrencyMap.get(i.currency) ?? {
        currency: i.currency,
        coursesCount: 0,
        earnedCents: 0,
        paidCents: 0,
        pendingCents: 0,
      }
      if (i.status === 'paid') e.paidCents += i.amountCents
      if (i.status === 'open' || i.status === 'checked') e.pendingCents += i.amountCents
      perCurrencyMap.set(i.currency, e)
    }
    const avgDayRateCents = taughtDays > 0 ? Math.round(totalEarnedCents / taughtDays) : 0
    const invoicedTotal =
      invoicePipeline.open.amountCents +
      invoicePipeline.checked.amountCents +
      invoicePipeline.paid.amountCents
    let cumEarned = 0
    return {
      role: 'lecturer',
      year: year ?? null,
      totalEarnedCents,
      paidCents: invoicePipeline.paid.amountCents,
      openInvoicesCents: invoicePipeline.open.amountCents,
      openInvoicesCount: invoicePipeline.open.count,
      checkedInvoicesCents: invoicePipeline.checked.amountCents,
      checkedInvoicesCount: invoicePipeline.checked.count,
      totalCourses: billable.length,
      taughtDays,
      avgDayRateCents,
      avgDailyRateCents: avgDayRateCents,
      avgFeePerCourseCents:
        billable.length > 0 ? Math.round(totalEarnedCents / billable.length) : 0,
      realizedEarningsCents: sumBy(
        billable.filter((e) => e.course.status === 'completed'),
        (e) => toEurCents(e.feeCents, e.course.currency),
      ),
      scheduledEarningsCents: sumBy(
        billable.filter((e) => e.course.status === 'assigned'),
        (e) => toEurCents(e.feeCents, e.course.currency),
      ),
      invoicedRatePercent: pct1(invoicedTotal, totalEarnedCents),
      utilizationPercent: utilizationPct(taughtDays, yearSpanFor(billable.map((e) => e.course))),
      avgRating: computeAvgRating(ownStars),
      ratingCount: ownStars.length,
      coursesByStatus,
      invoicePipeline,
      perCurrency: Array.from(perCurrencyMap.values()),
      runningCourses: billable
        .filter(
          (e) =>
            !e.course.archivedAt &&
            e.course.firstStartDate <= todayBerlin &&
            e.course.lastEndDate >= todayBerlin,
        )
        .slice(0, 6)
        .map(({ course: c, feeCents }) => ({
          ...toOperationalItem(c, compNames.get(c.companyId) ?? 'Unknown', actor.name, 'lecturer'),
          lecturerFeeCents: feeCents,
        })),
      upcomingCourses: billable
        .filter((e) => !e.course.archivedAt && e.course.firstStartDate > todayBerlin)
        .sort((a, b) => a.course.firstStartDate.localeCompare(b.course.firstStartDate))
        .slice(0, 6)
        .map(({ course: c, feeCents }) => ({
          ...toOperationalItem(c, compNames.get(c.companyId) ?? 'Unknown', actor.name, 'lecturer'),
          lecturerFeeCents: feeCents,
        })),
      monthlyEarnings: MONTHS.map((month) => {
        const mEntries = billable.filter((e) => e.course.firstStartDate.slice(5, 7) === month)
        const mInvs = ownInvs.filter(
          (i) => i.createdAt.slice(5, 7) === month && i.status === 'paid',
        )
        const earnedCents = sumBy(mEntries, (e) => toEurCents(e.feeCents, e.course.currency))
        cumEarned += earnedCents
        return {
          month,
          earnedCents,
          cumulativeEarnedCents: cumEarned,
          paidCents: sumBy(mInvs, (i) => toEurCents(i.amountCents, i.currency)),
          coursesCount: mEntries.length,
        }
      }),
      quarterlyEarnings: QUARTER_MONTHS.map(([quarter, months]) => {
        const mSet = new Set<string>(months)
        const qEntries = billable.filter((e) => mSet.has(e.course.firstStartDate.slice(5, 7)))
        return {
          quarter,
          earningsCents: sumBy(qEntries, (e) => toEurCents(e.feeCents, e.course.currency)),
          taughtDays: sumBy(qEntries, (e) => e.days),
          coursesCount: qEntries.length,
        }
      }),
    }
  }

  // Company role: NEVER return lecturer fees, invoices, or profit margins!
  const compCourses = actor.companyId
    ? db
        .select()
        .from(courses)
        .where(whereAll(eq(courses.companyId, actor.companyId), courseYear))
        .all()
    : []
  const compRatings = actor.companyId
    ? db
        .select({ lecturerId: ratings.lecturerId, stars: ratings.stars })
        .from(ratings)
        .where(whereAll(eq(ratings.companyId, actor.companyId), ratingYear))
        .all()
    : []
  const nonCancelled = compCourses.filter((c) => !c.archivedAt && c.status !== 'cancelled')
  const billable = compCourses.filter(
    (c) =>
      c.status === 'assigned' ||
      c.status === 'completed' ||
      (c.status === 'cancelled' && c.cancellationBilling === 'billable'),
  )
  const totalSpendCents = sumBy(billable, (c) => toEurCents(c.companyPriceCents, c.currency))
  const totalDays = sumBy(billable, (c) => c.totalDays)
  const assignedIds = [
    ...new Set(billable.map((c) => c.lecturerId).filter((id): id is string => Boolean(id))),
  ]
  const lecturerUsers = new Map(
    assignedIds.length > 0
      ? db
          .select({ id: users.id, name: users.name, avatarFileId: users.avatarFileId })
          .from(users)
          .where(inArray(users.id, assignedIds))
          .all()
          .map((u) => [u.id, { name: u.name, avatarFileId: u.avatarFileId ?? null }])
      : [],
  )
  const perLecturerMap = new Map<
    string,
    {
      lecturerId: string
      lecturerName: string
      lecturerAvatarFileId: string | null
      coursesCount: number
      taughtDays: number
    }
  >()
  const perCurrencyMap = new Map<
    CurrencyCode,
    { currency: CurrencyCode; coursesCount: number; spendCents: number }
  >()
  const topicMap = new Map<string, { label: string; coursesCount: number; spendCents: number }>()
  for (const c of billable) {
    const cur = perCurrencyMap.get(c.currency) ?? {
      currency: c.currency,
      coursesCount: 0,
      spendCents: 0,
    }
    cur.coursesCount += 1
    cur.spendCents += c.companyPriceCents
    perCurrencyMap.set(c.currency, cur)
    const eurPrice = toEurCents(c.companyPriceCents, c.currency)
    for (const label of safeJsonParse<string[]>(c.labelsJson, [])) {
      const t = topicMap.get(label) ?? { label, coursesCount: 0, spendCents: 0 }
      t.coursesCount += 1
      t.spendCents += eurPrice
      topicMap.set(label, t)
    }
    if (!c.lecturerId) continue
    const lec = lecturerUsers.get(c.lecturerId)
    const entry = perLecturerMap.get(c.lecturerId) ?? {
      lecturerId: c.lecturerId,
      lecturerName: lec?.name ?? 'Unknown',
      lecturerAvatarFileId: lec?.avatarFileId ?? null,
      coursesCount: 0,
      taughtDays: 0,
    }
    entry.coursesCount += 1
    entry.taughtDays += c.totalDays
    perLecturerMap.set(c.lecturerId, entry)
  }
  const costPerDayCents = totalDays > 0 ? Math.round(totalSpendCents / totalDays) : 0
  const billedSummary = {
    unbilled: billingBucket(billable, 'unbilled'),
    invoiced: billingBucket(billable, 'invoiced'),
    paid: billingBucket(billable, 'paid'),
  }
  let cumSpend = 0
  return {
    role: 'company',
    year: year ?? null,
    totalSpendCents,
    totalCourses: nonCancelled.length,
    upcomingCourses: nonCancelled.filter((c) => c.firstStartDate > todayBerlin).length,
    avgRating: computeAvgRating(compRatings.map((r) => r.stars)),
    costPerDayCents,
    avgCostPerDayCents: costPerDayCents,
    avgCostPerCourseCents: billable.length > 0 ? Math.round(totalSpendCents / billable.length) : 0,
    completedSpendCents: sumBy(
      billable.filter((c) => c.status === 'completed'),
      (c) => toEurCents(c.companyPriceCents, c.currency),
    ),
    scheduledSpendCents: sumBy(
      billable.filter((c) => c.status === 'assigned'),
      (c) => toEurCents(c.companyPriceCents, c.currency),
    ),
    paidRatePercent: pct1(billedSummary.paid.amountCents, totalSpendCents),
    billedSummary,
    perCurrency: Array.from(perCurrencyMap.values()),
    topTopics: Array.from(topicMap.values())
      .sort((a, b) => b.spendCents - a.spendCents)
      .slice(0, 6),
    runningCourses: nonCancelled
      .filter((c) => c.firstStartDate <= todayBerlin && c.lastEndDate >= todayBerlin)
      .slice(0, 6)
      .map((c) =>
        toOperationalItem(
          c,
          '—',
          c.lecturerId ? (lecturerUsers.get(c.lecturerId)?.name ?? null) : null,
          'company',
        ),
      ),
    perLecturer: Array.from(perLecturerMap.values()).map((item) => {
      const stars = compRatings.filter((r) => r.lecturerId === item.lecturerId).map((r) => r.stars)
      return { ...item, avgRating: computeAvgRating(stars), ratingCount: stars.length }
    }),
    monthlySpend: MONTHS.map((month) => {
      const mCourses = billable.filter((c) => c.firstStartDate.slice(5, 7) === month)
      const spendCents = sumBy(mCourses, (c) => toEurCents(c.companyPriceCents, c.currency))
      cumSpend += spendCents
      return {
        month,
        spendCents,
        cumulativeSpendCents: cumSpend,
        coursesCount: mCourses.length,
      }
    }),
    quarterlySpend: QUARTER_MONTHS.map(([quarter, months]) => {
      const mSet = new Set<string>(months)
      const qCourses = billable.filter((c) => mSet.has(c.firstStartDate.slice(5, 7)))
      return {
        quarter,
        spendCents: sumBy(qCourses, (c) => toEurCents(c.companyPriceCents, c.currency)),
        bookedDays: sumBy(qCourses, (c) => c.totalDays),
        coursesCount: qCourses.length,
      }
    }),
  }
}
