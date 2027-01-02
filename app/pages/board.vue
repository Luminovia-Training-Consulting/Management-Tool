<script setup lang="ts">
import {
  buildLabelToneMap,
  resolveLabelTone as sharedResolveLabelTone,
  type LuminoviaTone,
} from '#shared/schemas/common'
import type { FilterChipItem } from '~/components/molecules/GlassFilterBar.vue'
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'
import type { WizardLabelOption } from '~/components/organisms/CourseWizardModal.vue'

const route = useRoute()
const { locale, t } = useLocale()
const { isCompany, isLecturer, isDualLecturer, canBookCourses } = useAuthSession()

const courses = ref<CourseItem[]>([])
const labels = ref<WizardLabelOption[]>([])
const loading = ref(true)
const search = ref(typeof route.query.search === 'string' ? route.query.search : '')
const selectedCompanyId = ref<string>('all')
const selectedLabel = ref<string>('all')

watch(
  () => route.query.search,
  (val) => {
    if (typeof val === 'string') search.value = val
  },
)

const selectedCourse = ref<CourseItem | null>(null)
const detailOpen = ref(false)

async function loadBoard() {
  if (isCompany.value) {
    loading.value = false
    return
  }
  loading.value = true
  try {
    const [res, lblRes] = await Promise.all([
      $fetch<CourseItem[]>('/api/courses', {
        query: { scope: 'job_board', status: 'published' },
      }),
      $fetch<WizardLabelOption[]>('/api/labels').catch(() => []),
    ])
    courses.value = Array.isArray(res) ? res : []
    labels.value = Array.isArray(lblRes) ? lblRes : []
  } catch {
    courses.value = []
  } finally {
    loading.value = false
  }
}

onMounted(loadBoard)

const labelToneMap = computed<Record<string, LuminoviaTone>>(() => buildLabelToneMap(labels.value))
const resolveLabelTone = (name: string): LuminoviaTone =>
  sharedResolveLabelTone(name, labelToneMap.value)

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

const labelFilters = computed<string[]>(() => {
  const seen = new Map<string, string>()
  for (const c of courses.value) {
    for (const lbl of c.labels ?? []) {
      if (!seen.has(lbl.toLowerCase())) seen.set(lbl.toLowerCase(), lbl)
    }
  }
  for (const l of labels.value) {
    if (!seen.has(l.name.toLowerCase())) seen.set(l.name.toLowerCase(), l.name)
  }
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b))
})

const companySelectItems = computed(() => [
  { label: `${t('common.all')} (${courses.value.length})`, value: 'all' },
  ...companyFilters.value.map((c) => ({ label: `${c.code} · ${c.name}`, value: c.id })),
])

const labelSelectItems = computed(() => [
  { label: `${t('common.all')} (${t('courses.labels')})`, value: 'all' },
  ...labelFilters.value.map((name) => ({ label: name, value: name })),
])

watch(companyFilters, (list) => {
  if (selectedCompanyId.value !== 'all' && !list.some((c) => c.id === selectedCompanyId.value)) {
    selectedCompanyId.value = 'all'
  }
})

watch(labelFilters, (list) => {
  if (selectedLabel.value !== 'all' && !list.some((l) => l === selectedLabel.value)) {
    selectedLabel.value = 'all'
  }
})

const activeChips = computed<FilterChipItem[]>(() => {
  const list: FilterChipItem[] = []
  if (selectedCompanyId.value !== 'all') {
    const comp = companyFilters.value.find((c) => c.id === selectedCompanyId.value)
    if (comp) {
      list.push({
        key: 'company',
        label: `${comp.code} · ${comp.name}`,
        tone: comp.tone,
        icon: 'i-lucide-building-2',
      })
    }
  }
  if (selectedLabel.value !== 'all') {
    list.push({
      key: 'label',
      label: selectedLabel.value,
      tone: resolveLabelTone(selectedLabel.value),
      icon: 'i-lucide-tag',
    })
  }
  return list
})

function resetFilters() {
  selectedCompanyId.value = 'all'
  selectedLabel.value = 'all'
}

function removeFilterChip(key: string) {
  if (key === 'company') selectedCompanyId.value = 'all'
  if (key === 'label') selectedLabel.value = 'all'
}

const totalTeachingDays = computed(() =>
  courses.value.reduce((sum, c) => sum + (c.totalDays || 0), 0),
)

