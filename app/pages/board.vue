<script setup lang="ts">
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'

const { t } = useLocale()

const courses = ref<CourseItem[]>([])
const loading = ref(true)
const search = ref('')
const selectedCompanyId = ref<string>('all')

const selectedCourse = ref<CourseItem | null>(null)
const detailOpen = ref(false)

async function loadBoard() {
  loading.value = true
  try {
    const res = await $fetch<CourseItem[]>('/api/courses', {
      query: { scope: 'job_board', status: 'published' },
    })
    courses.value = Array.isArray(res) ? res : []
  } catch {
    courses.value = []
  } finally {
    loading.value = false
  }
}

onMounted(loadBoard)

const companyFilters = computed(() => {
  const seen = new Map<string, { id: string; name: string; code: string; tone: string }>()
  for (const c of courses.value) {
    if (!seen.has(c.companyId)) {
      seen.set(c.companyId, {
        id: c.companyId,
        name: c.companyName,
        code: c.companyCode,
        tone: c.companyTone,
      })
    }
  }
  return Array.from(seen.values())
})

const filteredCourses = computed(() => {
  const q = search.value.trim().toLowerCase()
  return courses.value
    .filter((c) => selectedCompanyId.value === 'all' || c.companyId === selectedCompanyId.value)
    .filter((c) => {
      if (!q) return true
      return (
        c.title.toLowerCase().includes(q) ||
        c.courseCode.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.companyName.toLowerCase().includes(q)
      )
    })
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
      :eyebrow="t('courses.boardEyebrow')"
      :title="t('courses.boardTitle')"
      :subtitle="t('courses.boardSubtitle')"
      tone="mint"
    >
      <template #actions>
        <UButton color="neutral" variant="outline" icon="i-lucide-refresh-cw" @click="loadBoard">
          {{ t('common.refresh') }}
        </UButton>
      </template>
    </PageHeroBanner>

    <!-- Search & Company Filter Chips -->
    <div class="lum-card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
      <UInput
        v-model="search"
        icon="i-lucide-search"
        :placeholder="t('common.search')"
        class="w-full sm:max-w-sm"
      />

      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          class="cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold transition-colors"
          :class="
            selectedCompanyId === 'all'
              ? 'border-[var(--lum-primary)] bg-[var(--lum-accent)] text-[var(--lum-primary)]'
              : 'border-[var(--lum-hairline)] bg-[var(--lum-surface)] text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
          "
          @click="selectedCompanyId = 'all'"
        >
          {{ t('common.all') }} ({{ courses.length }})
        </button>
        <button
          v-for="comp in companyFilters"
          :key="comp.id"
          type="button"
          :class="[
            `tone-${comp.tone}`,
            selectedCompanyId === comp.id
              ? 'lum-pill-tone ring-2 ring-[var(--tone)]/40'
              : 'border-[var(--lum-hairline)] bg-[var(--lum-surface)] text-[var(--lum-muted)] hover:text-[var(--lum-fg)]',
          ]"
          class="cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold transition-all"
          @click="selectedCompanyId = comp.id"
        >
          {{ comp.code }} · {{ comp.name }}
        </button>
      </div>
    </div>

    <CourseCardGrid
      :courses="filteredCourses"
      :loading="loading"
      show-claim-hint
      @select="openCourse"
    />

    <CourseDetailModal
      v-model:open="detailOpen"
      :course="selectedCourse"
      @updated="loadBoard"
      @deleted="loadBoard"
      @edit="handleEdit"
    />
  </div>
</template>
