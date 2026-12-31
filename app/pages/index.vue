<script setup lang="ts">
import { formatEuroCents } from '#shared/utils/money'
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'

interface FinanceSummary {
  role: 'admin' | 'manager' | 'lecturer' | 'company'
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
const { user, isManagement, isLecturer, isCompany } = useAuthSession()

const courses = ref<CourseItem[]>([])
const openBoardCount = ref(0)
const summary = ref<FinanceSummary | null>(null)
const loading = ref(true)

const selectedCourse = ref<CourseItem | null>(null)
const detailOpen = ref(false)

async function loadDashboard() {
  loading.value = true
  try {
    const isPureLecturer = !isManagement.value && isLecturer.value
    const courseQuery = isPureLecturer ? { scope: 'mine' } : undefined
    const [courseRes, summaryRes, boardRes] = await Promise.all([
      $fetch<CourseItem[]>('/api/courses', { query: courseQuery }),
      $fetch<FinanceSummary>('/api/finance/summary'),
      isPureLecturer
        ? $fetch<CourseItem[]>('/api/courses', { query: { scope: 'job_board' } }).catch(() => [])
        : Promise.resolve([] as CourseItem[]),
    ])
    courses.value = Array.isArray(courseRes) ? courseRes : []
    summary.value = summaryRes
    openBoardCount.value = Array.isArray(boardRes) ? boardRes.length : 0
  } catch {
    courses.value = []
    openBoardCount.value = 0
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
  const allYearsLabel = t('finance.allYears')

  if (isManagement.value) {
    return [
      {
        label: t('dashboard.activeCourses'),
        value: activeCount.value,
        sub: `${s?.totalCourses ?? 0} ${t('finance.coursesCount')} (${allYearsLabel})`,
        icon: 'i-lucide-book-open',
        tone: 'blue' as const,
        mono: true,
      },
      {
        label: t('dashboard.totalRevenue'),
        value: formatEuroCents(s?.totalRevenueCents ?? 0, locale.value),
        sub: allYearsLabel,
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
        label: t('nav.board'),
        value: openBoardCount.value,
        sub: locale.value === 'en' ? 'Open tenders' : 'Offene Ausschreibungen',
        icon: 'i-lucide-briefcase',
        tone: 'sky' as const,
        mono: true,
      },
      {
        label: t('dashboard.totalEarnings'),
        value: formatEuroCents(s?.totalEarnedCents ?? 0, locale.value),
        sub: `${(s?.utilizationPercent ?? 0).toFixed(1)}% · ${allYearsLabel}`,
        icon: 'i-lucide-wallet',
        tone: 'mint' as const,
        mono: true,
      },
      {
        label: t('dashboard.openInvoices'),
        value: s?.openInvoicesCount ?? 0,
        sub: `${t('dashboard.avgRating')}: ${avgLabel}`,
        icon: 'i-lucide-file-text',
        tone: 'yellow' as const,
        mono: true,
      },
    ]
  }

  return [
    {
      label: t('dashboard.activeCourses'),
      value: s?.totalCourses ?? activeCount.value,
      sub: allYearsLabel,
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
      sub: allYearsLabel,
      icon: 'i-lucide-wallet',
      tone: 'lilac' as const,
      mono: true,
    },
    {
      label: t('dashboard.avgRating'),
      value: avgLabel,
      sub: t('directory.ratingsHeading'),
      icon: 'i-lucide-star',
      tone: 'mint' as const,
      mono: true,
    },
  ]
})

const quickLinks = computed(() => {
  if (isManagement.value) {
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
        tone: 'sky' as const,
      },
      { to: '/logs', label: t('nav.logs'), icon: 'i-lucide-scroll-text', tone: 'slate' as const },
    ]
  }
  if (isLecturer.value) {
    return [
      { to: '/board', label: t('nav.board'), icon: 'i-lucide-briefcase', tone: 'blue' as const },
      {
        to: '/calendar',
        label: t('nav.calendar'),
        icon: 'i-lucide-calendar-days',
        tone: 'sky' as const,
      },
      { to: '/finance', label: t('nav.finance'), icon: 'i-lucide-wallet', tone: 'mint' as const },
      { to: '/profile', label: t('nav.profile'), icon: 'i-lucide-user', tone: 'lilac' as const },
      {
        to: '/support',
        label: t('nav.support'),
        icon: 'i-lucide-life-buoy',
        tone: 'slate' as const,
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
    { to: '/support', label: t('nav.support'), icon: 'i-lucide-life-buoy', tone: 'slate' as const },
  ]
})

function formatDateBadge(ymd: string): { day: string; month: string } {
  const [y, m, d] = ymd.split('-').map(Number)
  if (!y || !m || !d) return { day: '–', month: '' }
  const dt = new Date(Date.UTC(y, m - 1, d))
  const intlLocale = locale.value === 'en' ? 'en-US' : 'de-DE'
  const month = new Intl.DateTimeFormat(intlLocale, { month: 'short', timeZone: 'UTC' })
    .format(dt)
    .replace('.', '')
  return {
    day: String(d).padStart(2, '0'),
    month: month.toUpperCase(),
  }
}

function openCourse(course: CourseItem) {
  selectedCourse.value = course
  detailOpen.value = true
}

function handleEditFromDetail() {
  const courseId = selectedCourse.value?.id
  detailOpen.value = false
  navigateTo(courseId ? { path: '/courses', query: { edit: courseId } } : '/courses')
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
          v-if="isManagement || isCompany"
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
    <section class="grid grid-cols-1 gap-3.5 sm:gap-4 @xl:grid-cols-2 @4xl:grid-cols-4">
      <template v-if="loading">
        <div v-for="i in 4" :key="i" class="surface-bento tone-slate h-34 rounded-3xl p-5">
          <div class="flex items-start justify-between gap-3">
            <div class="shimmer-bar h-4 w-24 rounded-full" />
            <div class="shimmer-bar size-11 rounded-full" />
          </div>
          <div class="shimmer-bar mt-5 h-8 w-32 rounded-full" />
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

    <!-- 12-Column Bento Row: Upcoming Sessions + Action Tiles -->
    <section class="grid grid-cols-1 gap-4 sm:gap-5 @4xl:grid-cols-12">
      <!-- Left: Upcoming Sessions Bento Card -->
      <div
        class="tone-slate surface-bento relative flex flex-col gap-4 overflow-hidden rounded-3xl p-4 sm:p-6 @4xl:col-span-7"
      >
        <div class="relative flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-3">
            <ToneAvatarOrb icon="i-lucide-calendar-days" tone="blue" size="md" />
            <div>
              <h2 class="font-display text-base font-bold text-[var(--lum-fg)]">
                {{ locale === 'en' ? 'Next sessions' : 'Nächste Termine' }}
              </h2>
              <p class="text-xs text-[var(--lum-muted)]">
                {{
                  locale === 'en'
                    ? 'Your closest upcoming training dates'
                    : 'Deine nächsten anstehenden Kurstermine'
                }}
              </p>
            </div>
          </div>

          <UButton
            to="/calendar"
            color="neutral"
            variant="soft"
            size="xs"
            icon="i-lucide-arrow-up-right"
            class="rounded-full"
          >
            {{ t('nav.calendar') }}
          </UButton>
        </div>

        <div v-if="loading" class="relative flex flex-col gap-2.5">
          <div
            v-for="i in 3"
            :key="i"
            class="lum-subtile flex items-center gap-3.5 rounded-2xl p-3.5"
          >
            <div class="shimmer-bar size-13 shrink-0 rounded-2xl" />
            <div class="flex-1 space-y-2">
              <div class="shimmer-bar h-4 w-2/3 rounded-full" />
              <div class="shimmer-bar h-3.5 w-1/3 rounded-full" />
            </div>
            <div class="shimmer-bar h-6 w-16 rounded-full" />
          </div>
        </div>

        <div
          v-else-if="upcomingCourses.length === 0"
          class="lum-subtile relative flex flex-1 items-center gap-3.5 rounded-2xl p-5"
        >
          <ToneAvatarOrb icon="i-lucide-calendar" tone="slate" size="md" />
          <p class="text-sm font-medium text-[var(--lum-muted)]">
            {{ t('dashboard.noUpcoming') }}
          </p>
        </div>

        <div v-else class="relative flex flex-col gap-2.5">
          <button
            v-for="c in upcomingCourses.slice(0, 3)"
            :key="c.id"
            type="button"
            class="tone-slate surface-tile surface-tile-interactive group flex w-full cursor-pointer items-center gap-3.5 rounded-2xl p-3.5 text-left focus-visible:ring-3 focus-visible:ring-[var(--lum-primary)]/35 focus-visible:outline-none"
            @click="openCourse(c)"
          >
            <div
              class="lum-orb flex size-13 shrink-0 flex-col items-center justify-center rounded-2xl leading-none ring-2 ring-[var(--lum-surface)]/80"
              aria-hidden="true"
            >
              <span class="font-mono-num text-base font-bold">
                {{ formatDateBadge(c.firstStartDate).day }}
              </span>
              <span class="mt-0.5 text-[10px] font-bold tracking-wider opacity-85">
                {{ formatDateBadge(c.firstStartDate).month }}
              </span>
            </div>

            <div class="min-w-0 flex-1 space-y-1.5">
              <p
                class="font-display truncate text-sm font-bold text-[var(--lum-fg)] transition-colors group-hover:text-[var(--lum-primary)]"
              >
                {{ c.title }}
              </p>
              <div class="flex flex-wrap items-center gap-2">
                <CompanyToneBadge
                  :name="c.companyName"
                  :code="c.companyCode"
                  :tone="c.companyTone"
                />
                <span class="font-mono-num text-[11px] font-medium text-[var(--lum-muted)]">
                  {{ c.courseCode }}
                </span>
              </div>
            </div>

            <span
              class="lum-pill-tone font-mono-num hidden shrink-0 items-center rounded-full px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap sm:inline-flex"
            >
              {{ t('courses.daysCount', { count: c.totalDays }) }}
            </span>
          </button>
        </div>
      </div>

      <!-- Right: Balanced 5-Tile Action Bento Grid -->
      <nav
        :aria-label="t('dashboard.quickActions')"
        class="grid h-full grid-cols-1 gap-3 min-[380px]:grid-cols-2 @4xl:col-span-5"
      >
        <NuxtLink
          v-for="(item, idx) in quickLinks"
          :key="item.to"
          :to="item.to"
          :class="[
            `tone-${item.tone}`,
            idx === quickLinks.length - 1
              ? 'flex-row items-center justify-between min-[380px]:col-span-2'
              : 'flex-col justify-between',
          ]"
          class="surface-tile surface-tile-interactive group relative flex gap-3 overflow-hidden rounded-3xl p-3.5 focus-visible:ring-3 focus-visible:ring-[var(--lum-primary)]/35 focus-visible:outline-none sm:p-4"
        >
          <template v-if="idx === quickLinks.length - 1">
            <div class="relative flex min-w-0 items-center gap-3">
              <ToneAvatarOrb :icon="item.icon" :tone="item.tone" size="md" />
              <span class="font-display truncate text-sm font-bold text-[var(--lum-fg)]">
                {{ item.label }}
              </span>
            </div>
            <UIcon
              name="i-lucide-arrow-up-right"
              class="relative size-4 shrink-0 text-[var(--lum-muted)] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[var(--lum-primary)]"
              aria-hidden="true"
            />
          </template>

          <template v-else>
            <div class="relative flex items-start justify-between gap-2">
              <ToneAvatarOrb :icon="item.icon" :tone="item.tone" size="md" />
              <UIcon
                name="i-lucide-arrow-up-right"
                class="size-4 shrink-0 text-[var(--lum-muted)] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[var(--tone)]"
                aria-hidden="true"
              />
            </div>
            <span
              class="font-display relative min-w-0 text-sm leading-snug font-bold break-words text-[var(--lum-fg)]"
            >
              {{ item.label }}
            </span>
          </template>
        </NuxtLink>
      </nav>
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
