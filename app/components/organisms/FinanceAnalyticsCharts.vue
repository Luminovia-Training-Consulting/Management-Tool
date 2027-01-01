<script setup lang="ts">
import type { LuminoviaTone } from '#shared/schemas/common'
import { formatEuroCents } from '#shared/utils/money'

export interface FinanceChartAdminPerLecturer {
  lecturerId: string
  lecturerName: string
  lecturerEmail: string
  lecturerAvatarFileId?: string | null
  coursesCount: number
  taughtDays: number
  totalFeeCents: number
  paidCents: number
  openInvoicesCents: number
  utilizationPercent: number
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
  totalProfitCents: number
}

export interface FinanceChartSummary {
  role: 'admin' | 'lecturer' | 'company'
  year: number | null
  totalCourses: number
  avgRating: number | null
  totalRevenueCents?: number
  totalLecturerFeesCents?: number
  totalProfitCents?: number
  openInvoicesCount?: number
  openInvoicesCents?: number
  paidInvoicesCents?: number
  perLecturer?: Array<FinanceChartAdminPerLecturer | Record<string, unknown>>
  perCompany?: FinanceChartAdminPerCompany[]
  monthlySeries?: Array<{
    month: string
    revenueCents: number
    feesCents: number
    profitCents: number
    coursesCount: number
  }>
  totalEarnedCents?: number
  paidCents?: number
  taughtDays?: number
  utilizationPercent?: number
  coursesByStatus?: Partial<
    Record<'draft' | 'published' | 'assigned' | 'completed' | 'cancelled', number>
  >
  monthlyEarnings?: Array<{ month: string; earnedCents: number; coursesCount: number }>
  totalSpendCents?: number
  upcomingCourses?: number
  monthlySpend?: Array<{ month: string; spendCents: number; coursesCount: number }>
}

const props = defineProps<{ summary: FinanceChartSummary | null }>()

const { locale, t, tr } = useLocale()
const uid = useId()

const MONTH_KEYS = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'] as const
const RING_RADIUS = 52
const RING_CIRC = 2 * Math.PI * RING_RADIUS

const monthLabels = computed(() =>
  locale.value === 'en'
    ? ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
    : ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'],
)

const normMonth = (raw: string): string =>
  raw.trim().length >= 2 ? raw.trim().slice(-2) : raw.trim().padStart(2, '0')

function compactEuro(cents: number): string {
  const eur = cents / 100
  if (eur >= 1_000_000)
    return `${(eur / 1_000_000).toFixed(1).replace('.', locale.value === 'de' ? ',' : '.')}M €`
  return eur >= 1_000 ? `${Math.round(eur / 1_000)}k €` : `${Math.round(eur)} €`
}

const ringOffset = (pct: number): number => RING_CIRC * (1 - Math.max(0, Math.min(100, pct)) / 100)
const activeMonthIdx = ref<number | null>(null)

// 1. Admin / Management 12-Month Series
const adminMonths = computed(() => {
  const map = new Map((props.summary?.monthlySeries ?? []).map((i) => [normMonth(i.month), i]))
  return MONTH_KEYS.map((m, idx) => {
    const f = map.get(m)
    return {
      idx,
      key: m,
      label: monthLabels.value[idx] ?? m,
      revenueCents: Math.max(0, f?.revenueCents ?? 0),
      feesCents: Math.max(0, f?.feesCents ?? 0),
      profitCents: Math.max(0, f?.profitCents ?? 0),
      coursesCount: f?.coursesCount ?? 0,
    }
  })
})

const adminMax = computed(() =>
  Math.max(
    100_000,
    ...adminMonths.value.map((m) => Math.max(m.revenueCents, m.feesCents + m.profitCents)),
  ),
)

const inspectedAdmin = computed(() => {
  if (activeMonthIdx.value !== null && adminMonths.value[activeMonthIdx.value])
    return adminMonths.value[activeMonthIdx.value]
  const best = [...adminMonths.value].sort((a, b) => b.revenueCents - a.revenueCents)[0]
  return best && best.revenueCents > 0 ? best : adminMonths.value[0]
})

