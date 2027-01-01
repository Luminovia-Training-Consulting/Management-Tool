import { and, eq, gte, inArray, lte } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { companies, courses, invoices, ratings, users } from '../db/schema'
import type { CourseRow, InvoiceRow } from '../db/schema'
import { isManagementRole } from '../../shared/schemas/common'
import type { CurrencyCode, LuminoviaTone } from '../../shared/schemas/common'
import { formatBerlinDate, STANDARD_WORKING_DAYS_PER_YEAR } from '../../shared/utils/dates'
import { computeAvgRating } from '../../shared/utils/money'
import { isLecturerUserSql, safeJsonParse } from './audit.dao'
import type { SessionActor } from './audit.dao'

const MONTHS = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'] as const
const sumBy = <T>(items: T[], fn: (item: T) => number) => items.reduce((acc, it) => acc + fn(it), 0)

function utilizationPct(taughtDays: number, yearSpan = 1): number {
  const denom = STANDARD_WORKING_DAYS_PER_YEAR * Math.max(1, yearSpan)
  return Math.min(100, Math.round((taughtDays / denom) * 1000) / 10)
}

function parseSplitAmountForLecturer(raw: string, lecturerId: string): number | null {
  const splits = safeJsonParse<Array<{ lecturerId?: string; amountCents?: number }>>(raw, [])
  const match = splits.find((s) => s.lecturerId === lecturerId)
  return typeof match?.amountCents === 'number' ? match.amountCents : null
}

function invoiceMismatchCount(
  invs: readonly InvoiceRow[],
  courseById: ReadonlyMap<string, CourseRow>,
): number {
  let count = 0
  for (const inv of invs) {
    if (inv.status === 'rejected' || !inv.courseId) continue
    const course = courseById.get(inv.courseId)
    if (!course || inv.currency !== course.currency) continue
    const expected =
      parseSplitAmountForLecturer(course.payoutSplitsJson, inv.lecturerId) ??
      course.lecturerFeeCents
    if (inv.amountCents !== expected) count += 1
  }
  return count
}

export interface PipelineBucket {
  count: number
  amountCents: number
}

export interface OperationalCourseItem {
  id: string
  courseCode: string
  title: string
  companyName: string
  lecturerName: string | null
  firstStartDate: string
  lastEndDate: string
  totalDays: number
  currency: CurrencyCode
  status: CourseRow['status']
  clientBillingStatus?: CourseRow['clientBillingStatus']
  companyPriceCents?: number
  lecturerFeeCents?: number
  marginCents?: number
}

export interface AdminFinanceSummaryDto {
  role: 'admin'
  year: number | null
  totalRevenueCents: number
  totalLecturerFeesCents: number
  totalProfitCents: number
  totalCourses: number
  openInvoicesCount: number
  openInvoicesCents: number
  checkedInvoicesCount: number
  checkedInvoicesCents: number
  rejectedInvoicesCount: number
  paidInvoicesCents: number
  mismatchInvoicesCount: number
  avgRating: number | null
  arSummary: {
    unbilled: PipelineBucket
    invoiced: PipelineBucket
    paid: PipelineBucket
  }
  apSummary: {
    open: PipelineBucket
    checked: PipelineBucket
    paid: PipelineBucket
    rejected: PipelineBucket
  }
  stornoSummary: {
    billableCount: number
    billableCents: number
    noFeeCount: number
    noFeeCents: number
    archivedCount: number
  }
  perCurrency: Array<{
    currency: CurrencyCode
    coursesCount: number
    revenueCents: number
    feesCents: number
    profitCents: number
    openApCents: number
  }>
  runningCourses: OperationalCourseItem[]
  upcomingCourses: OperationalCourseItem[]
  unbilledCompletedCourses: OperationalCourseItem[]
  perLecturer: Array<{
    lecturerId: string
    lecturerName: string
    lecturerEmail: string
    lecturerAvatarFileId: string | null
    coursesCount: number
    taughtDays: number
    totalFeeCents: number
    paidCents: number
    checkedInvoicesCents: number
    openInvoicesCents: number
    utilizationPercent: number
    avgDayRateCents: number
    avgRating: number | null
    ratingCount: number
  }>
  perCompany: Array<{
    companyId: string
    companyName: string
    companyCode: string
    logoFileId: string | null
    labelTone: LuminoviaTone
    coursesCount: number
    totalSpendCents: number
    totalFeesCents: number
    totalProfitCents: number
    marginPercent: number
    unbilledCents: number
    invoicedCents: number
    paidCents: number
  }>
  monthlySeries: Array<{
    month: string
    revenueCents: number
    feesCents: number
    profitCents: number
    cumulativeRevenueCents: number
    cumulativeProfitCents: number
    arUnbilledCents: number
    arInvoicedCents: number
    arPaidCents: number
    apPaidCents: number
    apPendingCents: number
    coursesCount: number
  }>
}

