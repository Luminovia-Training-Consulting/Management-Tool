<script setup lang="ts">
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'

const { t } = useLocale()

const courses = ref<CourseItem[]>([])
const loading = ref(true)
const selectedCourse = ref<CourseItem | null>(null)
const detailOpen = ref(false)

async function loadCourses() {
  loading.value = true
  try {
    const res = await $fetch<CourseItem[]>('/api/courses')
    courses.value = Array.isArray(res) ? res : []
  } catch {
    courses.value = []
  } finally {
    loading.value = false
  }
}

onMounted(loadCourses)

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
        >
          {{ t('calendar.icsExport') }}
        </UButton>
      </template>
    </PageHeroBanner>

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