const platformSharePct = computed(() => {
  const rev = props.summary?.totalRevenueCents ?? 0
  const prof = props.summary?.totalProfitCents ?? 0
  return rev <= 0 ? 0 : Math.max(0, Math.min(100, Math.round((prof / rev) * 1000) / 10))
})

const adminLegend = computed(() => [
  { dot: 'bg-blue-500', label: t('finance.revenue') },
  { dot: 'bg-sky-400', label: t('finance.lecturerCost') },
  { dot: 'bg-emerald-500', label: tr('Plattform-Gewinnanteil', 'Platform Share') },
])

const topCompanies = computed(() =>
  [...(props.summary?.perCompany ?? [])]
    .filter((c) => c.totalSpendCents > 0 || c.coursesCount > 0)
    .sort((a, b) => b.totalSpendCents - a.totalSpendCents)
    .slice(0, 5),
)

const topCompaniesTotal = computed(() =>
  Math.max(
    1,
    (props.summary?.totalRevenueCents ?? 0) ||
      topCompanies.value.reduce((a, c) => a + c.totalSpendCents, 0),
  ),
)

const topLecturers = computed(() => {
  if (props.summary?.role !== 'admin') return []
  return [...((props.summary.perLecturer ?? []) as FinanceChartAdminPerLecturer[])]
    .filter((l) => l.totalFeeCents > 0 || l.coursesCount > 0)
    .sort((a, b) => b.totalFeeCents - a.totalFeeCents)
    .slice(0, 5)
})

const topLecturersTotal = computed(() =>
  Math.max(
    1,
    (props.summary?.totalLecturerFeesCents ?? 0) ||
      topLecturers.value.reduce((a, l) => a + l.totalFeeCents, 0),
  ),
)

// 2. Lecturer Own Earnings & Radial Utilization (STRICTLY ZERO MARGIN/COMPANY PRICE)
const lecturerMonths = computed(() => {
  const map = new Map((props.summary?.monthlyEarnings ?? []).map((i) => [normMonth(i.month), i]))
  return MONTH_KEYS.map((m, idx) => {
    const f = map.get(m)
    return {
      idx,
      key: m,
      label: monthLabels.value[idx] ?? m,
      earnedCents: Math.max(0, f?.earnedCents ?? 0),
      coursesCount: f?.coursesCount ?? 0,
    }
  })
})

const lecturerMax = computed(() =>
  Math.max(100_000, ...lecturerMonths.value.map((m) => m.earnedCents)),
)

const inspectedLecturer = computed(() => {
  if (activeMonthIdx.value !== null && lecturerMonths.value[activeMonthIdx.value])
    return lecturerMonths.value[activeMonthIdx.value]
  const best = [...lecturerMonths.value].sort((a, b) => b.earnedCents - a.earnedCents)[0]
  return best && best.earnedCents > 0 ? best : lecturerMonths.value[0]
})

const lecturerArea = computed(() => {
  const pts = lecturerMonths.value.map((m, i) => ({
    x: 36 + i * 46 + 18,
    y: 166 - (m.earnedCents / lecturerMax.value) * 136,
  }))
  if (pts.length === 0) return { line: '', fill: '' }
  const line = pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ')
  return {
    line,
    fill: `${line} L ${pts[pts.length - 1]!.x.toFixed(1)} 166 L ${pts[0]!.x.toFixed(1)} 166 Z`,
  }
})

const lecturerUtilization = computed(() =>
  Math.max(0, Math.min(100, props.summary?.utilizationPercent ?? 0)),
)

const lecturerStatusPills = computed(() => {
  const c = props.summary?.coursesByStatus ?? {}
  return [
    {
      key: 'assigned',
      label: t('statuses.assigned'),
      count: c.assigned ?? 0,
      tone: 'blue' as LuminoviaTone,
      icon: 'i-lucide-calendar-check',
    },
    {
      key: 'completed',
      label: t('statuses.completed'),
      count: c.completed ?? 0,
      tone: 'mint' as LuminoviaTone,
      icon: 'i-lucide-check-circle-2',
    },
    {
      key: 'cancelled',
      label: t('statuses.cancelled'),
      count: c.cancelled ?? 0,
      tone: 'pink' as LuminoviaTone,
      icon: 'i-lucide-x-circle',
    },
  ]
})

