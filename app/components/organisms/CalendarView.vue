<script setup lang="ts">
import { addBerlinDays, countInclusiveDays, formatBerlinDate } from '#shared/utils/dates'
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'

interface CalendarEventEntry {
  course: CourseItem
  sessionLabel: string
  startTime: string
  endTime: string
}

const props = withDefaults(
  defineProps<{
    courses: CourseItem[]
    loading?: boolean
  }>(),
  {
    loading: false,
  },
)

const emit = defineEmits<{
  selectCourse: [course: CourseItem]
}>()

const { locale, t } = useLocale()

const viewMode = ref<'month' | 'week'>('month')
const todayBerlin = computed(() => formatBerlinDate())
const anchorDate = ref(formatBerlinDate())
const dayInspectorOpen = ref(false)
const selectedDate = ref(formatBerlinDate())

function parseYmd(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y || 2027, (m || 1) - 1, d || 1))
}

function formatYmd(date: Date): string {
  const y = date.getUTCFullYear()
  const m = String(date.getUTCMonth() + 1).padStart(2, '0')
  const d = String(date.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function startOfIsoWeek(ymd: string): string {
  const d = parseYmd(ymd)
  const day = d.getUTCDay()
  const diff = day === 0 ? -6 : 1 - day
  d.setUTCDate(d.getUTCDate() + diff)
  return formatYmd(d)
}

function shiftPeriod(direction: -1 | 1) {
  if (viewMode.value === 'week') {
    anchorDate.value = addBerlinDays(anchorDate.value, direction * 7)
    return
  }
  const d = parseYmd(anchorDate.value)
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() + direction)
  anchorDate.value = formatYmd(d)
}

function goToday() {
  anchorDate.value = todayBerlin.value
}

const headerLabel = computed(() => {
  const intlLocale = locale.value === 'en' ? 'en-US' : 'de-DE'
  if (viewMode.value === 'week') {
    const start = startOfIsoWeek(anchorDate.value)
    const end = addBerlinDays(start, 6)
    return `${start} – ${end}`
  }
  return new Intl.DateTimeFormat(intlLocale, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(parseYmd(anchorDate.value))
})

const weekdayLabels = computed(() =>
  locale.value === 'en'
    ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
    : ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'],
)

const eventsByDate = computed(() => {
  const map = new Map<string, CalendarEventEntry[]>()
  for (const course of props.courses) {
    if (course.status === 'cancelled') continue
    for (const s of course.sessions) {
      const days = Math.min(countInclusiveDays(s.startDate, s.endDate), 90)
      for (let i = 0; i < days; i++) {
        const ymd = addBerlinDays(s.startDate, i)
        const existing = map.get(ymd) ?? []
        if (
          !existing.some((item) => item.course.id === course.id && item.startTime === s.startTime)
        ) {
          existing.push({
            course,
            sessionLabel: s.label,
            startTime: s.startTime,
            endTime: s.endTime,
          })
          map.set(ymd, existing)
        }
      }
    }
  }
  return map
})

const monthCells = computed(() => {
  const anchor = parseYmd(anchorDate.value)
  const monthIndex = anchor.getUTCMonth()
  const firstOfMonth = formatYmd(new Date(Date.UTC(anchor.getUTCFullYear(), monthIndex, 1)))
  const gridStart = startOfIsoWeek(firstOfMonth)
  const cells: Array<{ ymd: string; day: number; inMonth: boolean; isToday: boolean }> = []
  for (let i = 0; i < 42; i++) {
    const ymd = addBerlinDays(gridStart, i)
    const dt = parseYmd(ymd)
    cells.push({
      ymd,
      day: dt.getUTCDate(),
      inMonth: dt.getUTCMonth() === monthIndex,
      isToday: ymd === todayBerlin.value,
    })
  }
  return cells
})

const weekCells = computed(() => {
  const gridStart = startOfIsoWeek(anchorDate.value)
  const cells: Array<{ ymd: string; day: number; inMonth: boolean; isToday: boolean }> = []
  for (let i = 0; i < 7; i++) {
    const ymd = addBerlinDays(gridStart, i)
    const dt = parseYmd(ymd)
    cells.push({
      ymd,
      day: dt.getUTCDate(),
      inMonth: true,
      isToday: ymd === todayBerlin.value,
    })
  }
  return cells
})

const visibleCells = computed(() =>
  viewMode.value === 'month' ? monthCells.value : weekCells.value,
)

const selectedDayEntries = computed<CalendarEventEntry[]>(() => {
  return eventsByDate.value.get(selectedDate.value) ?? []
})

function openDay(ymd: string) {
  selectedDate.value = ymd
  dayInspectorOpen.value = true
}

function handleOpenCourse(course: CourseItem) {
  dayInspectorOpen.value = false
  emit('selectCourse', course)
}
</script>

<template>
  <div class="space-y-4">
    <!-- Toolbar -->
    <div class="lum-card flex flex-wrap items-center justify-between gap-3 p-3 sm:p-4">
      <div class="flex items-center gap-2">
        <UButton
          color="neutral"
          variant="outline"
          size="sm"
          icon="i-lucide-chevron-left"
          :aria-label="t('common.back')"
          @click="shiftPeriod(-1)"
        />
        <UButton color="neutral" variant="soft" size="sm" @click="goToday">
          {{ t('calendar.today') }}
        </UButton>
        <UButton
          color="neutral"
          variant="outline"
          size="sm"
          icon="i-lucide-chevron-right"
          :aria-label="t('common.next')"
          @click="shiftPeriod(1)"
        />
        <h2
          class="font-display ml-2 text-base font-bold text-[var(--lum-fg)] sm:text-lg"
          :class="viewMode === 'week' ? 'font-mono-num text-sm sm:text-base' : ''"
        >
          {{ headerLabel }}
        </h2>
      </div>

      <div class="flex items-center gap-1 rounded-xl bg-[var(--lum-surface-muted)] p-1">
        <UButton
          size="xs"
          :color="viewMode === 'month' ? 'primary' : 'neutral'"
          :variant="viewMode === 'month' ? 'solid' : 'ghost'"
          @click="viewMode = 'month'"
        >
          {{ t('calendar.month') }}
        </UButton>
        <UButton
          size="xs"
          :color="viewMode === 'week' ? 'primary' : 'neutral'"
          :variant="viewMode === 'week' ? 'solid' : 'ghost'"
          @click="viewMode = 'week'"
        >
          {{ t('calendar.week') }}
        </UButton>
      </div>
    </div>

    <!-- Calendar Grid -->
    <div class="lum-card overflow-hidden">
      <div
        class="grid grid-cols-7 border-b border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)]"
      >
        <div
          v-for="wd in weekdayLabels"
          :key="wd"
          class="px-2 py-2.5 text-center text-[11px] font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
        >
          {{ wd }}
        </div>
      </div>

      <div v-if="loading" class="grid grid-cols-7 gap-px bg-[var(--lum-hairline)]">
        <div
          v-for="n in viewMode === 'month' ? 35 : 7"
          :key="n"
          class="bg-[var(--lum-surface)] p-2"
          :class="viewMode === 'month' ? 'min-h-24' : 'min-h-56'"
        >
          <div class="shimmer-bar h-4 w-6 rounded" />
          <div class="shimmer-bar mt-2 h-5 w-full rounded" />
        </div>
      </div>

      <div v-else class="grid grid-cols-7 gap-px bg-[var(--lum-hairline)]">
        <button
          v-for="cell in visibleCells"
          :key="cell.ymd"
          type="button"
          class="flex w-full cursor-pointer flex-col items-stretch justify-start gap-1 p-1.5 text-left transition-colors hover:bg-[var(--lum-accent)]/35 focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none sm:p-2"
          :class="[
            viewMode === 'month' ? 'min-h-22 sm:min-h-28' : 'min-h-48 sm:min-h-64',
            cell.inMonth ? 'bg-[var(--lum-surface)]' : 'bg-[var(--lum-surface-muted)]/60',
          ]"
          :aria-label="`${cell.ymd} (${(eventsByDate.get(cell.ymd) ?? []).length})`"
          @click="openDay(cell.ymd)"
        >
          <div class="flex items-center justify-between">
            <span
              class="font-mono-num grid size-6 place-items-center rounded-full text-xs font-semibold"
              :class="
                cell.isToday
                  ? 'bg-[var(--lum-primary)] text-[var(--lum-primary-fg)]'
                  : cell.inMonth
                    ? 'text-[var(--lum-fg)]'
                    : 'text-[var(--lum-muted)]/70'
              "
            >
              {{ cell.day }}
            </span>
            <span
              v-if="(eventsByDate.get(cell.ymd) ?? []).length > 0"
              class="font-mono-num hidden text-[10px] font-semibold text-[var(--lum-muted)] sm:inline"
            >
              {{ (eventsByDate.get(cell.ymd) ?? []).length }}
            </span>
          </div>

          <div class="space-y-1">
            <div
              v-for="(entry, eIdx) in (eventsByDate.get(cell.ymd) ?? []).slice(
                0,
                viewMode === 'month' ? 2 : 8,
              )"
              :key="`${entry.course.id}-${eIdx}`"
              :class="`tone-${entry.course.companyTone}`"
              class="lum-event-pill truncate rounded-md px-1.5 py-0.5 text-[10px] leading-tight font-semibold sm:text-[11px]"
            >
              <span v-if="viewMode === 'week'" class="font-mono-num mr-1 opacity-75">
                {{ entry.startTime }}
              </span>
              <span>{{ entry.course.title }}</span>
            </div>
            <div
              v-if="viewMode === 'month' && (eventsByDate.get(cell.ymd) ?? []).length > 2"
              class="font-mono-num px-1 text-[10px] font-semibold text-[var(--lum-muted)]"
            >
              +{{ (eventsByDate.get(cell.ymd) ?? []).length - 2 }}
            </div>
          </div>
        </button>
      </div>
    </div>

    <!-- Day Inspector Slideover -->
    <USlideover
      v-model:open="dayInspectorOpen"
      :title="t('calendar.dayCoursesTitle', { date: selectedDate })"
      :description="
        locale === 'en'
          ? `${selectedDayEntries.length} course session(s)`
          : `${selectedDayEntries.length} Kurs-Termin(e)`
      "
    >
      <template #body>
        <div v-if="selectedDayEntries.length === 0" class="py-8">
          <EmptyStateCard
            icon="i-lucide-calendar"
            :title="t('calendar.noDayCourses')"
            tone="slate"
          />
        </div>

        <div v-else class="space-y-3">
          <div
            v-for="(entry, idx) in selectedDayEntries"
            :key="`${entry.course.id}-${idx}`"
            :class="`tone-${entry.course.companyTone}`"
            class="lum-card space-y-3 border-l-[3px] border-l-[var(--tone)] p-4"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="font-mono-num text-xs font-semibold text-[var(--lum-muted)]">
                {{ entry.course.courseCode }}
              </span>
              <CourseStatusBadge :status="entry.course.status" />
            </div>

            <div class="space-y-1">
              <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
                {{ entry.course.title }}
              </h3>
              <CompanyToneBadge
                :name="entry.course.companyName"
                :code="entry.course.companyCode"
                :tone="entry.course.companyTone"
              />
            </div>

            <div
              class="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--lum-muted)]"
            >
              <span class="font-mono-num flex items-center gap-1">
                <UIcon name="i-lucide-clock" class="size-3.5" />
                {{ entry.startTime }} – {{ entry.endTime }}
                <template v-if="entry.sessionLabel"> · {{ entry.sessionLabel }}</template>
              </span>
              <UButton
                color="primary"
                variant="soft"
                size="xs"
                icon="i-lucide-chevron-right"
                @click="handleOpenCourse(entry.course)"
              >
                {{ t('calendar.openCourse') }}
              </UButton>
            </div>
          </div>
        </div>
      </template>

      <template #footer>
        <div class="flex w-full justify-end">
          <UButton color="neutral" variant="outline" @click="dayInspectorOpen = false">
            {{ t('common.close') }}
          </UButton>
        </div>
      </template>
    </USlideover>
  </div>
</template>