export interface LecturerFinanceSummaryDto {
  role: 'lecturer'
  year: number | null
  totalEarnedCents: number
  paidCents: number
  openInvoicesCents: number
  openInvoicesCount: number
  checkedInvoicesCents: number
  checkedInvoicesCount: number
  totalCourses: number
  taughtDays: number
  avgDayRateCents: number
  utilizationPercent: number
  avgRating: number | null
  ratingCount: number
  coursesByStatus: Record<'draft' | 'published' | 'assigned' | 'completed' | 'cancelled', number>
  invoicePipeline: {
    open: PipelineBucket
    checked: PipelineBucket
    paid: PipelineBucket
    rejected: PipelineBucket
  }
  perCurrency: Array<{
    currency: CurrencyCode
    coursesCount: number
    earnedCents: number
    paidCents: number
    pendingCents: number
  }>
  runningCourses: OperationalCourseItem[]
  upcomingCourses: OperationalCourseItem[]
  monthlyEarnings: Array<{
    month: string
    earnedCents: number
    cumulativeEarnedCents: number
    paidCents: number
    coursesCount: number
  }>
}

export interface CompanyFinanceSummaryDto {
  role: 'company'
  year: number | null
  totalSpendCents: number
  totalCourses: number
  upcomingCourses: number
  avgRating: number | null
  costPerDayCents: number
  billedSummary: {
    unbilled: PipelineBucket
    invoiced: PipelineBucket
    paid: PipelineBucket
  }
  perCurrency: Array<{
    currency: CurrencyCode
    coursesCount: number
    spendCents: number
  }>
  topTopics: Array<{
    label: string
    coursesCount: number
    spendCents: number
  }>
  runningCourses: OperationalCourseItem[]
  perLecturer: Array<{
    lecturerId: string
    lecturerName: string
    lecturerAvatarFileId: string | null
    coursesCount: number
    taughtDays: number
    avgRating: number | null
    ratingCount: number
  }>
  monthlySpend: Array<{
    month: string
    spendCents: number
    cumulativeSpendCents: number
    coursesCount: number
  }>
}

export type FinanceSummaryDto =
  | AdminFinanceSummaryDto
  | LecturerFinanceSummaryDto
  | CompanyFinanceSummaryDto

function bucket(items: readonly InvoiceRow[], status: InvoiceRow['status']): PipelineBucket {
  const matched = items.filter((i) => i.status === status)
  return { count: matched.length, amountCents: sumBy(matched, (i) => i.amountCents) }
}

