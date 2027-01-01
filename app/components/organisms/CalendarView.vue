<script setup lang="ts">
import type { LuminoviaTone } from '#shared/schemas/common'
import {
  addBerlinDays,
  countInclusiveDays,
  formatBerlinDate,
  formatDateBadge as sharedFormatDateBadge,
} from '#shared/utils/dates'
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'

export interface PersonalCalendarEvent {
  id: string
  userId: string
  title: string
  description: string
  startDate: string
  endDate: string
  startTime: string
  endTime: string
  tone: LuminoviaTone
  kind?: 'personal' | 'blackout'
  isBlackout?: boolean
  createdAt: string
  updatedAt: string
}

interface CalendarCourseEntry {
  course: CourseItem
  sessionLabel: string
  startTime: string
  endTime: string
}

type CombinedCellItem =
  | { kind: 'course'; key: string; entry: CalendarCourseEntry }
  | { kind: 'personal'; key: string; event: PersonalCalendarEvent }

const props = withDefaults(
  defineProps<{
    courses: CourseItem[]
    personalEvents?: PersonalCalendarEvent[]
    loading?: boolean
  }>(),
  {
    personalEvents: () => [],
    loading: false,
  },
)

const emit = defineEmits<{
  selectCourse: [course: CourseItem]
  createEventForDate: [ymd: string]
  editEvent: [event: PersonalCalendarEvent]
  deleteEvent: [event: PersonalCalendarEvent]
}>()

const { locale, t } = useLocale()

const viewMode = ref<'month' | 'week'>('month')
const selectedCompanyId = ref<string>('all')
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

const formatDateBadge = (ymd: string): { day: string; month: string } =>
  sharedFormatDateBadge(ymd, locale.value)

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

const activeCourses = computed(() => props.courses.filter((c) => c.status !== 'cancelled'))

const companyLegend = computed(() => {
  const seen = new Map<
    string,
    { id: string; code: string; name: string; tone: CourseItem['companyTone'] }
  >()
  for (const course of activeCourses.value) {
    if (!seen.has(course.companyId)) {
      seen.set(course.companyId, {
        id: course.companyId,
        code: course.companyCode,
        name: course.companyName,
        tone: course.companyTone,
      })
    }
  }
  return Array.from(seen.values())
})

watch(companyLegend, (list) => {
  if (selectedCompanyId.value !== 'all' && !list.some((c) => c.id === selectedCompanyId.value)) {
    selectedCompanyId.value = 'all'
  }
})

const filteredCourses = computed(() =>
  selectedCompanyId.value === 'all'
    ? activeCourses.value
    : activeCourses.value.filter((c) => c.companyId === selectedCompanyId.value),
)

