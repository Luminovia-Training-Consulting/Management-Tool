<script setup lang="ts">
import type { LuminoviaTone } from '#shared/schemas/common'
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'

const { locale, t } = useLocale()
const { isCompany } = useAuthSession()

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
  const seen = new Map<string, { id: string; name: string; code: string; tone: LuminoviaTone }>()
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

const totalTeachingDays = computed(() =>
  courses.value.reduce((sum, c) => sum + (c.totalDays || 0), 0),
)

const boardKpis = computed(() => [
  {
    label: locale.value === 'en' ? 'Open courses' : 'Offene Kurse',
    value: courses.value.length,
    sub: locale.value === 'en' ? 'Available to claim' : 'Sofort übernehmbar',
    icon: 'i-lucide-briefcase',
    tone: 'mint' as const,
    mono: true,
  },
  {
    label: t('dashboard.taughtDays'),
    value: totalTeachingDays.value,
    sub: t('courses.daysCount', { count: totalTeachingDays.value }),
    icon: 'i-lucide-calendar-days',
    tone: 'sky' as const,
    mono: true,
  },
  {
    label: locale.value === 'en' ? 'Active partner companies' : 'Aktive Partnerfirmen',
    value: companyFilters.value.length,
    sub: locale.value === 'en' ? 'With open dates' : 'Mit offenen Terminen',
    icon: 'i-lucide-building-2',
    tone: 'lilac' as const,
    mono: true,
  },
])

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
        <UButton
          color="neutral"
          variant="outline"
          icon="i-lucide-refresh-cw"
          class="rounded-full"
          @click="loadBoard"
        >
          {{ t('common.refresh') }}
        </UButton>
      </template>
    </PageHeroBanner>

    <div
      v-if="isCompany"
      class="tone-blue surface-tile flex flex-col items-start justify-between gap-4 rounded-3xl p-6 sm:flex-row sm:items-center"
    >
      <div class="flex items-start gap-3">
        <ToneAvatarOrb icon="i-lucide-building-2" tone="blue" size="lg" />
        <div class="space-y-1">
          <h2 class="font-display text-base font-bold text-[var(--lum-fg)]">
            {{
              locale === 'en'
                ? 'Manage your company courses under Courses & Templates'
                : 'Verwalte deine Kurse unter Kurse & Vorlagen'
            }}
          </h2>
          <p class="text-xs leading-relaxed text-[var(--lum-muted)]">
            {{
              locale === 'en'
                ? 'The Job Board is reserved for lecturers claiming open assignments. As a partner company, you create, publish, and manage your courses directly in Courses & Templates.'
                : 'Die Stellenbörse dient Dozenten zur Übernahme offener Kurse. Als Partnerunternehmen legst du Kurse direkt unter „Kurse & Vorlagen“ an und verwaltest dort deren Status.'
            }}
          </p>
        </div>
      </div>
      <UButton
        to="/courses"
        class="btn-brand-gradient shrink-0 rounded-full px-5"
        icon="i-lucide-book-open"
      >
        {{ t('nav.courses') }}
      </UButton>
    </div>

    <template v-else>
      <!-- 3-Tile Bento Summary Strip -->
      <section class="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <template v-if="loading">
          <div v-for="i in 3" :key="i" class="surface-bento tone-slate h-32 rounded-3xl p-5">
            <div class="flex items-start justify-between gap-3">
              <div class="shimmer-bar h-4 w-24 rounded-full" />
              <div class="shimmer-bar size-11 rounded-full" />
            </div>
            <div class="shimmer-bar mt-4 h-8 w-20 rounded-full" />
          </div>
        </template>
        <KpiToneTile
          v-for="kpi in boardKpis"
          v-else
          :key="kpi.label"
          :label="kpi.label"
          :value="kpi.value"
          :sub="kpi.sub"
          :icon="kpi.icon"
          :tone="kpi.tone"
          :mono="kpi.mono"
        />
      </section>

      <!-- Search & Company Filter Capsule -->
      <div
        class="lum-card flex flex-col gap-3 rounded-3xl p-4 sm:flex-row sm:items-center sm:justify-between"
      >
        <UInput
          v-model="search"
          icon="i-lucide-search"
          :placeholder="t('common.search')"
          class="w-full sm:max-w-sm"
        />

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            class="cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)]/40 focus-visible:outline-none"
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
            class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)]/40 focus-visible:outline-none"
            @click="selectedCompanyId = comp.id"
          >
            <span class="size-1.5 shrink-0 rounded-full bg-[var(--tone)]" aria-hidden="true" />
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
    </template>
  </div>
</template>
