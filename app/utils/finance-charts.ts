import type { LuminoviaTone } from '../../shared/schemas/common'

export interface FinanceChartAdminPerLecturer {
  lecturerId: string
  lecturerName: string
  lecturerEmail: string
  lecturerAvatarFileId?: string | null
  coursesCount: number
  taughtDays: number
  totalFeeCents: number
  paidCents: number
  checkedInvoicesCents?: number
  openInvoicesCents: number
  utilizationPercent: number
  avgDayRateCents?: number
  avgRating: number | null
  ratingCount: number
}

export interface FinanceChartAdminPerCompany {
  companyId: string
  companyName: string
  companyCode: string
  labelTone: LuminoviaTone
  logoFileId?: string | null
  coursesCount: number
  totalSpendCents: number
  totalFeesCents?: number
  totalProfitCents: number
  marginPercent?: number
  unbilledCents?: number
  invoicedCents?: number
  paidCents?: number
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
  currency: string
  status: string
  clientBillingStatus?: string
  companyPriceCents?: number
  lecturerFeeCents?: number
  marginCents?: number
}

export interface FinanceChartSummary {
  role: 'admin' | 'lecturer' | 'company'
  year: number | null
  totalCourses: number
  avgRating: number | null
  totalRevenueCents?: number
  totalLecturerFeesCents?: number
  totalProfitCents?: number
  marginRatePercent?: number
  avgRevenuePerCourseCents?: number
  avgRevenuePerDayCents?: number
  avgMarginPerDayCents?: number
  collectionRatePercent?: number
  netCashPositionCents?: number
  realizedRevenueCents?: number
  realizedMarginCents?: number
  scheduledRevenueCents?: number
  scheduledMarginCents?: number
  openInvoicesCount?: number
  openInvoicesCents?: number
  checkedInvoicesCount?: number
  checkedInvoicesCents?: number
  rejectedInvoicesCount?: number
  mismatchInvoicesCount?: number
  paidInvoicesCents?: number
  arSummary?: { unbilled: PipelineBucket; invoiced: PipelineBucket; paid: PipelineBucket }
  apSummary?: {
    open: PipelineBucket
    checked: PipelineBucket
    paid: PipelineBucket
    rejected: PipelineBucket
  }
  stornoSummary?: {
    billableCount: number
    billableCents: number
    noFeeCount: number
    noFeeCents: number
    archivedCount: number
  }
  perCurrency?: Array<{
    currency: 'EUR' | 'USD' | 'AUD' | 'CHF'
    coursesCount: number
    revenueCents?: number
    feesCents?: number
    profitCents?: number
    earnedCents?: number
    spendCents?: number
    openApCents?: number
    pendingCents?: number
    paidCents?: number
  }>
  runningCourses?: OperationalCourseItem[]
  unbilledCompletedCourses?: OperationalCourseItem[]
  perLecturer?: Array<FinanceChartAdminPerLecturer | Record<string, unknown>>
  perCompany?: FinanceChartAdminPerCompany[]
  monthlySeries?: Array<{
    month: string
    revenueCents: number
    feesCents: number
    profitCents: number
    cumulativeRevenueCents?: number
    cumulativeProfitCents?: number
    coursesCount: number
  }>
  quarterlySeries?: Array<{
    quarter: string
    revenueCents: number
    lecturerCostCents: number
    marginCents: number
    coursesCount: number
  }>
  totalEarnedCents?: number
  paidCents?: number
  taughtDays?: number
  avgDayRateCents?: number
  avgDailyRateCents?: number
  avgFeePerCourseCents?: number
  realizedEarningsCents?: number
  scheduledEarningsCents?: number
  invoicedRatePercent?: number
  utilizationPercent?: number
  coursesByStatus?: Partial<
    Record<'draft' | 'published' | 'assigned' | 'completed' | 'cancelled', number>
  >
  invoicePipeline?: {
    open: PipelineBucket
    checked: PipelineBucket
    paid: PipelineBucket
    rejected: PipelineBucket
  }
  monthlyEarnings?: Array<{
    month: string
    earnedCents: number
    cumulativeEarnedCents?: number
    coursesCount: number
  }>
  quarterlyEarnings?: Array<{
    quarter: string
    earningsCents: number
    taughtDays: number
    coursesCount: number
  }>
  totalSpendCents?: number
  costPerDayCents?: number
  avgCostPerDayCents?: number
  avgCostPerCourseCents?: number
  completedSpendCents?: number
  scheduledSpendCents?: number
  paidRatePercent?: number
  upcomingCourses?: number | OperationalCourseItem[]
  billedSummary?: { unbilled: PipelineBucket; invoiced: PipelineBucket; paid: PipelineBucket }
  topTopics?: Array<{ label: string; coursesCount: number; spendCents: number }>
  monthlySpend?: Array<{
    month: string
    spendCents: number
    cumulativeSpendCents?: number
    coursesCount: number
  }>
  quarterlySpend?: Array<{
    quarter: string
    spendCents: number
    bookedDays: number
    coursesCount: number
  }>
}

export const MONTH_KEYS = [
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

export const normMonth = (raw: string): string =>
  raw.trim().length >= 2 ? raw.trim().slice(-2) : raw.trim().padStart(2, '0')
