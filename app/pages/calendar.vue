<script setup lang="ts">
import { formatBerlinDate } from '#shared/utils/dates'
import type { PersonalCalendarEvent } from '~/components/organisms/CalendarView.vue'
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'
import { formatApiError } from '~/utils/error'

const { locale, t } = useLocale()
const { user, isManagement, isLecturer, isDualLecturer } = useAuthSession()
const toast = useToast()

const calendarScope = ref<'all' | 'mine'>('all')
const courses = ref<CourseItem[]>([])
const personalEvents = ref<PersonalCalendarEvent[]>([])
const loading = ref(true)
const selectedCourse = ref<CourseItem | null>(null)
const detailOpen = ref(false)

// Personal Event Create / Edit / Delete state
const eventModalOpen = ref(false)
const editingEventId = ref<string | null>(null)
const savingEvent = ref(false)
const deleteConfirmOpen = ref(false)
const eventToDelete = ref<PersonalCalendarEvent | null>(null)
const deletingEvent = ref(false)

const eventForm = reactive({
  title: '',
  startDate: formatBerlinDate(),
  endDate: formatBerlinDate(),
  startTime: '09:00',
  endTime: '10:30',
  description: '',
  kind: 'personal' as 'personal' | 'blackout',
})

const icsPopoverOpen = ref(false)
const { rotatingIcs, icsFeedUrl, ensureIcsToken, rotateIcsToken, copyIcsUrl } = useIcsFeed()

async function loadCalendarData() {
  loading.value = true
  try {
    const courseQuery = !isManagement.value && isLecturer.value ? { scope: 'mine' } : undefined
    const [courseRes, eventsRes] = await Promise.all([
      $fetch<CourseItem[]>('/api/courses', { query: courseQuery }).catch(() => []),
      $fetch<PersonalCalendarEvent[]>('/api/calendar/events').catch(() => []),
    ])
    courses.value = Array.isArray(courseRes) ? courseRes : []
    personalEvents.value = Array.isArray(eventsRes) ? eventsRes : []
  } catch {
    courses.value = []
    personalEvents.value = []
  } finally {
    loading.value = false
  }
}

onMounted(loadCalendarData)

const scopedCourses = computed(() => {
  const nonArchived = courses.value.filter((c) => !c.archivedAt)
  const base =
    !isManagement.value && isLecturer.value
      ? nonArchived.filter((c) => c.status !== 'draft')
      : nonArchived
  if (isManagement.value && calendarScope.value === 'mine') {
    return base.filter(
      (c) =>
        (c.lecturerId && c.lecturerId === user.value?.id) ||
        c.sessions.some((s) => s.lecturerId && s.lecturerId === user.value?.id),
    )
  }
  return base
})

const activeCourses = computed(() => scopedCourses.value.filter((c) => c.status !== 'cancelled'))

const totalScheduledDays = computed(() =>
  activeCourses.value.reduce((acc, c) => acc + (c.totalDays || 0), 0),
)

const nextCourse = computed(() => {
  const today = formatBerlinDate()
  return (
    activeCourses.value
      .filter((c) => c.firstStartDate && c.firstStartDate >= today)
      .slice()
      .sort((a, b) => a.firstStartDate.localeCompare(b.firstStartDate))[0] ?? null
  )
})

function openCourse(course: CourseItem) {
  selectedCourse.value = course
  detailOpen.value = true
}

function handleCourseUpdated(updated: CourseItem) {
  selectedCourse.value = updated
  const idx = courses.value.findIndex((c) => c.id === updated.id)
  if (idx >= 0) courses.value[idx] = updated
  else courses.value = [updated, ...courses.value]
  clearGlobalSearchCache()
}

function handleCourseDeleted(id: string) {
  courses.value = courses.value.filter((c) => c.id !== id)
  clearGlobalSearchCache()
}

function handleRequestChangeFromDetail(payload: {
  courseId: string
  lecturerId: string | null
  requestType: 'remove_lecturer' | 'cancel_course' | 'update_course'
}) {
  detailOpen.value = false
  navigateTo({
    path: '/courses',
    query: {
      requestChangeCourseId: payload.courseId,
      requestType: payload.requestType,
    },
  })
}

