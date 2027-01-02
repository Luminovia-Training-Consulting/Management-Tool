<script setup lang="ts">
import type {
  FinanceChartAdminPerCompany,
  FinanceChartAdminPerLecturer,
} from '~/utils/finance-charts'

interface CompanyPerLecturer {
  lecturerId: string
  lecturerName: string
  lecturerAvatarFileId?: string | null
  coursesCount: number
  taughtDays: number
  avgRating: number | null
  ratingCount: number
}

const props = defineProps<{
  role?: 'admin' | 'lecturer' | 'company'
  isCompany: boolean
  adminPerLecturer: FinanceChartAdminPerLecturer[]
  adminPerCompany: FinanceChartAdminPerCompany[]
  companyPerLecturer: CompanyPerLecturer[]
  topTopics?: Array<{ label: string; coursesCount: number; spendCents: number }>
}>()

const { t, tr } = useLocale()

const profitSharePercent = (row: FinanceChartAdminPerCompany): number =>
  !row.totalSpendCents || row.totalSpendCents <= 0
    ? 0
    : Math.max(-100, Math.min(100, (row.totalProfitCents / row.totalSpendCents) * 100))
</script>

<template>
  <div class="space-y-6">
    <!-- Management Per-Lecturer Breakdown -->
    <section v-if="props.role === 'admin' && props.adminPerLecturer.length > 0" class="space-y-3">
      <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">
        {{ t('finance.perLecturer') }}
      </h2>
      <div
        role="region"
        :aria-label="t('finance.perLecturer')"
        class="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3"
      >
        <article
          v-for="row in props.adminPerLecturer"
          :key="row.lecturerId"
          class="tone-blue surface-bento surface-bento-interactive relative flex h-full flex-col justify-between gap-4 overflow-hidden rounded-3xl p-5"
        >
          <div class="relative space-y-3">
            <div class="flex items-start gap-3">
              <ToneAvatarOrb
                :name="row.lecturerName"
                :avatar-file-id="row.lecturerAvatarFileId ?? null"
                tone="blue"
                size="lg"
              />
              <div class="min-w-0 flex-1">
                <div class="font-display truncate text-base font-bold text-[var(--lum-fg)]">
                  {{ row.lecturerName }}
                </div>
                <div class="font-mono-num truncate text-xs text-[var(--lum-muted)]">
                  {{ row.lecturerEmail }}
                </div>
                <div class="mt-1.5">
                  <StarRatingInput :model-value="row.avgRating ?? 0" readonly size="sm" />
                </div>
              </div>
            </div>
            <div class="space-y-1.5">
              <div class="flex items-center justify-between text-xs">
                <span class="font-semibold text-[var(--lum-muted)]">{{
                  t('finance.utilization')
                }}</span>
                <span class="font-mono-num font-bold text-[var(--lum-primary)]"
                  >{{ row.utilizationPercent.toFixed(1) }}%</span
                >
              </div>
              <div
                role="progressbar"
                :aria-valuenow="Math.round(Math.min(100, Math.max(0, row.utilizationPercent)))"
                aria-valuemin="0"
                aria-valuemax="100"
                :aria-label="`${row.lecturerName} — ${t('finance.utilization')}`"
                class="h-2.5 w-full overflow-hidden rounded-full bg-[var(--lum-surface)]/80 ring-1 ring-[var(--lum-hairline)]/60"
              >
                <div
                  class="h-full rounded-full transition-all duration-300"
                  :style="{
                    width: `${Math.min(100, Math.max(0, row.utilizationPercent))}%`,
                    background:
                      'linear-gradient(90deg, var(--lum-primary), color-mix(in oklab, var(--lum-primary) 68%, var(--tone)))',
                  }"
                />
              </div>
            </div>
          </div>
          <div class="relative grid grid-cols-2 gap-2.5">
            <div class="lum-subtile rounded-2xl p-3">
              <div class="text-xs font-semibold tracking-wide text-[var(--lum-muted)] uppercase">
                {{ t('finance.coursesCount') }}
              </div>
              <div class="font-mono-num mt-0.5 text-sm font-bold text-[var(--lum-fg)]">
                {{ row.coursesCount }}
              </div>
            </div>
            <div class="lum-subtile rounded-2xl p-3">
              <div class="text-xs font-semibold tracking-wide text-[var(--lum-muted)] uppercase">
                {{ t('finance.daysCount') }}
              </div>
              <div class="font-mono-num mt-0.5 text-sm font-bold text-[var(--lum-fg)]">
                {{ row.taughtDays }}
              </div>
            </div>
            <div class="lum-subtile rounded-2xl p-3">
              <div class="text-xs font-semibold tracking-wide text-[var(--lum-muted)] uppercase">
                {{ t('finance.lecturerCost') }}
              </div>
              <div class="mt-0.5"><MoneyText :cents="row.totalFeeCents" /></div>
            </div>
            <div class="lum-subtile rounded-2xl p-3">
              <div class="text-xs font-semibold tracking-wide text-[var(--lum-muted)] uppercase">
                {{ tr('Ø Tagessatz', 'Avg day rate') }}
              </div>
              <div class="mt-0.5">
                <MoneyText :cents="row.avgDayRateCents ?? 0" muted />
              </div>
            </div>
          </div>
        </article>
      </div>
    </section>

    <!-- Management Per-Company Breakdown -->
    <section v-if="props.role === 'admin' && props.adminPerCompany.length > 0" class="space-y-3">
      <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">
        {{ t('finance.perCompany') }}
      </h2>
      <div
        role="region"
        :aria-label="t('finance.perCompany')"
        class="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3"
      >
        <article
          v-for="row in props.adminPerCompany"
          :key="row.companyId"
          :class="`tone-${row.labelTone}`"
          class="surface-bento surface-bento-interactive relative flex h-full flex-col justify-between gap-4 overflow-hidden rounded-3xl p-5"
        >
          <div class="relative flex items-start justify-between gap-3">
            <div class="flex min-w-0 items-center gap-3">
              <ToneAvatarOrb
                :code="row.companyCode"
                :avatar-file-id="row.logoFileId ?? null"
                :tone="row.labelTone"
                size="lg"
              />
              <div class="min-w-0">
                <CompanyToneBadge
                  :name="row.companyName"
                  :code="row.companyCode"
                  :tone="row.labelTone"
                />
              </div>
            </div>
            <span
              class="lum-pill-tone font-mono-num shrink-0 rounded-full px-2.5 py-1 text-xs font-bold whitespace-nowrap"
            >
              {{ row.coursesCount }} {{ t('finance.coursesCount') }}
            </span>
          </div>
          <div class="relative grid grid-cols-2 gap-2.5">
            <div class="lum-subtile rounded-2xl p-3">
              <div class="text-xs font-semibold tracking-wide text-[var(--lum-muted)] uppercase">
                {{ t('finance.revenue') }}
              </div>
              <div class="mt-0.5"><MoneyText :cents="row.totalSpendCents" /></div>
            </div>
            <div class="lum-subtile rounded-2xl p-3">
              <div class="text-xs font-semibold tracking-wide text-[var(--lum-muted)] uppercase">
                {{ t('finance.profit') }}
              </div>
              <div class="mt-0.5">
                <MoneyText :cents="row.totalProfitCents" class="text-[var(--lum-success)]" />
              </div>
            </div>
          </div>
          <div class="relative space-y-1.5">
            <div class="flex items-center justify-between text-xs">
              <span class="font-semibold text-[var(--lum-muted)]">{{ t('finance.profit') }}</span>
              <span class="font-mono-num font-bold text-[var(--lum-success)]"
                >{{ profitSharePercent(row).toFixed(1) }}%</span
              >
            </div>
            <div
              role="progressbar"
              :aria-valuenow="Math.max(0, Math.min(100, Math.round(profitSharePercent(row))))"
              aria-valuemin="0"
              aria-valuemax="100"
              :aria-label="`${row.companyName} — ${t('finance.profit')}`"
              class="h-2.5 w-full overflow-hidden rounded-full bg-[var(--lum-surface)]/80 ring-1 ring-[var(--lum-hairline)]/60"
            >
              <div
                class="h-full rounded-full transition-all duration-300"
                :style="{
                  width: `${Math.max(0, Math.min(100, profitSharePercent(row)))}%`,
                  background: 'linear-gradient(90deg, var(--lum-primary), var(--lum-success))',
                }"
              />
            </div>
          </div>
        </article>
      </div>
    </section>

    <!-- Company Top Topics & Per-Lecturer Breakdown (STRICTLY NO FEES/MARGIN) -->
    <section
      v-if="props.isCompany && (props.topTopics?.length ?? 0) > 0"
      class="tone-sky surface-bento space-y-3 rounded-3xl p-5"
    >
      <h2 class="font-display text-base font-bold text-[var(--lum-fg)]">
        {{ tr('Top-Themen nach Ausgaben', 'Top topics by spend') }}
      </h2>
      <div class="flex flex-wrap gap-2">
        <span
          v-for="topic in props.topTopics"
          :key="topic.label"
          class="lum-pill-tone tone-sky inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold"
        >
          <span>{{ topic.label }} ({{ topic.coursesCount }})</span>
          <MoneyText :cents="topic.spendCents" compact />
        </span>
      </div>
    </section>

    <section v-if="props.isCompany && props.companyPerLecturer.length > 0" class="space-y-3">
      <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">
        {{ t('finance.perLecturer') }}
      </h2>
      <div
        role="region"
        :aria-label="t('finance.perLecturer')"
        class="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3"
      >
        <article
          v-for="row in props.companyPerLecturer"
          :key="row.lecturerId"
          class="tone-mint surface-bento surface-bento-interactive relative flex h-full flex-col justify-between gap-4 overflow-hidden rounded-3xl p-5"
        >
          <div class="relative flex items-start gap-3">
            <ToneAvatarOrb
              :name="row.lecturerName"
              :avatar-file-id="row.lecturerAvatarFileId ?? null"
              tone="blue"
              size="lg"
            />
            <div class="min-w-0 flex-1 space-y-1.5">
              <div class="font-display truncate text-base font-bold text-[var(--lum-fg)]">
                {{ row.lecturerName }}
              </div>
              <StarRatingInput :model-value="row.avgRating ?? 0" readonly size="sm" />
            </div>
          </div>
          <div class="relative grid grid-cols-2 gap-2.5">
            <div class="lum-subtile rounded-2xl p-3">
              <div class="text-xs font-semibold tracking-wide text-[var(--lum-muted)] uppercase">
                {{ t('finance.coursesCount') }}
              </div>
              <div class="font-mono-num mt-0.5 text-sm font-bold text-[var(--lum-fg)]">
                {{ row.coursesCount }}
              </div>
            </div>
            <div class="lum-subtile rounded-2xl p-3">
              <div class="text-xs font-semibold tracking-wide text-[var(--lum-muted)] uppercase">
                {{ t('finance.daysCount') }}
              </div>
              <div class="font-mono-num mt-0.5 text-sm font-bold text-[var(--lum-fg)]">
                {{ row.taughtDays }}
              </div>
            </div>
          </div>
        </article>
      </div>
    </section>
  </div>
</template>