const eventsByDate = computed(() => {
  const map = new Map<string, CalendarCourseEntry[]>()
  for (const course of filteredCourses.value) {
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

const personalByDate = computed(() => {
  const map = new Map<string, PersonalCalendarEvent[]>()
  for (const ev of props.personalEvents) {
    const days = Math.min(countInclusiveDays(ev.startDate, ev.endDate), 90)
    for (let i = 0; i < days; i++) {
      const ymd = addBerlinDays(ev.startDate, i)
      const list = map.get(ymd) ?? []
      list.push(ev)
      map.set(ymd, list)
    }
  }
  return map
})

const upcomingCourses = computed(() => {
  const today = todayBerlin.value
  return filteredCourses.value
    .filter((c) => c.lastEndDate && c.lastEndDate >= today)
    .slice()
    .sort((a, b) => a.firstStartDate.localeCompare(b.firstStartDate))
    .slice(0, 3)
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

function dayEntriesFor(ymd: string): CalendarCourseEntry[] {
  return eventsByDate.value.get(ymd) ?? []
}

function personalEventsFor(ymd: string): PersonalCalendarEvent[] {
  return personalByDate.value.get(ymd) ?? []
}

const combinedItemsByDay = computed(() => {
  const map = new Map<string, CombinedCellItem[]>()
  for (const cell of visibleCells.value) {
    const courses = (eventsByDate.value.get(cell.ymd) ?? []).map(
      (entry, idx): CombinedCellItem => ({
        kind: 'course',
        key: `c-${entry.course.id}-${idx}`,
        entry,
      }),
    )
    const personal = (personalByDate.value.get(cell.ymd) ?? []).map((event): CombinedCellItem => ({
      kind: 'personal',
      key: `p-${event.id}`,
      event,
    }))
    map.set(cell.ymd, [...courses, ...personal])
  }
  return map
})

function combinedItemsFor(ymd: string): CombinedCellItem[] {
  return combinedItemsByDay.value.get(ymd) ?? []
}

function dayTileClass(cell: { ymd: string; inMonth: boolean; isToday: boolean }): string[] {
  if (cell.isToday) {
    return [
      'border border-[var(--lum-primary)]/45 bg-[var(--lum-surface)] ring-2 ring-[var(--lum-brand)]/35 hover:border-[var(--lum-primary)]/60',
    ]
  }
  if (cell.inMonth) {
    return [
      'border border-[var(--lum-hairline)]/80 bg-[var(--lum-surface)] hover:border-[var(--lum-primary)]/45 hover:shadow-sm',
    ]
  }
  return ['border border-transparent bg-[var(--lum-surface-muted)]/45 opacity-65 hover:opacity-95']
}

const selectedDayEntries = computed<CalendarCourseEntry[]>(() => dayEntriesFor(selectedDate.value))
const selectedDayPersonal = computed<PersonalCalendarEvent[]>(() =>
  personalEventsFor(selectedDate.value),
)

function openDay(ymd: string) {
  selectedDate.value = ymd
  dayInspectorOpen.value = true
}

function handleOpenCourse(course: CourseItem) {
  dayInspectorOpen.value = false
  emit('selectCourse', course)
}

function handleAddPersonalOnSelectedDate() {
  dayInspectorOpen.value = false
  emit('createEventForDate', selectedDate.value)
}

function handleEditPersonalEvent(ev: PersonalCalendarEvent) {
  dayInspectorOpen.value = false
  emit('editEvent', ev)
}

function handleDeletePersonalEvent(ev: PersonalCalendarEvent) {
  dayInspectorOpen.value = false
  emit('deleteEvent', ev)
}
</script>

<template>
  <div class="space-y-5">
    <!-- Toolbar (<h2>{{ headerLabel }}</h2> MUST remain the first <h2>) -->
    <div class="lum-card flex flex-col gap-3 rounded-3xl p-4 sm:p-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-wrap items-center gap-2">
          <UButton
            color="neutral"
            variant="outline"
            size="sm"
            icon="i-lucide-chevron-left"
            class="rounded-full"
            :aria-label="t('common.back')"
            @click="shiftPeriod(-1)"
          />
          <UButton color="neutral" variant="soft" size="sm" class="rounded-full" @click="goToday">
            {{ t('calendar.today') }}
          </UButton>
          <UButton
            color="neutral"
            variant="outline"
            size="sm"
            icon="i-lucide-chevron-right"
            class="rounded-full"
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

        <div
          class="flex items-center gap-1 rounded-full border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] p-1"
        >
          <UButton
            size="xs"
            :color="viewMode === 'month' ? 'primary' : 'neutral'"
            :variant="viewMode === 'month' ? 'solid' : 'ghost'"
            class="rounded-full"
            @click="viewMode = 'month'"
          >
            {{ t('calendar.month') }}
          </UButton>
          <UButton
            size="xs"
            :color="viewMode === 'week' ? 'primary' : 'neutral'"
            :variant="viewMode === 'week' ? 'solid' : 'ghost'"
            class="rounded-full"
            @click="viewMode = 'week'"
          >
            {{ t('calendar.week') }}
          </UButton>
        </div>
      </div>

      <!-- Interactive company tone filter chips + personal events badge -->
      <div
        v-if="companyLegend.length > 0 || props.personalEvents.length > 0"
        class="flex flex-wrap items-center gap-2 border-t border-[var(--lum-hairline)]/70 pt-3"
      >
        <button
          v-if="companyLegend.length > 0"
          type="button"
          class="cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold transition-all"
          :class="
            selectedCompanyId === 'all'
              ? 'border-[var(--lum-primary)] bg-[var(--lum-accent)] text-[var(--lum-primary)] ring-2 ring-[var(--lum-primary)]/20'
              : 'border-[var(--lum-hairline)] bg-[var(--lum-surface)] text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
          "
          @click="selectedCompanyId = 'all'"
        >
          {{ t('common.all') }} ({{ activeCourses.length }})
        </button>

        <button
          v-for="comp in companyLegend"
          :key="comp.id"
          type="button"
          :class="[
            `tone-${comp.tone}`,
            selectedCompanyId === comp.id
              ? 'lum-pill-tone ring-2 ring-[var(--tone)]/35'
              : 'border-[var(--lum-hairline)] bg-[var(--lum-surface)] text-[var(--lum-muted)] hover:border-[var(--tone)]/50 hover:text-[var(--lum-fg)]',
          ]"
          class="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition-all"
          @click="selectedCompanyId = comp.id"
        >
          <span class="size-1.5 shrink-0 rounded-full bg-[var(--tone)]" aria-hidden="true" />
          <span class="font-mono-num shrink-0 opacity-80">{{ comp.code }}</span>
          <span class="truncate">{{ comp.name }}</span>
        </button>

        <span
          v-if="props.personalEvents.length > 0"
          class="tone-lilac lum-pill-tone ml-auto inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
        >
          <UIcon name="i-lucide-user" class="size-3.5" aria-hidden="true" />
          {{
            locale === 'en'
              ? `${props.personalEvents.length} personal`
              : `${props.personalEvents.length} eigene(r)`
          }}
        </span>
      </div>
    </div>

    <!-- Modern Rounded Bento Calendar Grid -->
    <div class="tone-slate surface-bento rounded-3xl p-2.5 sm:p-4">
      <div class="lum-scrollbar overflow-x-auto">
        <div :class="viewMode === 'week' ? 'min-w-[640px] space-y-2' : 'min-w-0 space-y-2'">
          <div class="grid grid-cols-7 gap-1 sm:gap-2">
            <div
              v-for="wd in weekdayLabels"
              :key="wd"
              class="rounded-full bg-[var(--lum-surface)]/75 py-1.5 text-center text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
            >
              {{ wd }}
            </div>
          </div>

          <div v-if="loading" class="grid grid-cols-7 gap-1 sm:gap-2">
            <div
              v-for="n in viewMode === 'month' ? 35 : 7"
              :key="n"
              class="rounded-2xl border border-[var(--lum-hairline)]/60 bg-[var(--lum-surface)]/80 p-1.5 sm:p-2"
              :class="viewMode === 'month' ? 'min-h-22 sm:min-h-28' : 'min-h-56 sm:min-h-72'"
            >
              <div class="shimmer-bar size-6 rounded-full" />
              <div class="shimmer-bar mt-2 h-5 w-full rounded-xl" />
            </div>
          </div>

          <div v-else class="grid grid-cols-7 gap-1 sm:gap-2">
            <button
              v-for="cell in visibleCells"
              :key="cell.ymd"
              type="button"
              class="flex w-full min-w-0 cursor-pointer flex-col items-stretch justify-start gap-1 rounded-2xl p-1 text-left transition-all duration-150 focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none sm:gap-1.5 sm:p-2"
              :class="[
                viewMode === 'month' ? 'min-h-22 sm:min-h-28' : 'min-h-56 sm:min-h-72',
                ...dayTileClass(cell),
              ]"
              :aria-label="`${cell.ymd} (${combinedItemsFor(cell.ymd).length})`"
              @click="openDay(cell.ymd)"
            >
              <div class="flex items-center justify-between gap-1">
                <span
                  class="font-mono-num grid size-6 place-items-center rounded-full text-xs font-bold sm:size-6.5"
                  :class="
                    cell.isToday
                      ? 'btn-brand-gradient text-white shadow-xs'
                      : cell.inMonth
                        ? 'text-[var(--lum-fg)]'
                        : 'text-[var(--lum-muted)]/70'
                  "
                >
                  {{ cell.day }}
                </span>
                <span
                  v-if="combinedItemsFor(cell.ymd).length > 0"
                  class="lum-pill-tone font-mono-num hidden rounded-full px-1.5 py-0.5 text-xs leading-none font-bold sm:inline-flex"
                >
                  {{ combinedItemsFor(cell.ymd).length }}
                </span>
              </div>

              <div class="min-w-0 space-y-1">
                <template v-if="viewMode === 'week'">
                  <template v-for="item in combinedItemsFor(cell.ymd).slice(0, 8)" :key="item.key">
                    <div
                      v-if="item.kind === 'course'"
                      :class="`tone-${item.entry.course.companyTone}`"
                      class="lum-event-pill space-y-1.5 rounded-2xl px-2.5 py-2 text-xs leading-tight"
                    >
                      <div class="flex flex-wrap items-center justify-between gap-x-1.5 gap-y-1">
                        <span
                          class="font-mono-num inline-flex items-center gap-1 text-xs font-semibold whitespace-nowrap opacity-85"
                        >
                          <span
                            class="size-1.5 shrink-0 rounded-full bg-[var(--tone)]"
                            aria-hidden="true"
                          />
                          {{ item.entry.startTime }} – {{ item.entry.endTime }}
                        </span>
                        <span
                          class="lum-pill-tone font-mono-num hidden rounded-full px-1.5 py-0.5 text-[9px] font-bold xl:inline-flex"
                        >
                          {{ item.entry.course.companyCode }}
                        </span>
                      </div>
                      <span class="line-clamp-2 block font-semibold">{{
                        item.entry.course.title
                      }}</span>
                    </div>

                    <div
                      v-else
                      :class="
                        item.event.kind === 'blackout' || item.event.isBlackout
                          ? 'tone-peach'
                          : `tone-${item.event.tone}`
                      "
                      class="lum-event-pill space-y-1 rounded-2xl border-dashed px-2.5 py-2 text-xs leading-tight hover:brightness-97"
                      @click.stop="emit('editEvent', item.event)"
                    >
                      <div class="flex items-center justify-between gap-1">
                        <span
                          class="font-mono-num inline-flex items-center gap-1 text-xs font-semibold opacity-90"
                        >
                          <UIcon
                            :name="
                              item.event.kind === 'blackout' || item.event.isBlackout
                                ? 'i-lucide-ban'
                                : 'i-lucide-user'
                            "
                            class="size-3 shrink-0"
                            aria-hidden="true"
                          />
                          {{ item.event.startTime }} – {{ item.event.endTime }}
                        </span>
                      </div>
                      <span class="line-clamp-2 block font-semibold">{{ item.event.title }}</span>
                    </div>
                  </template>
                </template>

                <template v-else>
                  <template v-for="item in combinedItemsFor(cell.ymd).slice(0, 2)" :key="item.key">
                    <div
                      v-if="item.kind === 'course'"
                      :class="`tone-${item.entry.course.companyTone}`"
                      class="lum-event-pill flex items-center gap-1 rounded-full px-1.5 py-0.5 text-xs leading-tight font-semibold sm:gap-1.5 sm:px-2"
                    >
                      <span
                        class="size-1.5 shrink-0 rounded-full bg-[var(--tone)]"
                        aria-hidden="true"
                      />
                      <span class="truncate">{{ item.entry.course.title }}</span>
                    </div>
                    <div
                      v-else
                      :class="
                        item.event.kind === 'blackout' || item.event.isBlackout
                          ? 'tone-peach'
                          : `tone-${item.event.tone}`
                      "
                      class="lum-event-pill flex items-center gap-1 rounded-full border-dashed px-1.5 py-0.5 text-xs leading-tight font-semibold sm:px-2"
                      @click.stop="emit('editEvent', item.event)"
                    >
                      <UIcon
                        :name="
                          item.event.kind === 'blackout' || item.event.isBlackout
                            ? 'i-lucide-ban'
                            : 'i-lucide-user'
                        "
                        class="size-3 shrink-0"
                        aria-hidden="true"
                      />
                      <span class="truncate">{{ item.event.title }}</span>
                    </div>
                  </template>
                  <div
                    v-if="combinedItemsFor(cell.ymd).length > 2"
                    class="font-mono-num px-1 text-xs font-semibold text-[var(--lum-muted)] sm:px-1.5"
                  >
                    +{{ combinedItemsFor(cell.ymd).length - 2 }}
                  </div>
                </template>
              </div>
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Upcoming Scheduled Sessions Bento Strip (after grid so h2 order is preserved) -->
    <section v-if="!loading && upcomingCourses.length > 0" class="space-y-3">
      <h3 class="font-display text-base font-bold text-[var(--lum-fg)]">
        {{
          locale === 'en' ? 'Upcoming scheduled sessions' : 'Nächste geplante Termine im Kalender'
        }}
      </h3>
      <div class="grid grid-cols-1 gap-3.5 @2xl:grid-cols-2 @5xl:grid-cols-3">
        <button
          v-for="course in upcomingCourses"
          :key="course.id"
          type="button"
          :class="`tone-${course.companyTone}`"
          class="surface-tile surface-tile-interactive group flex h-full w-full cursor-pointer items-center gap-3.5 rounded-3xl p-4 text-left focus-visible:ring-3 focus-visible:ring-[var(--lum-primary)]/35 focus-visible:outline-none"
          @click="emit('selectCourse', course)"
        >
          <div
            class="lum-orb flex size-13 shrink-0 flex-col items-center justify-center rounded-2xl leading-none"
            aria-hidden="true"
          >
            <span class="font-mono-num text-base font-bold">
              {{ formatDateBadge(course.firstStartDate).day }}
            </span>
            <span class="mt-0.5 text-xs font-semibold tracking-wider">
              {{ formatDateBadge(course.firstStartDate).month }}
            </span>
          </div>

          <div class="min-w-0 flex-1 space-y-1.5">
            <div class="flex flex-wrap items-center gap-1.5">
              <CompanyToneBadge
                :name="course.companyName"
                :code="course.companyCode"
                :tone="course.companyTone"
              />
            </div>
            <div
              class="font-display truncate text-sm font-bold text-[var(--lum-fg)] transition-colors group-hover:text-[var(--lum-primary)]"
            >
              {{ course.title }}
            </div>
            <div class="flex flex-wrap items-center gap-2 text-xs text-[var(--lum-muted)]">
              <span class="font-mono-num font-medium">{{ course.courseCode }}</span>
              <span
                class="lum-pill-tone font-mono-num inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold"
              >
                {{ t('courses.daysCount', { count: course.totalDays }) }}
              </span>
            </div>
          </div>
        </button>
      </div>
    </section>

    <!-- Day Inspector Slideover -->
    <USlideover
      v-model:open="dayInspectorOpen"
      :title="t('calendar.dayCoursesTitle', { date: selectedDate })"
      :description="
        locale === 'en'
          ? `${selectedDayEntries.length} course(s) · ${selectedDayPersonal.length} personal event(s)`
          : `${selectedDayEntries.length} Kurs-Termin(e) · ${selectedDayPersonal.length} eigene(r) Termin(e)`
      "
    >
      <template #body>
        <div class="space-y-4">
          <div class="flex justify-end">
            <UButton
              color="primary"
              variant="soft"
              size="xs"
              icon="i-lucide-calendar-plus"
              class="rounded-full"
              @click="handleAddPersonalOnSelectedDate"
            >
              {{ locale === 'en' ? `+ Event on ${selectedDate}` : `+ Termin am ${selectedDate}` }}
            </UButton>
          </div>

          <div
            v-if="selectedDayEntries.length === 0 && selectedDayPersonal.length === 0"
            class="py-6"
          >
            <EmptyStateCard
              icon="i-lucide-calendar"
              :title="t('calendar.noDayCourses')"
              tone="slate"
            />
          </div>

          <!-- Personal Calendar Events Section -->
          <div v-if="selectedDayPersonal.length > 0" class="space-y-2.5">
            <div class="text-xs font-bold tracking-wider text-[var(--lum-muted)] uppercase">
              {{ locale === 'en' ? 'Personal Events' : 'Eigene Termine' }}
            </div>
            <div
              v-for="ev in selectedDayPersonal"
              :key="ev.id"
              :class="ev.kind === 'blackout' || ev.isBlackout ? 'tone-peach' : `tone-${ev.tone}`"
              class="surface-tile space-y-2.5 rounded-2xl p-4"
            >
              <div class="flex items-start justify-between gap-2">
                <div class="flex min-w-0 items-center gap-2">
                  <ToneAvatarOrb
                    :icon="
                      ev.kind === 'blackout' || ev.isBlackout ? 'i-lucide-ban' : 'i-lucide-user'
                    "
                    :tone="ev.kind === 'blackout' || ev.isBlackout ? 'peach' : ev.tone"
                    size="sm"
                  />
                  <div class="min-w-0">
                    <h3 class="font-display truncate text-sm font-bold text-[var(--lum-fg)]">
                      {{ ev.title }}
                    </h3>
                    <div class="font-mono-num text-xs text-[var(--lum-muted)]">
                      {{ ev.startTime }} – {{ ev.endTime }}
                      <template v-if="ev.startDate !== ev.endDate">
                        · {{ ev.startDate }} → {{ ev.endDate }}
                      </template>
                    </div>
                  </div>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                  <UButton
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    icon="i-lucide-pencil"
                    class="rounded-full"
                    :aria-label="t('common.edit')"
                    @click="handleEditPersonalEvent(ev)"
                  />
                  <UButton
                    color="error"
                    variant="ghost"
                    size="xs"
                    icon="i-lucide-trash-2"
                    class="rounded-full"
                    :aria-label="t('common.delete')"
                    @click="handleDeletePersonalEvent(ev)"
                  />
                </div>
              </div>
              <p
                v-if="ev.description"
                class="lum-subtile rounded-xl px-3 py-2 text-xs whitespace-pre-line text-[var(--lum-fg)]"
              >
                {{ ev.description }}
              </p>
            </div>
          </div>

          <!-- Scheduled Courses Section -->
          <div v-if="selectedDayEntries.length > 0" class="space-y-3">
            <div
              v-if="selectedDayPersonal.length > 0"
              class="text-xs font-bold tracking-wider text-[var(--lum-muted)] uppercase"
            >
              {{ locale === 'en' ? 'Courses' : 'Kurse' }}
            </div>
            <div
              v-for="(entry, idx) in selectedDayEntries"
              :key="`${entry.course.id}-${idx}`"
              :class="`tone-${entry.course.companyTone}`"
              class="surface-tile space-y-3 rounded-2xl p-4"
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex min-w-0 items-center gap-2">
                  <ToneAvatarOrb
                    :code="entry.course.companyCode"
                    :tone="entry.course.companyTone"
                    size="sm"
                  />
                  <span
                    class="lum-subtile font-mono-num rounded-full px-2.5 py-0.5 text-xs font-semibold text-[var(--lum-muted)]"
                  >
                    {{ entry.course.courseCode }}
                  </span>
                </div>
                <CourseStatusBadge :status="entry.course.status" />
              </div>

              <div class="space-y-1.5">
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
                class="lum-subtile flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs text-[var(--lum-muted)]"
              >
                <span class="font-mono-num flex items-center gap-1.5">
                  <UIcon name="i-lucide-clock" class="size-3.5 shrink-0" aria-hidden="true" />
                  {{ entry.startTime }} – {{ entry.endTime }}
                  <template v-if="entry.sessionLabel"> · {{ entry.sessionLabel }}</template>
                </span>
                <UButton
                  color="primary"
                  variant="soft"
                  size="xs"
                  icon="i-lucide-chevron-right"
                  class="rounded-full"
                  @click="handleOpenCourse(entry.course)"
                >
                  {{ t('calendar.openCourse') }}
                </UButton>
              </div>
            </div>
          </div>
        </div>
      </template>

      <template #footer>
        <div class="flex w-full justify-end">
          <UButton
            color="neutral"
            variant="outline"
            class="rounded-full"
            @click="dayInspectorOpen = false"
          >
            {{ t('common.close') }}
          </UButton>
        </div>
      </template>
    </USlideover>
  </div>
</template>
