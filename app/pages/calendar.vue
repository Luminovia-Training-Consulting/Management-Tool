<script setup lang="ts">
import { formatBerlinDate } from '#shared/utils/dates'
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'

const { locale, t } = useLocale()
const { isLecturer } = useAuthSession()

const courses = ref<CourseItem[]>([])
const loading = ref(true)
const selectedCourse = ref<CourseItem | null>(null)
const detailOpen = ref(false)

async function loadCourses() {
  loading.value = true
  try {
    const courseQuery = isLecturer.value ? { scope: 'mine' } : undefined
    const res = await $fetch<CourseItem[]>('/api/courses', { query: courseQuery })
    courses.value = Array.isArray(res) ? res : []
  } catch {
    courses.value = []
  } finally {
    loading.value = false
  }
}

onMounted(loadCourses)

const activeCourses = computed(() => courses.value.filter((c) => c.status !== 'cancelled'))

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

function handleEdit() {
  detailOpen.value = false
  navigateTo('/courses')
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
        <UButton
          to="/api/calendar/ics"
          external
          color="neutral"
          variant="outline"
          icon="i-lucide-download"
          class="rounded-full"
        >
          {{ t('calendar.icsExport') }}
        </UButton>
      </template>
    </PageHeroBanner>

    <!-- Read-only Calendar Bento Summary Strip (uses KpiToneTile <p>, never <h2>) -->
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
          :sub="locale === 'en' ? 'Read-only view' : 'Reine Terminübersicht'"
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

    <CalendarView :courses="courses" :loading="loading" @select-course="openCourse" />

    <CourseDetailModal
      v-model:open="detailOpen"
      :course="selectedCourse"
      @updated="loadCourses"
      @deleted="loadCourses"
      @edit="handleEdit"
    />
  </div>
</template>
