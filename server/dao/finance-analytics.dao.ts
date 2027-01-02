import { and, eq, gte, inArray, lte } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, courses, invoices, ratings, users } from '../db/schema'
import type { CourseRow, InvoiceRow } from '../db/schema'
import { isLecturerRole, isManagementRole } from '../../shared/schemas/common'
import type { CurrencyCode } from '../../shared/schemas/common'
import { formatBerlinDate, STANDARD_WORKING_DAYS_PER_YEAR } from '../../shared/utils/dates'
import {
  computeAvgRating,
  convertMoneyCents,
  isCrossCurrencyAmountMismatch,
} from '../../shared/utils/money'
import { getCachedExchangeRates } from '../utils/fx-rates'
import { isLecturerUserSql, safeJsonParse } from './audit.dao'
import type { SessionActor } from './audit.dao'
import {
  buildCompanyFinanceSummary,
  buildLecturerFinanceSummary,
} from './finance-role-summaries.dao'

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
    return buildLecturerFinanceSummary(
      db,
      actor,
      year,
      courseYear,
      invYear,
      ratingYear,
      whereAll,
      yearSpanFor,
      todayBerlin,
    )
  }

  return buildCompanyFinanceSummary(db, actor, year, courseYear, ratingYear, whereAll, todayBerlin)
}
