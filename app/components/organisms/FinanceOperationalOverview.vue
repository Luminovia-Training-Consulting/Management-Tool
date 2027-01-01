<script setup lang="ts">
import type { ClientBillingStatus, CurrencyCode } from '#shared/schemas/common'
import type { OperationalCourseItem } from '~/components/organisms/FinanceAnalyticsCharts.vue'

const props = defineProps<{
  role: 'admin' | 'lecturer' | 'company'
  runningCourses: OperationalCourseItem[]
  upcomingCourses: OperationalCourseItem[]
  unbilledCompletedCourses?: OperationalCourseItem[]
  busyCourseId?: string | null
}>()

const emit = defineEmits<{
  setBilling: [courseId: string, status: ClientBillingStatus]
}>()

const { locale, tr } = useLocale()

function formatShortDate(iso: string): string {
  if (!iso || iso.length < 10) return iso
  const [y, m, d] = iso.slice(0, 10).split('-')
  return locale.value === 'en' ? `${y}-${m}-${d}` : `${d}.${m}.${y}`
}

function currencyOf(c: OperationalCourseItem): CurrencyCode {
  return (c.currency as CurrencyCode) || 'EUR'
}
</script>

<template>
  <div
    v-if="
      props.runningCourses.length > 0 ||
      props.upcomingCourses.length > 0 ||
      (props.unbilledCompletedCourses?.length ?? 0) > 0
    "
    class="grid gap-4"
    :class="props.role === 'admin' ? 'lg:grid-cols-3' : 'lg:grid-cols-2'"
  >
    <!-- Currently Running Courses -->
    <div class="tone-blue surface-bento rounded-3xl p-4 sm:p-5">
      <div class="mb-3 flex items-center justify-between gap-2">
        <div class="flex items-center gap-2.5">
          <ToneAvatarOrb icon="i-lucide-play-circle" tone="blue" size="sm" />
          <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
            {{ tr('Gerade laufend', 'Currently running') }}
          </h3>
        </div>
        <span
          class="lum-pill-tone tone-blue font-mono-num rounded-full px-2 py-0.5 text-xs font-bold"
        >
          {{ props.runningCourses.length }}
        </span>
      </div>
      <div v-if="props.runningCourses.length === 0" class="py-4 text-xs text-[var(--lum-muted)]">
        {{ tr('Aktuell läuft kein Kurs.', 'No courses running today.') }}
      </div>
      <ul v-else class="space-y-2">
        <li
          v-for="c in props.runningCourses.slice(0, 4)"
          :key="c.id"
          class="lum-subtile flex items-start justify-between gap-2 rounded-2xl p-2.5 text-xs"
        >
          <div class="min-w-0">
            <div class="font-mono-num text-[11px] font-semibold text-[var(--tone)]">
              {{ c.courseCode }}
            </div>
            <div class="truncate font-semibold text-[var(--lum-fg)]">{{ c.title }}</div>
            <div class="truncate text-[11px] text-[var(--lum-muted)]">
              {{ props.role === 'company' ? c.lecturerName || '—' : c.companyName }} ·
              {{ formatShortDate(c.firstStartDate) }}–{{ formatShortDate(c.lastEndDate) }}
            </div>
          </div>
          <MoneyText
            v-if="props.role === 'admin' && c.companyPriceCents !== undefined"
            :cents="c.companyPriceCents"
            :currency="currencyOf(c)"
            compact
            class="shrink-0 text-xs"
          />
          <MoneyText
            v-else-if="props.role === 'lecturer' && c.lecturerFeeCents !== undefined"
            :cents="c.lecturerFeeCents"
            :currency="currencyOf(c)"
            compact
            class="shrink-0 text-xs"
          />
          <MoneyText
            v-else-if="props.role === 'company' && c.companyPriceCents !== undefined"
            :cents="c.companyPriceCents"
            :currency="currencyOf(c)"
            compact
            class="shrink-0 text-xs"
          />
        </li>
      </ul>
    </div>

    <!-- Upcoming Courses -->
    <div class="tone-sky surface-bento rounded-3xl p-4 sm:p-5">
      <div class="mb-3 flex items-center justify-between gap-2">
        <div class="flex items-center gap-2.5">
          <ToneAvatarOrb icon="i-lucide-calendar-clock" tone="sky" size="sm" />
          <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
            {{ tr('Demnächst anstehend', 'Upcoming next') }}
          </h3>
        </div>
        <span
          class="lum-pill-tone tone-sky font-mono-num rounded-full px-2 py-0.5 text-xs font-bold"
        >
          {{ props.upcomingCourses.length }}
        </span>
      </div>
      <div v-if="props.upcomingCourses.length === 0" class="py-4 text-xs text-[var(--lum-muted)]">
        {{ tr('Keine anstehenden Kurse.', 'No upcoming courses.') }}
      </div>
      <ul v-else class="space-y-2">
        <li
          v-for="c in props.upcomingCourses.slice(0, 4)"
          :key="c.id"
          class="lum-subtile flex items-start justify-between gap-2 rounded-2xl p-2.5 text-xs"
        >
          <div class="min-w-0">
            <div class="font-mono-num text-[11px] font-semibold text-[var(--tone)]">
              {{ c.courseCode }}
            </div>
            <div class="truncate font-semibold text-[var(--lum-fg)]">{{ c.title }}</div>
            <div class="truncate text-[11px] text-[var(--lum-muted)]">
              {{ formatShortDate(c.firstStartDate) }} · {{ c.totalDays }}
              {{ tr('Tg.', 'd') }}
              <span v-if="c.lecturerName"> · {{ c.lecturerName }}</span>
            </div>
          </div>
          <span class="font-mono-num shrink-0 text-[11px] font-semibold text-[var(--lum-muted)]">
            {{ currencyOf(c) }}
          </span>
        </li>
      </ul>
    </div>

    <!-- Unbilled Completed Courses (Management Only) -->
    <div v-if="props.role === 'admin'" class="tone-yellow surface-bento rounded-3xl p-4 sm:p-5">
      <div class="mb-3 flex items-center justify-between gap-2">
        <div class="flex items-center gap-2.5">
          <ToneAvatarOrb icon="i-lucide-receipt" tone="yellow" size="sm" />
          <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
            {{ tr('Fertig, noch nicht berechnet', 'Completed & unbilled') }}
          </h3>
        </div>
        <span
          class="lum-pill-tone tone-yellow font-mono-num rounded-full px-2 py-0.5 text-xs font-bold"
        >
          {{ props.unbilledCompletedCourses?.length ?? 0 }}
        </span>
      </div>
      <div
        v-if="!props.unbilledCompletedCourses || props.unbilledCompletedCourses.length === 0"
        class="py-4 text-xs text-[var(--lum-muted)]"
      >
        {{ tr('Alle abgeschlossenen Kurse sind fakturiert.', 'All completed courses are billed.') }}
      </div>
      <ul v-else class="space-y-2">
        <li
          v-for="c in props.unbilledCompletedCourses.slice(0, 4)"
          :key="c.id"
          class="lum-subtile flex items-center justify-between gap-2 rounded-2xl p-2.5 text-xs"
        >
          <div class="min-w-0">
            <div class="font-mono-num text-[11px] font-semibold text-[var(--tone)]">
              {{ c.courseCode }}
            </div>
            <div class="truncate font-semibold text-[var(--lum-fg)]">{{ c.title }}</div>
            <div class="truncate text-[11px] text-[var(--lum-muted)]">{{ c.companyName }}</div>
          </div>
          <UButton
            size="xs"
            color="primary"
            variant="soft"
            class="min-h-8 shrink-0 rounded-full"
            :loading="props.busyCourseId === c.id"
            @click="emit('setBilling', c.id, 'invoiced')"
          >
            {{ tr('Gestellt', 'Mark billed') }}
          </UButton>
        </li>
      </ul>
    </div>
  </div>
</template>
