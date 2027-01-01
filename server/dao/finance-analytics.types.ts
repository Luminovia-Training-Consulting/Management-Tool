import type { CourseRow } from '../db/schema'
import type { CurrencyCode, LuminoviaTone } from '../../shared/schemas/common'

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
  marginRatePercent: number
  avgRevenuePerCourseCents: number
  avgRevenuePerDayCents: number
  avgMarginPerDayCents: number
  collectionRatePercent: number
  netCashPositionCents: number
  realizedRevenueCents: number
  realizedMarginCents: number
  scheduledRevenueCents: number
  scheduledMarginCents: number
  totalCourses: number
  openInvoicesCount: number
  openInvoicesCents: number
  checkedInvoicesCount: number
  checkedInvoicesCents: number
  rejectedInvoicesCount: number
  paidInvoicesCents: number
  mismatchInvoicesCount: number
  avgRating: number | null
  arSummary: { unbilled: PipelineBucket; invoiced: PipelineBucket; paid: PipelineBucket }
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
  quarterlySeries: Array<{
    quarter: string
    revenueCents: number
    lecturerCostCents: number
    marginCents: number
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
  avgDailyRateCents: number
  avgFeePerCourseCents: number
  realizedEarningsCents: number
  scheduledEarningsCents: number
  invoicedRatePercent: number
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
  quarterlyEarnings: Array<{
    quarter: string
    earningsCents: number
    taughtDays: number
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
  avgCostPerDayCents: number
  avgCostPerCourseCents: number
  completedSpendCents: number
  scheduledSpendCents: number
  paidRatePercent: number
  billedSummary: { unbilled: PipelineBucket; invoiced: PipelineBucket; paid: PipelineBucket }
  perCurrency: Array<{ currency: CurrencyCode; coursesCount: number; spendCents: number }>
  topTopics: Array<{ label: string; coursesCount: number; spendCents: number }>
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
  quarterlySpend: Array<{
    quarter: string
    spendCents: number
    bookedDays: number
    coursesCount: number
  }>
}

export type FinanceSummaryDto =
  | AdminFinanceSummaryDto
  | LecturerFinanceSummaryDto
  | CompanyFinanceSummaryDto
