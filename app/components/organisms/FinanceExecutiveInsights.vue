<script setup lang="ts">
import type { FinanceChartSummary } from '~/utils/finance-charts'

const props = defineProps<{
  summary: FinanceChartSummary
}>()

const { tr } = useLocale()
const { formatAmount } = useCurrency()
const fmt = (cents: number) => {
  const res = formatAmount(cents, 'EUR', { showConverted: true })
  return res.converted ? `${res.primary} (≈ ${res.converted})` : res.primary
}

const metrics = computed(() => {
  const s = props.summary
  if (s.role === 'admin') {
    return [
      {
        label: tr('Margenquote', 'Margin rate'),
        value: `${(s.marginRatePercent ?? 0).toFixed(1)} %`,
        icon: 'i-lucide-percent',
        tone: 'tone-mint',
      },
      {
        label: tr('Ø Umsatz / Kurs', 'Avg revenue / course'),
        value: fmt(s.avgRevenuePerCourseCents ?? 0),
        icon: 'i-lucide-bar-chart-3',
        tone: 'tone-blue',
      },
      {
        label: tr('Ø Marge / Tag', 'Avg margin / day'),
        value: fmt(s.avgMarginPerDayCents ?? 0),
        icon: 'i-lucide-calendar-check-2',
        tone: 'tone-sky',
      },
      {
        label: tr('Netto-Liquidität (AR − AP)', 'Net cash (AR − AP)'),
        value: fmt(s.netCashPositionCents ?? 0),
        icon: 'i-lucide-scale',
        tone: (s.netCashPositionCents ?? 0) >= 0 ? 'tone-lilac' : 'tone-pink',
      },
    ]
  }
  if (s.role === 'lecturer') {
    return [
      {
        label: tr('Ø Tagessatz', 'Avg daily rate'),
        value: fmt(s.avgDailyRateCents ?? s.avgDayRateCents ?? 0),
        icon: 'i-lucide-trending-up',
        tone: 'tone-mint',
      },
      {
        label: tr('Ø Honorar / Kurs', 'Avg fee / course'),
        value: fmt(s.avgFeePerCourseCents ?? 0),
        icon: 'i-lucide-book-open',
        tone: 'tone-blue',
      },
      {
        label: tr('Abrechnungsquote', 'Invoiced rate'),
        value: `${(s.invoicedRatePercent ?? 0).toFixed(1)} %`,
        icon: 'i-lucide-file-check-2',
        tone: 'tone-lilac',
      },
      {
        label: tr('Geplante Honorare', 'Scheduled earnings'),
        value: fmt(s.scheduledEarningsCents ?? 0),
        icon: 'i-lucide-calendar-clock',
        tone: 'tone-sky',
      },
    ]
  }
  return [
    {
      label: tr('Ø Kosten / Tag', 'Avg cost / day'),
      value: fmt(s.avgCostPerDayCents ?? s.costPerDayCents ?? 0),
      icon: 'i-lucide-calendar-days',
      tone: 'tone-blue',
    },
    {
      label: tr('Ø Kosten / Kurs', 'Avg cost / course'),
      value: fmt(s.avgCostPerCourseCents ?? 0),
      icon: 'i-lucide-layers',
      tone: 'tone-sky',
    },
    {
      label: tr('Zahlungsquote', 'Paid rate'),
      value: `${(s.paidRatePercent ?? 0).toFixed(1)} %`,
      icon: 'i-lucide-badge-check',
      tone: 'tone-mint',
    },
    {
      label: tr('Geplantes Budget', 'Scheduled spend'),
      value: fmt(s.scheduledSpendCents ?? 0),
      icon: 'i-lucide-clock-3',
      tone: 'tone-peach',
    },
  ]
})

const progressInfo = computed(() => {
  const s = props.summary
  if (s.role === 'admin') {
    const realized = s.realizedRevenueCents ?? 0
    const scheduled = s.scheduledRevenueCents ?? 0
    const total = realized + scheduled
    const pct = total > 0 ? Math.min(100, Math.round((realized / total) * 1000) / 10) : 0
    return {
      label: tr('Realisiert vs. Geplant (Umsatz)', 'Realized vs. scheduled (revenue)'),
      pct,
      leftText: `${tr('Realisiert', 'Realized')}: ${fmt(realized)}`,
      rightText: `${tr('Geplant', 'Scheduled')}: ${fmt(scheduled)}`,
      extra: `${tr('Inkassoquote', 'Collection rate')}: ${(s.collectionRatePercent ?? 0).toFixed(1)} %`,
    }
  }
  if (s.role === 'lecturer') {
    const realized = s.realizedEarningsCents ?? 0
    const scheduled = s.scheduledEarningsCents ?? 0
    const total = realized + scheduled
    const pct = total > 0 ? Math.min(100, Math.round((realized / total) * 1000) / 10) : 0
    return {
      label: tr('Realisiert vs. Geplant (Honorar)', 'Realized vs. scheduled (payout)'),
      pct,
      leftText: `${tr('Realisiert', 'Realized')}: ${fmt(realized)}`,
      rightText: `${tr('Geplant', 'Scheduled')}: ${fmt(scheduled)}`,
      extra: `${tr('Abrechnungsquote', 'Invoiced rate')}: ${(s.invoicedRatePercent ?? 0).toFixed(1)} %`,
    }
  }
  const realized = s.completedSpendCents ?? 0
  const scheduled = s.scheduledSpendCents ?? 0
  const total = realized + scheduled
  const pct = total > 0 ? Math.min(100, Math.round((realized / total) * 1000) / 10) : 0
  return {
    label: tr('Durchgeführt vs. Geplant (Budget)', 'Completed vs. scheduled (spend)'),
    pct,
    leftText: `${tr('Durchgeführt', 'Completed')}: ${fmt(realized)}`,
    rightText: `${tr('Geplant', 'Scheduled')}: ${fmt(scheduled)}`,
    extra: `${tr('Zahlungsquote', 'Paid rate')}: ${(s.paidRatePercent ?? 0).toFixed(1)} %`,
  }
})

