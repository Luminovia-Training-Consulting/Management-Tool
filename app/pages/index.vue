<script setup lang="ts">
import { formatEuroCents } from '#shared/utils/money'
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'

interface FinanceSummary {
  role: 'admin' | 'lecturer' | 'company'
  year: number | null
  totalCourses: number
  avgRating: number | null
  // Admin
  totalRevenueCents?: number
  totalProfitCents?: number
  openInvoicesCount?: number
  // Lecturer
  totalEarnedCents?: number
  utilizationPercent?: number
  taughtDays?: number
  // Company
  upcomingCourses?: number
  totalSpendCents?: number
}

const { locale, t } = useLocale()
const { user, isAdmin, isLecturer, isCompany } = useAuthSession()

const currentYear = 2027
const courses = ref<CourseItem[]>([])
const summary = ref<FinanceSummary | null>(null)
const loading = ref(true)

const selectedCourse = ref<CourseItem | null>(null)
const detailOpen = ref(false)

async function loadDashboard() {
  loading.value = true
  try {
    const [courseRes, summaryRes] = await Promise.all([
      $fetch<CourseItem[]>('/api/courses'),
      $fetch<FinanceSummary>('/api/finance/summary', { query: { year: currentYear } }),
    ])
    courses.value = Array.isArray(courseRes) ? courseRes : []
    summary.value = summaryRes
  } catch {
    courses.value = []
    summary.value = null
  } finally {
    loading.value = false
  }
}

onMounted(loadDashboard)

const activeCount = computed(
  () =>
    courses.value.filter(
      (c) => c.status !== 'cancelled' && (c.timeline === 'current' || c.timeline === 'upcoming'),
    ).length,
)

const upcomingCourses = computed(() =>
  courses.value
    .filter(
      (c) => c.status !== 'cancelled' && (c.timeline === 'current' || c.timeline === 'upcoming'),
    )
    .slice()
    .sort((a, b) => a.firstStartDate.localeCompare(b.firstStartDate))
    .slice(0, 6),
)

const kpis = computed(() => {
  const s = summary.value
  const avgLabel =
    s?.avgRating !== null && s?.avgRating !== undefined ? `${s.avgRating.toFixed(1)} / 5` : '–'

  if (isAdmin.value) {
    return [
      {
        label: t('dashboard.activeCourses'),
        value: activeCount.value,
        sub: `${s?.totalCourses ?? 0} ${t('finance.coursesCount')} (${currentYear})`,
        icon: 'i-lucide-book-open',
        tone: 'blue' as const,
        mono: true,
      },
      {
        label: t('dashboard.totalRevenue'),
        value: formatEuroCents(s?.totalRevenueCents ?? 0, locale.value),
        sub: String(currentYear),
        icon: 'i-lucide-trending-up',
        tone: 'mint' as const,
        mono: true,
      },
      {
        label: t('dashboard.totalProfit'),
        value: formatEuroCents(s?.totalProfitCents ?? 0, locale.value),
        sub: t('finance.profit'),
        icon: 'i-lucide-wallet',
        tone: 'lilac' as const,
        mono: true,
      },
      {
        label: t('dashboard.openInvoices'),
        value: s?.openInvoicesCount ?? 0,
        sub: t('statuses.open'),
        icon: 'i-lucide-file-text',
        tone: 'yellow' as const,
        mono: true,
      },
    ]
  }

  if (isLecturer.value) {
    return [
      {
        label: t('dashboard.activeCourses'),
        value: s?.totalCourses ?? activeCount.value,
        sub: `${s?.taughtDays ?? 0} ${t('finance.daysCount')}`,
        icon: 'i-lucide-book-open',
        tone: 'blue' as const,
        mono: true,
      },
      {
        label: t('dashboard.totalEarnings'),
        value: formatEuroCents(s?.totalEarnedCents ?? 0, locale.value),
        sub: String(currentYear),
        icon: 'i-lucide-wallet',
        tone: 'mint' as const,
        mono: true,
      },
      {
        label: t('dashboard.utilization', { year: currentYear }),
        value: `${(s?.utilizationPercent ?? 0).toFixed(1)}%`,
        sub: `${s?.taughtDays ?? 0} / 220 ${t('finance.daysCount')}`,
        icon: 'i-lucide-trending-up',
        tone: 'sky' as const,
        mono: true,
      },
      {
        label: t('dashboard.avgRating'),
        value: avgLabel,
        sub: t('directory.ratingsHeading'),
        icon: 'i-lucide-star',
        tone: 'yellow' as const,
        mono: true,
      },
    ]
  }

  return [
    {
      label: t('dashboard.activeCourses'),
      value: s?.totalCourses ?? activeCount.value,
      sub: String(currentYear),
      icon: 'i-lucide-book-open',
      tone: 'blue' as const,
      mono: true,
    },
    {
      label: t('dashboard.upcomingCourses'),
      value: s?.upcomingCourses ?? upcomingCourses.value.length,
      sub: t('statuses.upcoming'),
      icon: 'i-lucide-calendar-days',
      tone: 'sky' as const,
      mono: true,
    },
    {
      label: t('dashboard.totalCost'),
      value: formatEuroCents(s?.totalSpendCents ?? 0, locale.value),
      sub: String(currentYear),
      icon: 'i-lucide-wallet',
      tone: 'mint' as const,
      mono: true,
    },
    {
      label: t('dashboard.avgRating'),
      value: avgLabel,
      sub: t('directory.ratingsHeading'),
      icon: 'i-lucide-star',
      tone: 'yellow' as const,
      mono: true,
    },
  ]
})

