import { eq, inArray, or } from 'drizzle-orm'
import type { and } from 'drizzle-orm'
import type { AppDatabase } from '../db/client'
import { companies, courses, courseSessions, invoices, ratings, users } from '../db/schema'
import type { CourseRow, InvoiceRow } from '../db/schema'
import type { CurrencyCode } from '../../shared/schemas/common'
import { countInclusiveDays, STANDARD_WORKING_DAYS_PER_YEAR } from '../../shared/utils/dates'
import { computeAvgRating, convertMoneyCents } from '../../shared/utils/money'
import { getCachedExchangeRates } from '../utils/fx-rates'
import { safeJsonParse } from './audit.dao'
import type { SessionActor } from './audit.dao'
import type {
  CompanyFinanceSummaryDto,
  LecturerFinanceSummaryDto,
  OperationalCourseItem,
  PipelineBucket,
} from './finance-analytics.types'

export const MONTHS = [
  '01',
  '02',
  '03',
  '04',
  '05',
  '06',
  '07',
  '08',
  '09',
  '10',
  '11',
  '12',
] as const
export const QUARTER_MONTHS = [
  ['Q1', ['01', '02', '03']],
  ['Q2', ['04', '05', '06']],
  ['Q3', ['07', '08', '09']],
  ['Q4', ['10', '11', '12']],
] as const
export const pct1 = (num: number, den: number) =>
  den > 0 ? Math.round((num / den) * 1000) / 10 : 0
export const sumBy = <T>(items: T[], fn: (item: T) => number) =>
  items.reduce((acc, it) => acc + fn(it), 0)
export const toEurCents = (cents: number, currency: CurrencyCode): number =>
  convertMoneyCents(cents, currency, 'EUR', getCachedExchangeRates())

export function utilizationPct(taughtDays: number, yearSpan = 1): number {
  const denom = STANDARD_WORKING_DAYS_PER_YEAR * Math.max(1, yearSpan)
  return Math.min(100, Math.round((taughtDays / denom) * 1000) / 10)
}

export function bucket(items: readonly InvoiceRow[], status: InvoiceRow['status']): PipelineBucket {
  const matched = items.filter((i) => i.status === status)
  return {
    count: matched.length,
    amountCents: sumBy(matched, (i) => toEurCents(i.amountCents, i.currency)),
  }
}

export function billingBucket(
  items: readonly CourseRow[],
  status: CourseRow['clientBillingStatus'],
): PipelineBucket {
  const matched = items.filter((c) => c.clientBillingStatus === status)
  return {
    count: matched.length,
    amountCents: sumBy(matched, (c) => toEurCents(c.companyPriceCents, c.currency)),
  }
}

export function toOperationalItem(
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

export function buildLecturerFinanceSummary(
  db: AppDatabase,
  actor: SessionActor,
  year: number | undefined,
  courseYear: ReturnType<typeof and> | undefined,
  invYear: ReturnType<typeof and> | undefined,
  ratingYear: ReturnType<typeof and> | undefined,
  whereAll: (
    ...conds: Array<ReturnType<typeof eq> | ReturnType<typeof and> | undefined>
  ) => ReturnType<typeof and> | undefined,
  yearSpanFor: (list: Array<{ firstStartDate: string }>) => number,
  todayBerlin: string,
): LecturerFinanceSummaryDto {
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
  const splitCourseIds = db
    .select({ id: courses.id, payoutSplitsJson: courses.payoutSplitsJson })
    .from(courses)
    .where(courseYear)
    .all()
    .filter((c) => {
      if (!c.payoutSplitsJson || c.payoutSplitsJson === '[]') return false
      const splits = safeJsonParse<Array<{ lecturerId?: string }>>(c.payoutSplitsJson, [])
      return splits.some((s) => s.lecturerId === actor.id)
    })
    .map((c) => c.id)
  const extraIds = [...new Set([...subCourseIds, ...splitCourseIds])]
  const courseOwnerFilter =
    extraIds.length > 0
      ? or(eq(courses.lecturerId, actor.id), inArray(courses.id, extraIds))
      : eq(courses.lecturerId, actor.id)
  const ownCourses = db
    .select()
    .from(courses)
    .where(whereAll(courseOwnerFilter, courseYear))
    .all()
    .filter((c) => c.status !== 'draft')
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
    avgFeePerCourseCents: billable.length > 0 ? Math.round(totalEarnedCents / billable.length) : 0,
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
      const mInvs = ownInvs.filter((i) => i.createdAt.slice(5, 7) === month && i.status === 'paid')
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

export function buildCompanyFinanceSummary(
  db: AppDatabase,
  actor: SessionActor,
  year: number | undefined,
  courseYear: ReturnType<typeof and> | undefined,
  ratingYear: ReturnType<typeof and> | undefined,
  whereAll: (
    ...conds: Array<ReturnType<typeof eq> | ReturnType<typeof and> | undefined>
  ) => ReturnType<typeof and> | undefined,
  todayBerlin: string,
): CompanyFinanceSummaryDto {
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
      billable.filter(
        (c) =>
          c.status === 'completed' ||
          (c.status === 'cancelled' && c.cancellationBilling === 'billable'),
      ),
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