const boardKpis = computed(() => [
  {
    label: locale.value === 'en' ? 'Open courses' : 'Offene Kurse',
    value: courses.value.length,
    sub: locale.value === 'en' ? 'Available to claim' : 'Sofort übernehmbar',
    icon: 'i-lucide-briefcase',
    tone: 'blue' as const,
    mono: true,
  },
  {
    label: t('dashboard.taughtDays'),
    value: totalTeachingDays.value,
    sub: t('courses.daysCount', { count: totalTeachingDays.value }),
    icon: 'i-lucide-calendar-days',
    tone: 'mint' as const,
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
    .filter(
      (c) =>
        selectedLabel.value === 'all' ||
        (c.labels ?? []).some((l) => l.toLowerCase() === selectedLabel.value.toLowerCase()),
    )
    .filter((c) => {
      if (!q) return true
      return (
        c.title.toLowerCase().includes(q) ||
        c.courseCode.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        (c.className ?? '').toLowerCase().includes(q) ||
        (c.labels ?? []).some((l) => l.toLowerCase().includes(q)) ||
        c.companyName.toLowerCase().includes(q)
      )
    })
})

function openCourse(course: CourseItem) {
  selectedCourse.value = course
  detailOpen.value = true
}

function handleCourseUpdated(updated: CourseItem) {
  clearGlobalSearchCache()
  selectedCourse.value = updated
  if (updated.status !== 'published' || updated.lecturerId) {
    courses.value = courses.value.filter((c) => c.id !== updated.id)
  } else {
    const idx = courses.value.findIndex((c) => c.id === updated.id)
    if (idx >= 0) courses.value[idx] = updated
  }
}

function handleCourseDeleted(id: string) {
  clearGlobalSearchCache()
  courses.value = courses.value.filter((c) => c.id !== id)
}

function handleEdit() {
  const courseId = selectedCourse.value?.id
  detailOpen.value = false
  navigateTo(courseId ? { path: '/courses', query: { edit: courseId } } : '/courses')
}
</script>

<template>
  <div class="space-y-6">
    <PageHeroBanner
      :eyebrow="t('courses.boardEyebrow')"
      :title="t('courses.boardTitle')"
      :subtitle="t('courses.boardSubtitle')"
      tone="blue"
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

    <InfoDisclosureStrip
      icon="i-lucide-sparkles"
      :title="
        locale === 'en'
          ? 'How the Job Board & conflict check work'
          : 'So funktionieren Stellenbörse & Konfliktprüfung'
      "
      :summary="
        locale === 'en'
          ? 'Instant claim vs. 1-click application, live overlap detection & payout privacy'
          : 'Sofort-Übernahme vs. 1-Klick-Bewerbung, Überschneidungsprüfung & Honorarschutz'
      "
      :items="[
        {
          icon: 'i-lucide-zap',
          label: locale === 'en' ? 'Instant Claim vs. Apply' : 'Sofort-Übernahme vs. Bewerbung',
          text:
            locale === 'en'
              ? 'Open courses either assign immediately (atomic lock) or collect 1-click applications for management confirmation.'
              : 'Offene Kurse werden je nach Modus sofort atomar zugewiesen oder über 1-Klick-Bewerbungen vom Management bestätigt.',
        },
        {
          icon: 'i-lucide-calendar-x-2',
          label: locale === 'en' ? 'Overlap & Blackout Check' : 'Termin- & Sperrzeitprüfung',
          text:
            locale === 'en'
              ? 'Sessions are checked against existing assignments and your personal unavailable dates automatically.'
              : 'Termine werden automatisch gegen bestehende Kurse und deine persönlichen Sperrzeiten im Kalender geprüft.',
        },
        {
          icon: 'i-lucide-shield-check',
          label: locale === 'en' ? 'Role-based Visibility' : 'Rollenbasierter Datenschutz',
          text:
            locale === 'en'
              ? 'Lecturers only see their own fee; client pricing and margins remain strictly hidden at the API layer.'
              : 'Dozenten sehen ausschließlich ihr eigenes Honorar; Kundenpreise und Margen werden bereits serverseitig entfernt.',
        },
      ]"
    />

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
          <p class="text-sm leading-relaxed text-[var(--lum-muted)]">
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
      <!-- Tonal info banner when lecturer account is awaiting booking approval -->
      <div
        v-if="(isLecturer || isDualLecturer) && !canBookCourses"
        role="status"
        class="tone-yellow surface-tile flex flex-col items-start justify-between gap-3 rounded-2xl p-4 sm:flex-row sm:items-center"
      >
        <div class="flex items-start gap-3">
          <ToneAvatarOrb icon="i-lucide-shield-alert" tone="yellow" size="md" />
          <div class="space-y-0.5">
            <div class="text-sm font-bold text-[var(--lum-fg)]">
              {{ t('directory.bookingLocked') }}
            </div>
            <p class="text-sm leading-relaxed text-[var(--lum-muted)]">
              {{ t('courses.bookingPendingBanner') }}
            </p>
          </div>
        </div>
        <UButton
          to="/profile"
          color="neutral"
          variant="soft"
          size="xs"
          icon="i-lucide-user-check"
          class="shrink-0 rounded-full"
        >
          {{ t('nav.profile') }}
        </UButton>
      </div>

      <!-- 3-Tile Bento Summary Strip -->
      <section class="grid grid-cols-1 gap-3.5 sm:gap-4 @xl:grid-cols-3">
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

      <!-- Sleek Frosted Glass Filter Toolbar -->
      <GlassFilterBar
        v-model:search="search"
        :active-count="activeChips.length"
        :chips="activeChips"
        @reset="resetFilters"
        @remove-chip="removeFilterChip"
      >
        <template #filters>
          <UFormField :label="t('courses.company')">
            <USelect
              v-model="selectedCompanyId"
              :items="companySelectItems"
              value-key="value"
              size="sm"
              class="w-full"
            />
          </UFormField>

          <UFormField :label="t('courses.labels')">
            <USelect
              v-model="selectedLabel"
              :items="labelSelectItems"
              value-key="value"
              size="sm"
              class="w-full"
            />
          </UFormField>
        </template>
      </GlassFilterBar>

      <CourseCardGrid
        :courses="filteredCourses"
        :loading="loading"
        :label-tones="labelToneMap"
        show-claim-hint
        @select="openCourse"
      />

      <CourseDetailModal
        v-model:open="detailOpen"
        :course="selectedCourse"
        :label-tones="labelToneMap"
        @updated="handleCourseUpdated"
        @deleted="handleCourseDeleted"
        @edit="handleEdit"
      />
    </template>
  </div>
</template>