const quickLinks = computed(() => {
  if (isAdmin.value) {
    return [
      {
        to: '/courses',
        label: t('nav.courses'),
        icon: 'i-lucide-book-open',
        tone: 'blue' as const,
      },
      {
        to: '/directory',
        label: t('nav.directory'),
        icon: 'i-lucide-users',
        tone: 'lilac' as const,
      },
      { to: '/finance', label: t('nav.finance'), icon: 'i-lucide-wallet', tone: 'mint' as const },
      {
        to: '/import-export',
        label: t('nav.importExport'),
        icon: 'i-lucide-arrow-left-right',
        tone: 'peach' as const,
      },
      { to: '/logs', label: t('nav.logs'), icon: 'i-lucide-scroll-text', tone: 'pink' as const },
    ]
  }
  if (isLecturer.value) {
    return [
      { to: '/board', label: t('nav.board'), icon: 'i-lucide-briefcase', tone: 'mint' as const },
      {
        to: '/calendar',
        label: t('nav.calendar'),
        icon: 'i-lucide-calendar-days',
        tone: 'sky' as const,
      },
      { to: '/finance', label: t('nav.finance'), icon: 'i-lucide-wallet', tone: 'yellow' as const },
      { to: '/profile', label: t('nav.profile'), icon: 'i-lucide-user', tone: 'lilac' as const },
      {
        to: '/support',
        label: t('nav.support'),
        icon: 'i-lucide-life-buoy',
        tone: 'blue' as const,
      },
    ]
  }
  return [
    { to: '/courses', label: t('nav.courses'), icon: 'i-lucide-book-open', tone: 'blue' as const },
    {
      to: '/calendar',
      label: t('nav.calendar'),
      icon: 'i-lucide-calendar-days',
      tone: 'sky' as const,
    },
    { to: '/directory', label: t('nav.directory'), icon: 'i-lucide-users', tone: 'lilac' as const },
    { to: '/finance', label: t('nav.finance'), icon: 'i-lucide-wallet', tone: 'mint' as const },
    { to: '/support', label: t('nav.support'), icon: 'i-lucide-life-buoy', tone: 'peach' as const },
  ]
})

function openCourse(course: CourseItem) {
  selectedCourse.value = course
  detailOpen.value = true
}

function handleEditFromDetail() {
  detailOpen.value = false
  navigateTo('/courses')
}
</script>

<template>
  <div class="space-y-6">
    <PageHeroBanner
      :eyebrow="t('dashboard.eyebrow')"
      :title="t('dashboard.greeting', { name: user?.name ?? '' })"
      :subtitle="t('dashboard.subtitle')"
      tone="blue"
    >
      <template #actions>
        <UButton
          v-if="isAdmin || isCompany"
          to="/courses?new=1"
          class="btn-brand-gradient"
          icon="i-lucide-plus"
        >
          {{ t('dashboard.createCourse') }}
        </UButton>
        <UButton v-else to="/board" class="btn-brand-gradient" icon="i-lucide-briefcase">
          {{ t('dashboard.browseBoard') }}
        </UButton>
      </template>
    </PageHeroBanner>

    <!-- 4 Role-Aware KPI Tiles -->
    <section class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <template v-if="loading">
        <div v-for="i in 4" :key="i" class="lum-card h-32 p-5">
          <div class="shimmer-bar h-4 w-24 rounded" />
          <div class="shimmer-bar mt-6 h-8 w-32 rounded-lg" />
        </div>
      </template>
      <KpiToneTile
        v-for="kpi in kpis"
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

    <!-- Quick Actions Strip -->
    <section class="lum-card space-y-3 p-5">
      <h2 class="font-display text-sm font-bold text-[var(--lum-fg)]">
        {{ t('dashboard.quickActions') }}
      </h2>
      <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
        <NuxtLink
          v-for="item in quickLinks"
          :key="item.to"
          :to="item.to"
          :class="`tone-${item.tone}`"
          class="flex items-center gap-2.5 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] px-3.5 py-3 text-xs font-semibold text-[var(--lum-fg)] transition-all hover:border-[var(--tone)] hover:bg-[var(--lum-accent)]/35"
        >
          <span
            class="lum-pill-tone grid size-8 shrink-0 place-items-center rounded-xl"
            aria-hidden="true"
          >
            <UIcon :name="item.icon" class="size-4" />
          </span>
          <span class="truncate">{{ item.label }}</span>
        </NuxtLink>
      </div>
    </section>

    <!-- Upcoming Courses -->
    <section class="space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">
          {{ t('dashboard.thisWeek') }}
        </h2>
        <UButton
          to="/courses"
          color="neutral"
          variant="ghost"
          size="sm"
          icon="i-lucide-chevron-right"
        >
          {{ t('common.all') }}
        </UButton>
      </div>

      <CourseCardGrid
        :courses="upcomingCourses"
        :loading="loading"
        :empty-title="t('dashboard.noUpcoming')"
        @select="openCourse"
      />
    </section>

    <CourseDetailModal
      v-model:open="detailOpen"
      :course="selectedCourse"
      @updated="loadDashboard"
      @deleted="loadDashboard"
      @edit="handleEditFromDetail"
    />
  </div>
</template>