function billingBucket(
  items: readonly CourseRow[],
  status: CourseRow['clientBillingStatus'],
): PipelineBucket {
  const matched = items.filter((c) => c.clientBillingStatus === status)
  return { count: matched.length, amountCents: sumBy(matched, (c) => c.companyPriceCents) }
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

  const billable = allCourses.filter(
    (c) =>
      c.status === 'assigned' ||
      c.status === 'completed' ||
      (c.status === 'cancelled' && c.cancellationBilling === 'billable'),
  )
  const activeNonArchived = allCourses.filter((c) => !c.archivedAt && c.status !== 'cancelled')
  const totalRevenueCents = sumBy(billable, (c) => c.companyPriceCents)
  const totalLecturerFeesCents = sumBy(billable, (c) => c.lecturerFeeCents)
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
    const revenueCents = sumBy(mCourses, (c) => c.companyPriceCents)
    const feesCents = sumBy(mCourses, (c) => c.lecturerFeeCents)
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
        (c) => c.companyPriceCents,
      ),
      arInvoicedCents: sumBy(
        mCourses.filter((c) => c.clientBillingStatus === 'invoiced'),
        (c) => c.companyPriceCents,
      ),
      arPaidCents: sumBy(
        mCourses.filter((c) => c.clientBillingStatus === 'paid'),
        (c) => c.companyPriceCents,
      ),
      apPaidCents: sumBy(
        mInvs.filter((i) => i.status === 'paid'),
        (i) => i.amountCents,
      ),
      apPendingCents: sumBy(
        mInvs.filter((i) => i.status === 'open' || i.status === 'checked'),
        (i) => i.amountCents,
      ),
      coursesCount: mCourses.length,
    }
  })

  const perLecturer = db
    .select()
    .from(users)
    .where(isLecturerUserSql())
    .all()
    .map((lec) => {
      const lecCourses = billable.filter((c) => c.lecturerId === lec.id)
      const taughtDays = sumBy(lecCourses, (c) => c.totalDays)
      const totalFeeCents = sumBy(lecCourses, (c) => c.lecturerFeeCents)
      const lecInvs = allInvoices.filter((i) => i.lecturerId === lec.id)
      const stars = allRatings.filter((r) => r.lecturerId === lec.id).map((r) => r.stars)
      return {
        lecturerId: lec.id,
        lecturerName: lec.name,
        lecturerEmail: lec.email,
        lecturerAvatarFileId: lec.avatarFileId ?? null,
        coursesCount: lecCourses.length,
        taughtDays,
        totalFeeCents,
        paidCents: sumBy(
          lecInvs.filter((i) => i.status === 'paid'),
          (i) => i.amountCents,
        ),
        checkedInvoicesCents: sumBy(
          lecInvs.filter((i) => i.status === 'checked'),
          (i) => i.amountCents,
        ),
        openInvoicesCents: sumBy(
          lecInvs.filter((i) => i.status === 'open'),
          (i) => i.amountCents,
        ),
        utilizationPercent: utilizationPct(taughtDays, yearSpanFor(lecCourses)),
        avgDayRateCents: taughtDays > 0 ? Math.round(totalFeeCents / taughtDays) : 0,
        avgRating: computeAvgRating(stars),
        ratingCount: stars.length,
      }
    })

  const perCompany = allCompanies.map((comp) => {
    const compCourses = billable.filter((c) => c.companyId === comp.id)
    const totalSpendCents = sumBy(compCourses, (c) => c.companyPriceCents)
    const totalFeesCents = sumBy(compCourses, (c) => c.lecturerFeeCents)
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
        (c) => c.companyPriceCents,
      ),
      invoicedCents: sumBy(
        compCourses.filter((c) => c.clientBillingStatus === 'invoiced'),
        (c) => c.companyPriceCents,
      ),
      paidCents: sumBy(
        compCourses.filter((c) => c.clientBillingStatus === 'paid'),
        (c) => c.companyPriceCents,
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

  return {
    role: 'admin',
    year: year ?? null,
    totalRevenueCents,
    totalLecturerFeesCents,
    totalProfitCents: totalRevenueCents - totalLecturerFeesCents,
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
      billableCents: sumBy(cancelledBillable, (c) => c.companyPriceCents),
      noFeeCount: cancelledNoFee.length,
      noFeeCents: sumBy(cancelledNoFee, (c) => c.companyPriceCents),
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
    unbilledCompletedCourses: billable
      .filter((c) => c.status === 'completed' && c.clientBillingStatus === 'unbilled')
      .slice(0, 10)
      .map(mapOp),
    perLecturer,
    perCompany,
    monthlySeries,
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

  if (actor.role === 'lecturer' || (isManagementRole(actor.role) && scope === 'personal')) {
    const ownCourses = db
      .select()
      .from(courses)
      .where(whereAll(eq(courses.lecturerId, actor.id), courseYear))
      .all()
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
    const billable = ownCourses.filter(
      (c) => (c.status === 'assigned' || c.status === 'completed') && !c.archivedAt,
    )
    const taughtDays = sumBy(billable, (c) => c.totalDays)
    const totalEarnedCents = sumBy(billable, (c) => c.lecturerFeeCents)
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
    for (const c of billable) {
      const e = perCurrencyMap.get(c.currency) ?? {
        currency: c.currency,
        coursesCount: 0,
        earnedCents: 0,
        paidCents: 0,
        pendingCents: 0,
      }
      e.coursesCount += 1
      e.earnedCents += c.lecturerFeeCents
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
      avgDayRateCents: taughtDays > 0 ? Math.round(totalEarnedCents / taughtDays) : 0,
      utilizationPercent: utilizationPct(taughtDays, yearSpanFor(billable)),
      avgRating: computeAvgRating(ownStars),
      ratingCount: ownStars.length,
      coursesByStatus,
      invoicePipeline,
      perCurrency: Array.from(perCurrencyMap.values()),
      runningCourses: billable
        .filter((c) => c.firstStartDate <= todayBerlin && c.lastEndDate >= todayBerlin)
        .slice(0, 6)
        .map((c) =>
          toOperationalItem(c, compNames.get(c.companyId) ?? 'Unknown', actor.name, 'lecturer'),
        ),
      upcomingCourses: billable
        .filter((c) => c.firstStartDate > todayBerlin)
        .sort((a, b) => a.firstStartDate.localeCompare(b.firstStartDate))
        .slice(0, 6)
        .map((c) =>
          toOperationalItem(c, compNames.get(c.companyId) ?? 'Unknown', actor.name, 'lecturer'),
        ),
      monthlyEarnings: MONTHS.map((month) => {
        const mCourses = billable.filter((c) => c.firstStartDate.slice(5, 7) === month)
        const mInvs = ownInvs.filter(
          (i) => i.createdAt.slice(5, 7) === month && i.status === 'paid',
        )
        const earnedCents = sumBy(mCourses, (c) => c.lecturerFeeCents)
        cumEarned += earnedCents
        return {
          month,
          earnedCents,
          cumulativeEarnedCents: cumEarned,
          paidCents: sumBy(mInvs, (i) => i.amountCents),
          coursesCount: mCourses.length,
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
  const totalSpendCents = sumBy(billable, (c) => c.companyPriceCents)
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
    for (const label of safeJsonParse<string[]>(c.labelsJson, [])) {
      const t = topicMap.get(label) ?? { label, coursesCount: 0, spendCents: 0 }
      t.coursesCount += 1
      t.spendCents += c.companyPriceCents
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
  let cumSpend = 0
  return {
    role: 'company',
    year: year ?? null,
    totalSpendCents,
    totalCourses: nonCancelled.length,
    upcomingCourses: nonCancelled.filter((c) => c.firstStartDate > todayBerlin).length,
    avgRating: computeAvgRating(compRatings.map((r) => r.stars)),
    costPerDayCents: totalDays > 0 ? Math.round(totalSpendCents / totalDays) : 0,
    billedSummary: {
      unbilled: billingBucket(billable, 'unbilled'),
      invoiced: billingBucket(billable, 'invoiced'),
      paid: billingBucket(billable, 'paid'),
    },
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
      const spendCents = sumBy(mCourses, (c) => c.companyPriceCents)
      cumSpend += spendCents
      return {
        month,
        spendCents,
        cumulativeSpendCents: cumSpend,
        coursesCount: mCourses.length,
      }
    }),
  }
}