function handleEdit() {
  const courseId = selectedCourse.value?.id
  detailOpen.value = false
  navigateTo(courseId ? { path: '/courses', query: { edit: courseId } } : '/courses')
}

function openCreatePersonalEvent(defaultDate?: string) {
  const ymd = defaultDate || formatBerlinDate()
  editingEventId.value = null
  eventForm.title = ''
  eventForm.startDate = ymd
  eventForm.endDate = ymd
  eventForm.startTime = '09:00'
  eventForm.endTime = '10:30'
  eventForm.description = ''
  eventForm.kind = 'personal'
  eventModalOpen.value = true
}

function openEditPersonalEvent(ev: PersonalCalendarEvent) {
  editingEventId.value = ev.id
  eventForm.title = ev.title
  eventForm.startDate = ev.startDate
  eventForm.endDate = ev.endDate
  eventForm.startTime = ev.startTime
  eventForm.endTime = ev.endTime
  eventForm.description = ev.description ?? ''
  eventForm.kind = ev.kind === 'blackout' || ev.isBlackout ? 'blackout' : 'personal'
  eventModalOpen.value = true
}

function promptDeletePersonalEvent(ev: PersonalCalendarEvent) {
  eventToDelete.value = ev
  eventModalOpen.value = false
  deleteConfirmOpen.value = true
}

function promptDeleteFromModal() {
  if (!editingEventId.value) return
  const target = personalEvents.value.find((e) => e.id === editingEventId.value)
  if (!target) return
  promptDeletePersonalEvent(target)
}

watch(
  () => eventForm.startDate,
  (nextStart) => {
    if (eventForm.endDate < nextStart) {
      eventForm.endDate = nextStart
    }
  },
)

async function savePersonalEvent() {
  if (!eventForm.title.trim()) {
    toast.add({
      color: 'error',
      title: locale.value === 'en' ? 'Please enter a title.' : 'Bitte einen Titel eingeben.',
    })
    return
  }
  if (eventForm.endDate < eventForm.startDate) {
    toast.add({
      color: 'error',
      title:
        locale.value === 'en'
          ? 'End date must be on or after start date.'
          : 'Enddatum darf nicht vor dem Startdatum liegen.',
    })
    return
  }

  savingEvent.value = true
  try {
    const payload = {
      title: eventForm.title.trim(),
      startDate: eventForm.startDate,
      endDate: eventForm.endDate,
      startTime: eventForm.startTime || '09:00',
      endTime: eventForm.endTime || '10:00',
      description: eventForm.description.trim(),
      kind: eventForm.kind,
    }
    if (editingEventId.value) {
      const updated = await $fetch<PersonalCalendarEvent>(
        `/api/calendar/events/${editingEventId.value}`,
        {
          method: 'PUT',
          body: payload,
        },
      )
      const idx = personalEvents.value.findIndex((e) => e.id === editingEventId.value)
      if (idx >= 0 && updated?.id) personalEvents.value[idx] = updated
      else if (!updated?.id) await loadCalendarData()
      toast.add({
        color: 'success',
        title: locale.value === 'en' ? 'Personal event updated.' : 'Eigener Termin aktualisiert.',
      })
    } else {
      const created = await $fetch<PersonalCalendarEvent>('/api/calendar/events', {
        method: 'POST',
        body: payload,
      })
      if (created?.id) personalEvents.value = [...personalEvents.value, created]
      else await loadCalendarData()
      toast.add({
        color: 'success',
        title: locale.value === 'en' ? 'Personal event saved.' : 'Eigener Termin gespeichert.',
      })
    }
    eventModalOpen.value = false
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    savingEvent.value = false
  }
}

async function confirmDeletePersonalEvent() {
  if (!eventToDelete.value) return
  const targetId = eventToDelete.value.id
  deletingEvent.value = true
  try {
    await $fetch(`/api/calendar/events/${targetId}`, {
      method: 'DELETE',
    })
    personalEvents.value = personalEvents.value.filter((e) => e.id !== targetId)
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Personal event deleted.' : 'Eigener Termin gelöscht.',
    })
    deleteConfirmOpen.value = false
    eventToDelete.value = null
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    deletingEvent.value = false
  }
}
</script>

