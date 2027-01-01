<script setup lang="ts">
import type { CurrencyCode } from '#shared/schemas/common'
import type { PipelineBucket } from '~/components/organisms/FinanceAnalyticsCharts.vue'

const props = defineProps<{
  role: 'admin' | 'lecturer' | 'company'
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
    currency: CurrencyCode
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
  cumulativePoints?: Array<{ label: string; valueCents: number; secondaryCents?: number }>
}>()

const { tr } = useLocale()
const uid = useId()

function pipelineRows(
  buckets: Array<{ key: string; label: string; bucket: PipelineBucket; barClass: string }>,
) {
  const total = Math.max(
    1,
    buckets.reduce((sum, b) => sum + Math.max(0, b.bucket.amountCents), 0),
  )
  return buckets.map((b) => ({
    ...b,
    pct: Math.round((Math.max(0, b.bucket.amountCents) / total) * 100),
  }))
}

const arRows = computed(() =>
  props.arSummary
    ? pipelineRows([
        {
          key: 'unbilled',
          label: tr('Nicht gestellt', 'Unbilled'),
          bucket: props.arSummary.unbilled,
          barClass: 'bg-amber-500',
        },
        {
          key: 'invoiced',
          label: tr('Rechnung gestellt', 'Invoiced'),
          bucket: props.arSummary.invoiced,
          barClass: 'bg-blue-500',
        },
        {
          key: 'paid',
          label: tr('Bezahlt', 'Paid'),
          bucket: props.arSummary.paid,
          barClass: 'bg-emerald-500',
        },
      ])
    : [],
)

const apRows = computed(() =>
  props.apSummary
    ? pipelineRows([
        {
          key: 'open',
          label: tr('Offen', 'Open'),
          bucket: props.apSummary.open,
          barClass: 'bg-amber-500',
        },
        {
          key: 'checked',
          label: tr('Geprüft', 'Checked'),
          bucket: props.apSummary.checked,
          barClass: 'bg-sky-500',
        },
        {
          key: 'paid',
          label: tr('Bezahlt', 'Paid'),
          bucket: props.apSummary.paid,
          barClass: 'bg-emerald-500',
        },
        {
          key: 'rejected',
          label: tr('Abgelehnt', 'Rejected'),
          bucket: props.apSummary.rejected,
          barClass: 'bg-rose-500',
        },
      ])
    : [],
)