// 3. Company Training Spend & Volume
const companyMonths = computed(() => {
  const map = new Map((props.summary?.monthlySpend ?? []).map((i) => [normMonth(i.month), i]))
  return MONTH_KEYS.map((m, idx) => {
    const f = map.get(m)
    return {
      idx,
      key: m,
      label: monthLabels.value[idx] ?? m,
      spendCents: Math.max(0, f?.spendCents ?? 0),
      coursesCount: f?.coursesCount ?? 0,
    }
  })
})

const companyMax = computed(() =>
  Math.max(100_000, ...companyMonths.value.map((m) => m.spendCents)),
)

const inspectedCompany = computed(() => {
  if (activeMonthIdx.value !== null && companyMonths.value[activeMonthIdx.value])
    return companyMonths.value[activeMonthIdx.value]
  const best = [...companyMonths.value].sort((a, b) => b.spendCents - a.spendCents)[0]
  return best && best.spendCents > 0 ? best : companyMonths.value[0]
})
</script>

<template>
  <section v-if="summary" class="space-y-5">
    <!-- ==================== 1. MANAGEMENT / ADMIN PLATFORM ANALYTICS ==================== -->
    <template v-if="summary.role === 'admin'">
      <div class="grid grid-cols-1 gap-5 @5xl:grid-cols-12">
        <div class="surface-bento tone-blue rounded-3xl p-5 sm:p-6 @5xl:col-span-8">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 class="font-display text-base font-bold text-[var(--lum-fg)] sm:text-lg">
                {{
                  tr(
                    '12-Monats-Umsatz, Honorare & Plattform-Anteil',
                    '12-Month Platform Revenue & Share',
                  )
                }}
              </h2>
              <p class="text-xs text-[var(--lum-muted)]">
                {{
                  tr(
                    'Monat fokussieren oder überfahren für exakte Euro-Aufschlüsselung',
                    'Hover or focus any month to inspect exact Euro breakdown',
                  )
                }}
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-2 text-xs font-semibold">
              <span
                v-for="leg in adminLegend"
                :key="leg.label"
                class="lum-glass-pill inline-flex items-center gap-1.5 rounded-full px-2.5 py-1"
              >
                <span class="size-2 rounded-full" :class="leg.dot" aria-hidden="true" />
                {{ leg.label }}
              </span>
            </div>
          </div>

          <div
            v-if="inspectedAdmin"
            class="lum-subtile mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-2.5 text-xs"
          >
            <div class="flex items-center gap-2">
              <span
                class="tone-blue lum-pill-tone font-mono-num rounded-full px-2.5 py-0.5 font-bold"
              >
                {{ inspectedAdmin.label }} {{ summary.year || '' }}
              </span>
              <span class="font-mono-num text-[var(--lum-muted)]"
                >{{ inspectedAdmin.coursesCount }} {{ t('finance.coursesCount') }}</span
              >
            </div>
            <div class="flex flex-wrap items-center gap-4">
              <span
                >{{ t('finance.revenue') }}:
                <strong class="font-mono-num text-[var(--lum-fg)]">{{
                  formatEuroCents(inspectedAdmin.revenueCents, locale)
                }}</strong></span
              >
              <span
                >{{ t('finance.lecturerCost') }}:
                <strong class="font-mono-num text-sky-600 dark:text-sky-300">{{
                  formatEuroCents(inspectedAdmin.feesCents, locale)
                }}</strong></span
              >
              <span
                >{{ tr('Plattform-Anteil:', 'Platform:') }}
                <strong class="font-mono-num text-emerald-600 dark:text-emerald-300">{{
                  formatEuroCents(inspectedAdmin.profitCents, locale)
                }}</strong></span
              >
            </div>
          </div>

          <div class="lum-scrollbar mt-4 overflow-x-auto">
            <svg
              role="img"
              :aria-label="
                tr(
                  '12-Monats-Balkendiagramm Umsatz und Gewinnanteil',
                  '12-month revenue and profit bar chart',
                )
              "
              viewBox="0 0 600 198"
              class="h-52 w-full min-w-[520px]"
            >
              <defs>
                <linearGradient :id="`rev-${uid}`" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#3b82f6" />
                  <stop offset="100%" stop-color="#1d4ed8" />
                </linearGradient>
                <linearGradient :id="`fee-${uid}`" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#38bdf8" />
                  <stop offset="100%" stop-color="#0284c7" />
                </linearGradient>
                <linearGradient :id="`prf-${uid}`" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#34d399" />
                  <stop offset="100%" stop-color="#059669" />
                </linearGradient>
              </defs>
              <g v-for="tick in [0, 0.5, 1]" :key="tick">
                <line
                  x1="44"
                  :y1="166 - tick * 136"
                  x2="590"
                  :y2="166 - tick * 136"
                  stroke="currentColor"
                  class="text-[var(--lum-hairline)]"
                  stroke-dasharray="3 3"
                />
                <text
                  x="40"
                  :y="170 - tick * 136"
                  text-anchor="end"
                  class="fill-[var(--lum-muted)] text-[9px] font-medium"
                >
                  {{ compactEuro(adminMax * tick) }}
                </text>
              </g>
              <g
                v-for="m in adminMonths"
                :key="m.key"
                class="cursor-pointer"
                @mouseenter="activeMonthIdx = m.idx"
                @mouseleave="activeMonthIdx = null"
              >
                <rect
                  :x="48 + m.idx * 45"
                  y="22"
                  width="38"
                  height="152"
                  rx="8"
                  :fill="inspectedAdmin?.idx === m.idx ? 'currentColor' : 'transparent'"
                  class="text-[var(--lum-primary)]/8"
                />
                <rect
                  v-if="m.revenueCents > 0"
                  :x="53 + m.idx * 45"
                  :y="166 - Math.max(2, (m.revenueCents / adminMax) * 136)"
                  width="12"
                  :height="Math.max(2, (m.revenueCents / adminMax) * 136)"
                  rx="4"
                  :fill="`url(#rev-${uid})`"
                />
                <rect
                  v-if="m.feesCents > 0"
                  :x="68 + m.idx * 45"
                  :y="166 - Math.max(2, (m.feesCents / adminMax) * 136)"
                  width="12"
                  :height="Math.max(2, (m.feesCents / adminMax) * 136)"
                  rx="3"
                  :fill="`url(#fee-${uid})`"
                />
                <rect
                  v-if="m.profitCents > 0"
                  :x="68 + m.idx * 45"
                  :y="166 - ((m.feesCents + m.profitCents) / adminMax) * 136"
                  width="12"
                  :height="Math.max(2, (m.profitCents / adminMax) * 136)"
                  rx="3"
                  :fill="`url(#prf-${uid})`"
                />
                <text
                  :x="67 + m.idx * 45"
                  y="185"
                  text-anchor="middle"
                  class="fill-[var(--lum-muted)] text-xs font-semibold"
                >
                  {{ m.label }}
                </text>
              </g>
            </svg>
          </div>

          <div class="mt-2 flex flex-wrap gap-1">
            <button
              v-for="m in adminMonths"
              :key="`btn-${m.key}`"
              type="button"
              class="font-mono-num cursor-pointer rounded-full px-2 py-0.5 text-xs font-semibold transition-colors"
              :class="
                inspectedAdmin?.idx === m.idx
                  ? 'bg-[var(--lum-accent)] text-[var(--lum-primary)]'
                  : 'text-[var(--lum-muted)] hover:bg-[var(--lum-surface-muted)]'
              "
              @focus="activeMonthIdx = m.idx"
              @click="activeMonthIdx = m.idx"
            >
              {{ m.label }}
            </button>
          </div>
        </div>

        <!-- Radial Plattform-Eigenanteil % Ring -->
        <div
          class="tone-mint surface-tile relative flex flex-col justify-between gap-4 overflow-hidden rounded-3xl p-5 sm:p-6 @5xl:col-span-4"
        >
          <div>
            <h2 class="font-display text-base font-bold text-[var(--lum-fg)] sm:text-lg">
              {{ tr('Plattform-Eigenanteil %', 'Platform Share %') }}
            </h2>
            <p class="text-xs text-[var(--lum-muted)]">
              {{
                tr(
                  'Netto-Eigenanteil über alle abrechenbaren Kurse',
                  'Net platform margin ratio across billable courses',
                )
              }}
            </p>
          </div>
          <div class="flex items-center justify-center py-2">
            <div class="relative grid size-36 place-items-center">
              <svg aria-hidden="true" viewBox="0 0 128 128" class="size-36 -rotate-90">
                <defs>
                  <linearGradient :id="`ring-adm-${uid}`" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stop-color="#10b981" />
                    <stop offset="100%" stop-color="#3b82f6" />
                  </linearGradient>
                </defs>
                <circle
                  cx="64"
                  cy="64"
                  :r="RING_RADIUS"
                  fill="none"
                  stroke="currentColor"
                  class="text-[var(--lum-hairline)]"
                  stroke-width="11"
                />
                <circle
                  v-if="platformSharePct > 0"
                  cx="64"
                  cy="64"
                  :r="RING_RADIUS"
                  fill="none"
                  :stroke="`url(#ring-adm-${uid})`"
                  stroke-width="11"
                  stroke-linecap="round"
                  :stroke-dasharray="RING_CIRC"
                  :stroke-dashoffset="ringOffset(platformSharePct)"
                />
              </svg>
              <div class="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span class="font-mono-num text-2xl font-extrabold text-[var(--lum-fg)]"
                  >{{ platformSharePct.toFixed(1) }}%</span
                >
                <span
                  class="text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
                  >{{ tr('Eigenanteil', 'Margin') }}</span
                >
              </div>
            </div>
          </div>
          <div class="grid grid-cols-2 gap-2.5 text-xs">
            <div class="lum-subtile rounded-2xl p-3">
              <div class="text-xs font-semibold text-[var(--lum-muted)] uppercase">
                {{ tr('Plattform Netto', 'Platform Net') }}
              </div>
              <div class="font-mono-num mt-0.5 font-bold text-[var(--lum-success)]">
                {{ formatEuroCents(summary.totalProfitCents ?? 0, locale) }}
              </div>
            </div>
            <div class="lum-subtile rounded-2xl p-3">
              <div class="text-xs font-semibold text-[var(--lum-muted)] uppercase">
                {{ tr('Ausgezahlt', 'Paid Invoices') }}
              </div>
              <div class="font-mono-num mt-0.5 font-bold text-[var(--lum-fg)]">
                {{ formatEuroCents(summary.paidInvoicesCents ?? 0, locale) }}
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Top Partner Companies & Top Lecturers Share Bars -->
      <div
        v-if="topCompanies.length > 0 || topLecturers.length > 0"
        class="grid grid-cols-1 gap-5 @4xl:grid-cols-2"
      >
        <div
          v-if="topCompanies.length > 0"
          class="surface-bento tone-lilac space-y-3.5 rounded-3xl p-5"
        >
          <div class="flex items-center justify-between gap-2">
            <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
              {{
                tr(
                  'Top Partner-Unternehmen (Umsatzanteil)',
                  'Top Partner Companies (Revenue Share)',
                )
              }}
            </h3>
            <span class="font-mono-num text-xs text-[var(--lum-muted)]">{{
              topCompanies.length
            }}</span>
          </div>
          <div class="space-y-3">
            <div v-for="comp in topCompanies" :key="comp.companyId" class="space-y-1.5">
              <div class="flex items-center justify-between gap-2 text-xs">
                <div class="flex min-w-0 items-center gap-2">
                  <span
                    :class="`tone-${comp.labelTone}`"
                    class="lum-pill-tone font-mono-num shrink-0 rounded-full px-2 py-0.5 text-xs font-bold"
                    >{{ comp.companyCode }}</span
                  >
                  <span class="truncate font-semibold text-[var(--lum-fg)]">{{
                    comp.companyName
                  }}</span>
                </div>
                <span class="font-mono-num shrink-0 font-bold text-[var(--lum-fg)]">
                  {{ formatEuroCents(comp.totalSpendCents, locale) }}
                  <span class="text-xs font-normal text-[var(--lum-muted)]"
                    >({{ Math.round((comp.totalSpendCents / topCompaniesTotal) * 100) }}%)</span
                  >
                </span>
              </div>
              <div class="h-2 w-full overflow-hidden rounded-full bg-[var(--lum-surface-muted)]">
                <div
                  :class="`tone-${comp.labelTone}`"
                  class="h-full rounded-full"
                  :style="{
                    width: `${Math.min(100, Math.max(3, (comp.totalSpendCents / topCompaniesTotal) * 100))}%`,
                    background: 'linear-gradient(90deg, var(--tone), var(--lum-primary))',
                  }"
                />
              </div>
            </div>
          </div>
        </div>

        <div
          v-if="topLecturers.length > 0"
          class="surface-bento tone-sky space-y-3.5 rounded-3xl p-5"
        >
          <div class="flex items-center justify-between gap-2">
            <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
              {{ tr('Top Dozenten (Honorarvolumen)', 'Top Lecturers (Honorarium Share)') }}
            </h3>
            <span class="font-mono-num text-xs text-[var(--lum-muted)]">{{
              topLecturers.length
            }}</span>
          </div>
          <div class="space-y-3">
            <div v-for="lec in topLecturers" :key="lec.lecturerId" class="space-y-1.5">
              <div class="flex items-center justify-between gap-2 text-xs">
                <div class="min-w-0">
                  <span class="truncate font-semibold text-[var(--lum-fg)]">{{
                    lec.lecturerName
                  }}</span>
                  <span class="font-mono-num ml-1.5 text-xs text-[var(--lum-muted)]"
                    >· {{ lec.taughtDays }} {{ t('finance.daysCount') }}</span
                  >
                </div>
                <span class="font-mono-num shrink-0 font-bold text-[var(--lum-fg)]">
                  {{ formatEuroCents(lec.totalFeeCents, locale) }}
                  <span class="text-xs font-normal text-[var(--lum-muted)]"
                    >({{ Math.round((lec.totalFeeCents / topLecturersTotal) * 100) }}%)</span
                  >
                </span>
              </div>
              <div class="h-2 w-full overflow-hidden rounded-full bg-[var(--lum-surface-muted)]">
                <div
                  class="h-full rounded-full bg-gradient-to-r from-sky-500 to-emerald-500"
                  :style="{
                    width: `${Math.min(100, Math.max(3, (lec.totalFeeCents / topLecturersTotal) * 100))}%`,
                  }"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- ==================== 2 & 3. LECTURER (STRICT PRIVACY) OR COMPANY 12-MONTH VIEW ==================== -->
    <template v-else>
      <div
        class="grid grid-cols-1 gap-5"
        :class="summary.role === 'lecturer' ? '@5xl:grid-cols-12' : ''"
      >
        <div
          class="surface-bento rounded-3xl p-5 sm:p-6"
          :class="summary.role === 'lecturer' ? 'tone-mint @5xl:col-span-8' : 'tone-blue'"
        >
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 class="font-display text-base font-bold text-[var(--lum-fg)] sm:text-lg">
                {{
                  summary.role === 'lecturer'
                    ? tr(
                        '12-Monats-Honorarverlauf & eigene Kurse',
                        '12-Month Personal Honorarium & Course Load',
                      )
                    : tr(
                        '12-Monats-Kursausgaben & Schulungsvolumen',
                        '12-Month Training Spend & Course Volume',
                      )
                }}
              </h2>
              <p class="text-xs text-[var(--lum-muted)]">
                {{
                  summary.role === 'lecturer'
                    ? tr(
                        'Eigene Dozentenhonorare nach Kursstart-Monat',
                        'Your confirmed lecturer earnings by course start month',
                      )
                    : tr(
                        'Monatliche Kursinvestitionen über bestätigte Trainings',
                        'Monthly training budget allocation across confirmed courses',
                      )
                }}
              </p>
            </div>
            <div
              v-if="summary.role === 'lecturer' ? inspectedLecturer : inspectedCompany"
              class="lum-glass-pill flex items-center gap-3 rounded-full px-3.5 py-1.5 text-xs"
            >
              <span class="font-mono-num font-bold text-[var(--lum-primary)]">
                {{ (summary.role === 'lecturer' ? inspectedLecturer : inspectedCompany)?.label }}
              </span>
              <span class="font-mono-num font-bold text-[var(--lum-fg)]">
                {{
                  formatEuroCents(
                    summary.role === 'lecturer'
                      ? (inspectedLecturer?.earnedCents ?? 0)
                      : (inspectedCompany?.spendCents ?? 0),
                    locale,
                  )
                }}
              </span>
              <span class="font-mono-num text-[var(--lum-muted)]">
                ({{
                  (summary.role === 'lecturer' ? inspectedLecturer : inspectedCompany)
                    ?.coursesCount ?? 0
                }}
                {{ t('finance.coursesCount') }})
              </span>
            </div>
          </div>

          <div class="lum-scrollbar mt-4 overflow-x-auto">
            <svg
              role="img"
              :aria-label="
                summary.role === 'lecturer'
                  ? tr(
                      '12-Monats-Diagramm der eigenen Dozentenhonorare',
                      '12-month personal lecturer earnings chart',
                    )
                  : tr(
                      '12-Monats-Diagramm der Kursausgaben',
                      '12-month company training spend chart',
                    )
              "
              viewBox="0 0 600 195"
              class="h-48 w-full min-w-[500px]"
            >
              <defs>
                <linearGradient :id="`lec-area-${uid}`" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#10b981" stop-opacity="0.32" />
                  <stop offset="100%" stop-color="#10b981" stop-opacity="0.02" />
                </linearGradient>
                <linearGradient :id="`single-bar-${uid}`" x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="0%"
                    :stop-color="summary.role === 'lecturer' ? '#34d399' : '#6366f1'"
                  />
                  <stop
                    offset="100%"
                    :stop-color="summary.role === 'lecturer' ? '#059669' : '#2563eb'"
                  />
                </linearGradient>
              </defs>
              <g v-for="tick in [0, 0.5, 1]" :key="tick">
                <line
                  x1="44"
                  :y1="166 - tick * 136"
                  x2="590"
                  :y2="166 - tick * 136"
                  stroke="currentColor"
                  class="text-[var(--lum-hairline)]"
                  stroke-dasharray="3 3"
                />
                <text
                  x="40"
                  :y="170 - tick * 136"
                  text-anchor="end"
                  class="fill-[var(--lum-muted)] text-[9px] font-medium"
                >
                  {{ compactEuro((summary.role === 'lecturer' ? lecturerMax : companyMax) * tick) }}
                </text>
              </g>
              <template v-if="summary.role === 'lecturer'">
                <path
                  v-if="lecturerArea.fill"
                  :d="lecturerArea.fill"
                  :fill="`url(#lec-area-${uid})`"
                />
                <path
                  v-if="lecturerArea.line"
                  :d="lecturerArea.line"
                  fill="none"
                  stroke="#10b981"
                  stroke-width="2"
                  stroke-linecap="round"
                />
              </template>
              <g
                v-for="m in summary.role === 'lecturer' ? lecturerMonths : companyMonths"
                :key="m.key"
                class="cursor-pointer"
                @mouseenter="activeMonthIdx = m.idx"
                @mouseleave="activeMonthIdx = null"
              >
                <rect
                  v-if="('earnedCents' in m ? m.earnedCents : m.spendCents) > 0"
                  :x="36 + m.idx * 46 + 9"
                  :y="
                    166 -
                    Math.max(
                      3,
                      (('earnedCents' in m ? m.earnedCents : m.spendCents) /
                        (summary.role === 'lecturer' ? lecturerMax : companyMax)) *
                        136,
                    )
                  "
                  width="18"
                  :height="
                    Math.max(
                      3,
                      (('earnedCents' in m ? m.earnedCents : m.spendCents) /
                        (summary.role === 'lecturer' ? lecturerMax : companyMax)) *
                        136,
                    )
                  "
                  rx="5"
                  :fill="`url(#single-bar-${uid})`"
                />
                <text
                  :x="36 + m.idx * 46 + 18"
                  y="184"
                  text-anchor="middle"
                  class="fill-[var(--lum-muted)] text-xs font-semibold"
                >
                  {{ m.label }}
                </text>
              </g>
            </svg>
          </div>

          <div
            v-if="summary.role === 'lecturer'"
            class="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--lum-hairline)]/70 pt-3"
          >
            <span class="text-xs font-semibold text-[var(--lum-muted)]">{{
              tr('Kursstatus:', 'Course status:')
            }}</span>
            <span
              v-for="pill in lecturerStatusPills"
              :key="pill.key"
              :class="`tone-${pill.tone}`"
              class="lum-pill-tone inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
            >
              <UIcon :name="pill.icon" class="size-3.5" aria-hidden="true" />
              <span>{{ pill.label }}: <strong class="font-mono-num">{{ pill.count }}</strong></span>
            </span>
          </div>
        </div>

        <div
          v-if="summary.role === 'lecturer'"
          class="tone-sky surface-tile relative flex flex-col justify-between gap-4 overflow-hidden rounded-3xl p-5 sm:p-6 @5xl:col-span-4"
        >
          <div>
            <h2 class="font-display text-base font-bold text-[var(--lum-fg)] sm:text-lg">
              {{ t('finance.utilization') }}
            </h2>
            <p class="text-xs text-[var(--lum-muted)]">
              {{
                tr(
                  'Unterrichtstage im Verhältnis zu 220 Jahrestagen',
                  'Teaching days vs. 220 annual standard days',
                )
              }}
            </p>
          </div>
          <div class="flex items-center justify-center py-2">
            <div class="relative grid size-36 place-items-center">
              <svg aria-hidden="true" viewBox="0 0 128 128" class="size-36 -rotate-90">
                <defs>
                  <linearGradient :id="`ring-lec-${uid}`" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stop-color="#0ea5e9" />
                    <stop offset="100%" stop-color="#10b981" />
                  </linearGradient>
                </defs>
                <circle
                  cx="64"
                  cy="64"
                  :r="RING_RADIUS"
                  fill="none"
                  stroke="currentColor"
                  class="text-[var(--lum-hairline)]"
                  stroke-width="11"
                />
                <circle
                  v-if="lecturerUtilization > 0"
                  cx="64"
                  cy="64"
                  :r="RING_RADIUS"
                  fill="none"
                  :stroke="`url(#ring-lec-${uid})`"
                  stroke-width="11"
                  stroke-linecap="round"
                  :stroke-dasharray="RING_CIRC"
                  :stroke-dashoffset="ringOffset(lecturerUtilization)"
                />
              </svg>
              <div class="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span class="font-mono-num text-2xl font-extrabold text-[var(--lum-fg)]"
                  >{{ lecturerUtilization.toFixed(1) }}%</span
                >
                <span class="font-mono-num text-xs font-semibold text-[var(--lum-muted)]"
                  >{{ summary.taughtDays ?? 0 }} / 220 {{ t('finance.daysCount') }}</span
                >
              </div>
            </div>
          </div>
          <div class="grid grid-cols-2 gap-2.5 text-xs">
            <div class="lum-subtile rounded-2xl p-3">
              <div class="text-xs font-semibold text-[var(--lum-muted)] uppercase">
                {{ t('finance.coursesCount') }}
              </div>
              <div class="font-mono-num mt-0.5 text-sm font-bold text-[var(--lum-fg)]">
                {{ summary.totalCourses }}
              </div>
            </div>
            <div class="lum-subtile rounded-2xl p-3">
              <div class="text-xs font-semibold text-[var(--lum-muted)] uppercase">
                {{ t('finance.daysCount') }}
              </div>
              <div class="font-mono-num mt-0.5 text-sm font-bold text-[var(--lum-fg)]">
                {{ summary.taughtDays ?? 0 }}
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>
  </section>
</template>