<template>
  <div class="space-y-6">
    <PageHeroBanner
      :eyebrow="t('calendar.eyebrow')"
      :title="t('calendar.title')"
      :subtitle="t('calendar.subtitle')"
      tone="sky"
    >
      <template #actions>
        <UPopover
          v-model:open="icsPopoverOpen"
          :content="{ align: 'end', sideOffset: 8 }"
          :ui="{
            content: 'lum-glass-popover z-[60] w-[min(20rem,calc(100vw-1.5rem))] rounded-2xl p-3.5',
          }"
          @update:open="(val) => val && ensureIcsToken()"
        >
          <UButton color="neutral" variant="outline" icon="i-lucide-rss" class="rounded-full">
            {{ t('calendar.icsExport') }}
          </UButton>
          <template #content>
            <div class="space-y-2.5 text-xs text-[var(--lum-fg)]">
              <div class="font-semibold">
                {{
                  locale === 'en'
                    ? 'Read-only calendar subscription (.ics)'
                    : 'Schreibgeschütztes Kalender-Abo (.ics)'
                }}
              </div>
              <p class="text-xs text-[var(--lum-muted)]">
                {{
                  locale === 'en'
                    ? 'Paste into Google, Apple, or Outlook Calendar for live updates.'
                    : 'In Google-, Apple- oder Outlook-Kalender als Abo einbinden.'
                }}
              </p>
              <UInput
                :model-value="icsFeedUrl"
                readonly
                size="xs"
                :aria-label="locale === 'en' ? 'ICS subscription URL' : 'ICS-Abo-URL'"
                class="font-mono-num w-full"
                :placeholder="rotatingIcs ? '…' : ''"
              />
              <div class="flex flex-wrap items-center gap-1.5">
                <UButton
                  size="xs"
                  color="primary"
                  variant="soft"
                  icon="i-lucide-copy"
                  :disabled="!icsFeedUrl"
                  @click="copyIcsUrl"
                >
                  {{ locale === 'en' ? 'Copy URL' : 'URL kopieren' }}
                </UButton>
                <UButton
                  size="xs"
                  color="neutral"
                  variant="outline"
                  icon="i-lucide-refresh-cw"
                  :loading="rotatingIcs"
                  @click="rotateIcsToken()"
                >
                  {{ locale === 'en' ? 'Rotate' : 'Erneuern' }}
                </UButton>
                <UButton
                  to="/api/calendar/ics"
                  external
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  icon="i-lucide-download"
                >
                  .ics
                </UButton>
              </div>
            </div>
          </template>
        </UPopover>
        <UButton
          class="btn-brand-gradient rounded-full px-4"
          icon="i-lucide-calendar-plus"
          @click="openCreatePersonalEvent()"
        >
          {{ locale === 'en' ? '+ Personal Event' : '+ Eigener Termin' }}
        </UButton>
      </template>
    </PageHeroBanner>

    <InfoDisclosureStrip
      icon="i-lucide-calendar-check-2"
      :title="
        locale === 'en'
          ? 'Calendar views, blackout periods & .ics subscription'
          : 'Kalenderansichten, Sperrzeiten & .ics-Abo'
      "
      :summary="
        locale === 'en'
          ? 'Month/week grid, conflict blocking & live Apple/Google/Outlook feed'
          : 'Monats-/Wochenansicht, Konfliktprüfung & Live-Abo für Apple/Google/Outlook'
      "
      :items="[
        {
          icon: 'i-lucide-calendar-days',
          label: locale === 'en' ? 'Course & Day Inspector' : 'Kurs- & Tagesansicht',
          text:
            locale === 'en'
              ? 'Click any day to inspect all scheduled courses and open full course details directly.'
              : 'Klicke auf einen Tag, um alle zugeordneten Kurse einzusehen und direkt zu öffnen.',
        },
        {
          icon: 'i-lucide-ban',
          label: locale === 'en' ? 'Blackout Periods' : 'Persönliche Sperrzeiten',
          text:
            locale === 'en'
              ? 'Mark vacation or unavailable dates as blackout entries to prevent double-booking.'
              : 'Urlaub oder blockierte Zeiten als Sperrzeit markieren, um Doppelbuchungen zu verhindern.',
        },
        {
          icon: 'i-lucide-rss',
          label: locale === 'en' ? 'Read-only .ics Feed' : 'Schreibgeschütztes .ics-Abo',
          text:
            locale === 'en'
              ? 'Subscribe once using your private token URL; rotate the token anytime if needed.'
              : 'Einmalig per privater Token-URL abonnieren und bei Bedarf jederzeit rotieren.',
        },
      ]"
    />

    <!-- Management Scope Segmented Glass Tabs (NO <h2> here so CalendarView h2 stays first) -->
    <div
      v-if="isManagement && isDualLecturer"
      class="lum-glass-panel inline-flex flex-wrap items-center gap-1.5 rounded-full p-1.5"
    >
      <button
        type="button"
        class="inline-flex cursor-pointer items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition-all"
        :class="
          calendarScope === 'all'
            ? 'btn-brand-gradient text-white shadow-xs'
            : 'text-[var(--lum-muted)] hover:bg-[var(--lum-surface-muted)] hover:text-[var(--lum-fg)]'
        "
        @click="calendarScope = 'all'"
      >
        <UIcon name="i-lucide-layers" class="size-3.5" aria-hidden="true" />
        {{ locale === 'en' ? 'All Courses' : 'Alle Kurse' }}
      </button>
      <button
        type="button"
        class="inline-flex cursor-pointer items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition-all"
        :class="
          calendarScope === 'mine'
            ? 'btn-brand-gradient text-white shadow-xs'
            : 'text-[var(--lum-muted)] hover:bg-[var(--lum-surface-muted)] hover:text-[var(--lum-fg)]'
        "
        @click="calendarScope = 'mine'"
      >
        <UIcon name="i-lucide-user-check" class="size-3.5" aria-hidden="true" />
        {{ locale === 'en' ? 'My Events & Courses' : 'Meine Termine & Kurse' }}
      </button>
    </div>

    <!-- Calendar Bento Summary Strip (uses KpiToneTile <p>, never <h2>) -->
    <section class="grid grid-cols-1 gap-4 sm:grid-cols-3">
      <template v-if="loading">
        <div v-for="i in 3" :key="i" class="surface-bento h-32 rounded-3xl p-5">
          <div class="shimmer-bar h-4 w-28 rounded-full" />
          <div class="shimmer-bar mt-6 h-8 w-24 rounded-xl" />
        </div>
      </template>
      <template v-else>
        <KpiToneTile
          :label="locale === 'en' ? 'Scheduled courses' : 'Kurse im Kalender'"
          :value="activeCourses.length"
          :sub="
            personalEvents.length > 0
              ? locale === 'en'
                ? `+ ${personalEvents.length} personal event(s)`
                : `+ ${personalEvents.length} eigene(r) Termin(e)`
              : locale === 'en'
                ? 'Schedule overview'
                : 'Terminübersicht'
          "
          icon="i-lucide-calendar-days"
          tone="sky"
          mono
        />
        <KpiToneTile
          :label="locale === 'en' ? 'Scheduled teaching days' : 'Belegte Unterrichtstage'"
          :value="totalScheduledDays"
          :sub="t('finance.daysCount')"
          icon="i-lucide-clock"
          tone="mint"
          mono
        />
        <KpiToneTile
          :label="locale === 'en' ? 'Next course start' : 'Nächster Kursstart'"
          :value="nextCourse ? nextCourse.firstStartDate : '–'"
          :sub="nextCourse ? nextCourse.courseCode : undefined"
          icon="i-lucide-sparkles"
          tone="lilac"
          mono
        />
      </template>
    </section>

    <CalendarView
      :courses="scopedCourses"
      :personal-events="personalEvents"
      :loading="loading"
      @select-course="openCourse"
      @create-event-for-date="openCreatePersonalEvent"
      @edit-event="openEditPersonalEvent"
      @delete-event="promptDeletePersonalEvent"
    />

    <CourseDetailModal
      v-model:open="detailOpen"
      :course="selectedCourse"
      @updated="handleCourseUpdated"
      @cloned="
        (c) => {
          courses = [c, ...courses]
        }
      "
      @deleted="handleCourseDeleted"
      @edit="handleEdit"
      @request-change="handleRequestChangeFromDetail"
    />

    <!-- Personal Calendar Event Create / Edit Glass Modal -->
    <UModal
      v-model:open="eventModalOpen"
      :title="
        editingEventId
          ? locale === 'en'
            ? 'Edit Personal Event'
            : 'Eigenen Termin bearbeiten'
          : locale === 'en'
            ? 'Personal Event'
            : 'Eigener Termin'
      "
      :description="
        locale === 'en'
          ? 'Visible only in your personal Luminovia calendar.'
          : 'Nur in deinem persönlichen Luminovia-Kalender sichtbar.'
      "
    >
      <template #body>
        <div class="space-y-4">
          <UFormField :label="t('common.title')" required>
            <UInput
              v-model="eventForm.title"
              class="w-full"
              :placeholder="
                locale === 'en'
                  ? 'e.g. Prep block, Vacation, Client call'
                  : 'z. B. Vorbereitung, Urlaub, Abstimmung'
              "
            />
          </UFormField>

          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <UFormField :label="t('courses.startDate')" required>
              <UInput v-model="eventForm.startDate" type="date" class="font-mono-num w-full" />
            </UFormField>
            <UFormField :label="t('courses.endDate')" required>
              <UInput v-model="eventForm.endDate" type="date" class="font-mono-num w-full" />
            </UFormField>
          </div>

          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <UFormField :label="t('courses.startTime')">
              <UInput v-model="eventForm.startTime" type="time" class="font-mono-num w-full" />
            </UFormField>
            <UFormField :label="t('courses.endTime')">
              <UInput v-model="eventForm.endTime" type="time" class="font-mono-num w-full" />
            </UFormField>
          </div>

          <UFormField :label="t('common.description')">
            <UTextarea v-model="eventForm.description" :rows="3" class="w-full" />
          </UFormField>

          <div
            class="tone-peach surface-tile flex items-start gap-2.5 rounded-2xl border border-[var(--lum-hairline)] p-3"
          >
            <UCheckbox
              :model-value="eventForm.kind === 'blackout'"
              :label="
                locale === 'en'
                  ? 'Unavailable / Blackout period (blocks overlapping courses)'
                  : 'Sperrzeit / Nicht verfügbar (blockiert Kurse)'
              "
              @update:model-value="(val) => (eventForm.kind = val ? 'blackout' : 'personal')"
            />
          </div>
        </div>
      </template>

      <template #footer>
        <div class="flex w-full items-center justify-between gap-2">
          <UButton
            v-if="editingEventId"
            color="error"
            variant="ghost"
            icon="i-lucide-trash-2"
            @click="promptDeleteFromModal"
          >
            {{ t('common.delete') }}
          </UButton>
          <span v-else />
          <div class="flex items-center gap-2">
            <UButton color="neutral" variant="outline" @click="eventModalOpen = false">
              {{ t('common.cancel') }}
            </UButton>
            <UButton
              color="primary"
              icon="i-lucide-check"
              :loading="savingEvent"
              @click="savePersonalEvent"
            >
              {{ t('common.save') }}
            </UButton>
          </div>
        </div>
      </template>
    </UModal>

    <ConfirmActionModal
      v-model:open="deleteConfirmOpen"
      :title="locale === 'en' ? 'Delete personal event?' : 'Eigenen Termin löschen?'"
      :description="
        locale === 'en'
          ? 'This personal calendar entry will be permanently removed.'
          : 'Dieser persönliche Kalendereintrag wird dauerhaft entfernt.'
      "
      danger
      :loading="deletingEvent"
      @confirm="confirmDeletePersonalEvent"
    />
  </div>
</template>