const quarters = computed(() => {
  const s = props.summary
  if (s.role === 'admin') {
    return (s.quarterlySeries ?? []).map((q) => ({
      quarter: q.quarter,
      primary: fmt(q.revenueCents),
      secondary: `${tr('Marge', 'Margin')}: ${fmt(q.marginCents)}`,
      meta: `${q.coursesCount} ${tr('Kurse', 'courses')}`,
      raw: q.revenueCents,
    }))
  }
  if (s.role === 'lecturer') {
    return (s.quarterlyEarnings ?? []).map((q) => ({
      quarter: q.quarter,
      primary: fmt(q.earningsCents),
      secondary: `${q.taughtDays} ${tr('Tage', 'days')}`,
      meta: `${q.coursesCount} ${tr('Kurse', 'courses')}`,
      raw: q.earningsCents,
    }))
  }
  return (s.quarterlySpend ?? []).map((q) => ({
    quarter: q.quarter,
    primary: fmt(q.spendCents),
    secondary: `${q.bookedDays} ${tr('Tage', 'days')}`,
    meta: `${q.coursesCount} ${tr('Kurse', 'courses')}`,
    raw: q.spendCents,
  }))
})

const maxQuarterRaw = computed(() => Math.max(1, ...quarters.value.map((q) => q.raw)))
</script>

<template>
  <section
    class="tone-blue surface-bento space-y-5 rounded-3xl p-5 sm:p-6"
    :aria-label="tr('Executive Finanzanalysen', 'Executive finance insights')"
  >
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-2.5">
        <ToneAvatarOrb icon="i-lucide-chart-column-increasing" tone="blue" size="sm" />
        <div>
          <h2 class="font-display text-base font-bold text-[var(--lum-fg)]">
            {{ tr('Kennzahlen & Quartalsverlauf', 'Unit economics & quarterly view') }}
          </h2>
          <p class="text-xs text-[var(--lum-muted)]">{{ progressInfo.extra }}</p>
        </div>
      </div>
    </div>

    <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div
        v-for="m in metrics"
        :key="m.label"
        class="lum-subtile flex items-center gap-3 rounded-2xl px-3.5 py-3"
      >
        <span
          :class="m.tone"
          class="lum-orb grid size-9 shrink-0 place-items-center rounded-full"
          aria-hidden="true"
        >
          <UIcon :name="m.icon" class="size-4" />
        </span>
        <div class="min-w-0">
          <p class="truncate text-xs text-[var(--lum-muted)]">{{ m.label }}</p>
          <p class="font-mono-num truncate text-sm font-bold text-[var(--lum-fg)]">{{ m.value }}</p>
        </div>
      </div>
    </div>

    <div class="lum-subtile space-y-2 rounded-2xl p-4">
      <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span class="font-semibold text-[var(--lum-fg)]">{{ progressInfo.label }}</span>
        <span class="font-mono-num font-bold text-[var(--lum-primary)]"
          >{{ progressInfo.pct.toFixed(1) }} %</span
        >
      </div>
      <progress
        class="lum-progress w-full"
        :value="progressInfo.pct"
        max="100"
        :aria-label="progressInfo.label"
      />
      <div
        class="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--lum-muted)]"
      >
        <span class="font-mono-num">{{ progressInfo.leftText }}</span>
        <span class="font-mono-num">{{ progressInfo.rightText }}</span>
      </div>
    </div>

    <div v-if="quarters.length > 0" class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div
        v-for="q in quarters"
        :key="q.quarter"
        class="lum-subtile space-y-2 rounded-2xl p-3.5 text-xs"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="font-mono-num font-bold text-[var(--lum-fg)]">{{ q.quarter }}</span>
          <span class="text-[var(--lum-muted)]">{{ q.meta }}</span>
        </div>
        <p class="font-mono-num text-sm font-bold text-[var(--lum-fg)]">{{ q.primary }}</p>
        <progress
          class="lum-progress w-full"
          :value="Math.round((q.raw / maxQuarterRaw) * 100)"
          max="100"
          :aria-label="`${q.quarter} ${q.primary}`"
        />
        <p class="font-mono-num text-[var(--lum-muted)]">{{ q.secondary }}</p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.lum-progress {
  appearance: none;
  block-size: 0.5rem;
  border: 0 solid;
  border-radius: 1e5px;
  overflow: clip;
  background: color-mix(in oklab, var(--lum-hairline) 70%, var(--lum-surface-muted));
}
.lum-progress::-webkit-progress-bar {
  background: transparent;
}
.lum-progress::-webkit-progress-value {
  background: linear-gradient(90deg, var(--tone-blue-vivid), var(--tone-mint-vivid));
  border-radius: 1e5px;
  transition: inline-size 0.3s var(--ease-spring);
}
.lum-progress::-moz-progress-bar {
  background: linear-gradient(90deg, var(--tone-blue-vivid), var(--tone-mint-vivid));
  border-radius: 1e5px;
  transition: inline-size 0.3s var(--ease-spring);
}
</style>