const cumChart = computed(() => {
  const pts = props.cumulativePoints ?? []
  if (pts.length === 0) return { line: '', fill: '', secLine: '', dots: [] }
  const maxVal = Math.max(100_000, ...pts.map((p) => Math.max(p.valueCents, p.secondaryCents ?? 0)))
  const w = 520
  const h = 128
  const stepX = pts.length > 1 ? w / (pts.length - 1) : w
  const coords = pts.map((p, i) => ({
    x: 20 + i * stepX,
    y: 12 + (1 - Math.max(0, p.valueCents) / maxVal) * h,
    sy:
      p.secondaryCents !== undefined ? 12 + (1 - Math.max(0, p.secondaryCents) / maxVal) * h : null,
    label: p.label,
    valueCents: p.valueCents,
  }))
  const line = coords
    .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ')
  const secLine = coords.every((c) => c.sy !== null)
    ? coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.sy!.toFixed(1)}`).join(' ')
    : ''
  const fill = `${line} L ${coords[coords.length - 1]!.x.toFixed(1)} ${12 + h} L ${coords[0]!.x.toFixed(1)} ${12 + h} Z`
  return { line, fill, secLine, dots: coords }
})
</script>

<template>
  <div class="space-y-4">
    <!-- Two-Sided AR & AP Funnels -->
    <div
      v-if="arRows.length > 0 || apRows.length > 0"
      class="grid gap-4"
      :class="arRows.length > 0 && apRows.length > 0 ? 'lg:grid-cols-2' : ''"
    >
      <div v-if="arRows.length > 0" class="tone-blue surface-bento rounded-3xl p-5">
        <div class="mb-3 flex items-center gap-2.5">
          <ToneAvatarOrb icon="i-lucide-arrow-down-left" tone="blue" size="sm" />
          <div>
            <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
              {{
                props.role === 'company'
                  ? tr('Rechnungsstatus (eigene Kurse)', 'Billing status (own courses)')
                  : tr('Kundenseite (AR-Pipeline)', 'Client Receivables (AR)')
              }}
            </h3>
            <p class="text-[11px] text-[var(--lum-muted)]">
              {{ tr('Nicht gestellt → Rechnung gestellt → Bezahlt', 'Unbilled → Invoiced → Paid') }}
            </p>
          </div>
        </div>
        <div class="space-y-3">
          <div v-for="row in arRows" :key="row.key" class="space-y-1">
            <div class="flex items-center justify-between gap-2 text-xs">
              <span class="font-semibold text-[var(--lum-fg)]">
                {{ row.label }}
                <span class="font-mono-num text-[var(--lum-muted)]">({{ row.bucket.count }})</span>
              </span>
              <MoneyText :cents="row.bucket.amountCents" compact />
            </div>
            <div class="h-2.5 w-full overflow-hidden rounded-full bg-[var(--lum-surface-muted)]">
              <div
                class="h-full rounded-full transition-all duration-300"
                :class="row.barClass"
                :style="{ width: `${row.pct}%` }"
              />
            </div>
          </div>
        </div>
      </div>

      <div v-if="apRows.length > 0" class="tone-mint surface-bento rounded-3xl p-5">
        <div class="mb-3 flex items-center gap-2.5">
          <ToneAvatarOrb icon="i-lucide-arrow-up-right" tone="mint" size="sm" />
          <div>
            <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
              {{ tr('Dozentenseite (AP-Rechnungen)', 'Lecturer Payables (AP)') }}
            </h3>
            <p class="text-[11px] text-[var(--lum-muted)]">
              {{ tr('Offen → Geprüft → Bezahlt / Abgelehnt', 'Open → Checked → Paid / Rejected') }}
            </p>
          </div>
        </div>
        <div class="space-y-3">
          <div v-for="row in apRows" :key="row.key" class="space-y-1">
            <div class="flex items-center justify-between gap-2 text-xs">
              <span class="font-semibold text-[var(--lum-fg)]">
                {{ row.label }}
                <span class="font-mono-num text-[var(--lum-muted)]">({{ row.bucket.count }})</span>
              </span>
              <MoneyText :cents="row.bucket.amountCents" compact />
            </div>
            <div class="h-2.5 w-full overflow-hidden rounded-full bg-[var(--lum-surface-muted)]">
              <div
                class="h-full rounded-full transition-all duration-300"
                :class="row.barClass"
                :style="{ width: `${row.pct}%` }"
              />
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Cumulative Curve + Multi-Currency / Storno Strip -->
    <div class="grid gap-4 lg:grid-cols-3">
      <div
        v-if="cumChart.line"
        class="tone-lilac surface-bento rounded-3xl p-5"
        :class="
          (props.perCurrency?.length ?? 0) > 0 || props.stornoSummary
            ? 'lg:col-span-2'
            : 'lg:col-span-3'
        "
      >
        <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
              {{
                props.role === 'admin'
                  ? tr(
                      'Kumulierte Jahreskurve (Umsatz & Gewinn)',
                      'Cumulative YTD (Revenue & Profit)',
                    )
                  : props.role === 'lecturer'
                    ? tr('Kumulierter Verdienst (YTD)', 'Cumulative earnings (YTD)')
                    : tr('Kumulierte Ausgaben (YTD)', 'Cumulative spend (YTD)')
              }}
            </h3>
          </div>
          <div
            v-if="props.role === 'admin'"
            class="flex items-center gap-3 text-[11px] font-medium"
          >
            <span class="flex items-center gap-1.5 text-[var(--lum-muted)]">
              <span class="size-2 rounded-full bg-blue-500" />
              {{ tr('Umsatz', 'Revenue') }}
            </span>
            <span class="flex items-center gap-1.5 text-[var(--lum-muted)]">
              <span class="size-2 rounded-full bg-emerald-500" />
              {{ tr('Gewinn', 'Profit') }}
            </span>
          </div>
        </div>
        <svg
          viewBox="0 0 560 170"
          class="h-44 w-full"
          role="img"
          :aria-label="tr('Kumulierte Jahreskurve', 'Cumulative curve')"
        >
          <defs>
            <linearGradient :id="`cumGrad-${uid}`" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#3b82f6" stop-opacity="0.28" />
              <stop offset="100%" stop-color="#3b82f6" stop-opacity="0.02" />
            </linearGradient>
          </defs>
          <path :d="cumChart.fill" :fill="`url(#cumGrad-${uid})`" />
          <path
            :d="cumChart.line"
            fill="none"
            stroke="#2563eb"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
          <path
            v-if="cumChart.secLine"
            :d="cumChart.secLine"
            fill="none"
            stroke="#10b981"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-dasharray="5 3"
          />
          <g v-for="dot in cumChart.dots" :key="dot.label">
            <circle :cx="dot.x" :cy="dot.y" r="3.2" fill="#2563eb" />
            <text
              :x="dot.x"
              y="160"
              text-anchor="middle"
              class="fill-[var(--lum-muted)] text-[10px]"
            >
              {{ dot.label }}
            </text>
          </g>
        </svg>
      </div>

      <!-- Currency & Storno Snapshot -->
      <div
        v-if="(props.perCurrency?.length ?? 0) > 0 || props.stornoSummary"
        class="tone-peach surface-bento space-y-4 rounded-3xl p-5"
      >
        <div v-if="props.perCurrency && props.perCurrency.length > 0" class="space-y-2">
          <div class="flex items-center gap-2 text-xs font-bold text-[var(--lum-fg)]">
            <UIcon name="i-lucide-coins" class="size-4 text-[var(--tone)]" />
            <span>{{ tr('Nach Währung', 'By currency') }}</span>
          </div>
          <div
            v-for="cur in props.perCurrency"
            :key="cur.currency"
            class="lum-subtile flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs"
          >
            <div>
              <span class="font-mono-num font-bold text-[var(--lum-fg)]">{{ cur.currency }}</span>
              <span class="ml-1.5 text-[11px] text-[var(--lum-muted)]">
                {{ cur.coursesCount }} {{ tr('Kurse', 'courses') }}
              </span>
            </div>
            <MoneyText
              :cents="
                props.role === 'admin'
                  ? (cur.revenueCents ?? 0)
                  : props.role === 'lecturer'
                    ? (cur.earnedCents ?? 0)
                    : (cur.spendCents ?? 0)
              "
              :currency="cur.currency"
              compact
            />
          </div>
        </div>

        <div
          v-if="props.role === 'admin' && props.stornoSummary"
          class="space-y-2 border-t border-[var(--lum-hairline)] pt-3"
        >
          <div class="flex items-center gap-2 text-xs font-bold text-[var(--lum-fg)]">
            <UIcon name="i-lucide-archive" class="size-4 text-[var(--tone)]" />
            <span>{{ tr('Storno & Archiv', 'Cancellations & archive') }}</span>
          </div>
          <div class="grid grid-cols-2 gap-2 text-xs">
            <div class="lum-subtile rounded-xl p-2">
              <div class="text-[11px] text-[var(--lum-muted)]">
                {{ tr('Berechenbar', 'Billable') }}
              </div>
              <div class="font-mono-num font-bold text-[var(--lum-fg)]">
                {{ props.stornoSummary.billableCount }}
              </div>
            </div>
            <div class="lum-subtile rounded-xl p-2">
              <div class="text-[11px] text-[var(--lum-muted)]">
                {{ tr('Kostenfrei', 'No fee') }}
              </div>
              <div class="font-mono-num font-bold text-[var(--lum-fg)]">
                {{ props.stornoSummary.noFeeCount }}
              </div>
            </div>
          </div>
          <div class="text-[11px] text-[var(--lum-muted)]">
            {{ tr('Archivierte Kurse:', 'Archived courses:') }}
            <span class="font-mono-num font-semibold text-[var(--lum-fg)]">
              {{ props.stornoSummary.archivedCount }}
            </span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
