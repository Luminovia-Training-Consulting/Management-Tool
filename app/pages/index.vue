<script setup lang="ts">
import { resolveAutoTone } from '#shared/schemas/common'
import {
  daysBetweenBerlinDates,
  formatBerlinDate,
  formatDateBadge as sharedFormatDateBadge,
} from '#shared/utils/dates'
import { resolveExpectedLecturerCourseFeeCents } from '#shared/utils/money'
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'

interface FinanceSummary {
  role: 'admin' | 'manager' | 'lecturer' | 'senior_lecturer' | 'company'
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

const { locale, t, tr } = useLocale()
const { user, isManagement, isLecturer, isCompany } = useAuthSession()
const { formatAmount, fetchRates } = useCurrency()

interface PendingChangeRequest {
  id: string
  status: string
}

interface InvoiceMini {
  courseId: string | null
  status: string
}

const courses = ref<CourseItem[]>([])
const openBoardCount = ref(0)
const pendingChangeRequestsCount = ref(0)
const invoicedCourseIds = ref<Set<string>>(new Set())
const summary = ref<FinanceSummary | null>(null)
const loading = ref(true)

const selectedCourse = ref<CourseItem | null>(null)
const detailOpen = ref(false)

async function loadDashboard() {
  loading.value = true
  void fetchRates()
  try {
    const isPureLecturer = !isManagement.value && isLecturer.value
    const [courseRes, summaryRes, invRes, crRes] = await Promise.all([
      $fetch<CourseItem[]>('/api/courses'),
      $fetch<FinanceSummary>('/api/finance/summary'),
      !isManagement.value && isLecturer.value
        ? $fetch<InvoiceMini[]>('/api/invoices').catch(() => [])
        : Promise.resolve([] as InvoiceMini[]),
      isManagement.value
        ? $fetch<PendingChangeRequest[]>('/api/change-requests').catch(() => [])
        : Promise.resolve([] as PendingChangeRequest[]),
    ])
    const allCourses = Array.isArray(courseRes) ? courseRes : []
    if (isPureLecturer) {
      courses.value = allCourses.filter(
        (c) =>
          (c.lecturerId === user.value?.id ||
            Boolean(c.sessions?.some((s) => s.lecturerId === user.value?.id))) &&
          c.status !== 'draft',
      )
      openBoardCount.value = allCourses.filter(
        (c) => c.status === 'published' && !c.lecturerId,
      ).length
    } else {
      courses.value = allCourses
      openBoardCount.value = allCourses.filter(
        (c) => c.status === 'published' && !c.lecturerId,
      ).length
    }
    summary.value = summaryRes
    invoicedCourseIds.value = new Set(
      (Array.isArray(invRes) ? invRes : [])
        .filter((inv) => inv.status !== 'rejected' && inv.courseId)
        .map((inv) => inv.courseId as string),
    )
    pendingChangeRequestsCount.value = (Array.isArray(crRes) ? crRes : []).filter(
      (r) => r.status === 'pending',
    ).length
  } catch {
    courses.value = []
    openBoardCount.value = 0
    invoicedCourseIds.value = new Set()
    pendingChangeRequestsCount.value = 0
    summary.value = null
  } finally {
    loading.value = false
  }
}

onMounted(loadDashboard)

const activeCount = computed(
  () =>
    courses.value.filter(
      (c) =>
        c.status !== 'cancelled' &&
        (!isLecturer.value || c.status !== 'draft') &&
        (c.timeline === 'current' || c.timeline === 'upcoming'),
    ).length,
)

const upcomingCourses = computed(() =>
  courses.value
    .filter(
      (c) =>
        c.status !== 'cancelled' &&
        (!isLecturer.value || c.status !== 'draft') &&
        (c.timeline === 'current' || c.timeline === 'upcoming'),
    )
    .slice()
    .sort((a, b) => a.firstStartDate.localeCompare(b.firstStartDate))
    .slice(0, 6),
)

interface WorkflowTask {
  key: string
  label: string
  sub: string
  icon: string
  tone: 'blue' | 'sky' | 'mint' | 'yellow' | 'peach' | 'lilac' | 'pink'
  to?: string
  course?: CourseItem
}

const workflowTasks = computed<WorkflowTask[]>(() => {
  const tasks: WorkflowTask[] = []
  const today = formatBerlinDate()
  const activeAssigned = courses.value.filter(
    (c) => c.status === 'assigned' && (c.timeline === 'current' || c.timeline === 'upcoming'),
  )
  const missingAccess = activeAssigned.filter(
    (c) =>
      (c.accessType === 'company_credentials' && !c.credentialsProvided) ||
      (c.accessType === 'meeting_link' && !c.meetingLink),
  )

  if (isManagement.value) {
    const openCourses = courses.value.filter((c) => c.status === 'published' && !c.lecturerId)
    if (openCourses.length > 0) {
      tasks.push({
        key: 'mgmt-open-board',
        label: tr(
          `${openCourses.length} offene Stellenbörse-Kurse`,
          `${openCourses.length} open job-board courses`,
        ),
        sub: tr('Warten auf Übernahme oder Zuweisung', 'Awaiting claim or assignment'),
        icon: 'i-lucide-briefcase',
        tone: 'blue',
        to: '/board',
      })
    }
    if (missingAccess.length > 0) {
      tasks.push({
        key: 'mgmt-missing-access',
        label: tr(
          `${missingAccess.length}× Zugang / Link offen`,
          `${missingAccess.length}× access / link missing`,
        ),
        sub: missingAccess[0]!.title,
        icon: 'i-lucide-key-round',
        tone: 'peach',
        course: missingAccess[0],
      })
    }
    const openInv = summary.value?.openInvoicesCount ?? 0
    if (openInv > 0) {
      tasks.push({
        key: 'mgmt-open-invoices',
        label: tr(`${openInv} offene Rechnungen`, `${openInv} open invoices`),
        sub: tr('Prüfen, Fälligkeit setzen oder bezahlen', 'Review, set due date, or pay'),
        icon: 'i-lucide-receipt',
        tone: 'yellow',
        to: '/finance',
      })
    }
    if (pendingChangeRequestsCount.value > 0) {
      tasks.push({
        key: 'mgmt-change-requests',
        label: tr(
          `${pendingChangeRequestsCount.value} Änderungsanträge`,
          `${pendingChangeRequestsCount.value} change requests`,
        ),
        sub: tr('Fristnahe Firmen-Anfragen entscheiden', 'Review near-term company requests'),
        icon: 'i-lucide-git-pull-request',
        tone: 'pink',
        to: '/courses',
      })
    }
    return tasks
  }

  if (isLecturer.value) {
    const completedUninvoiced = courses.value.filter(
      (c) =>
        c.status === 'completed' &&
        !invoicedCourseIds.value.has(c.id) &&
        (resolveExpectedLecturerCourseFeeCents(c, user.value?.id) ?? 0) > 0,
    )
    if (completedUninvoiced.length > 0) {
      tasks.push({
        key: 'lec-invoice-due',
        label: tr(
          `${completedUninvoiced.length} Rechnung einreichen`,
          `${completedUninvoiced.length} invoice to submit`,
        ),
        sub: completedUninvoiced[0]!.title,
        icon: 'i-lucide-file-up',
        tone: 'mint',
        to: `/finance?invoiceCourseId=${encodeURIComponent(completedUninvoiced[0]!.id)}`,
      })
    }
    const startingSoon = activeAssigned.filter((c) => {
      const diff = daysBetweenBerlinDates(today, c.firstStartDate)
      return diff >= 0 && diff <= 7
    })
    if (startingSoon.length > 0) {
      tasks.push({
        key: 'lec-starting-soon',
        label: tr(
          `${startingSoon.length} Kursstart in ≤ 7 Tagen`,
          `${startingSoon.length} starting in ≤ 7 days`,
        ),
        sub: tr('Unterlagen & Zugang prüfen', 'Check materials & access'),
        icon: 'i-lucide-folder-open',
        tone: 'sky',
        to: '/materials',
      })
    }
    if (openBoardCount.value > 0) {
      tasks.push({
        key: 'lec-open-board',
        label: tr(
          `${openBoardCount.value} neue Ausschreibungen`,
          `${openBoardCount.value} open tenders`,
        ),
        sub: tr('In der Stellenbörse verfügbar', 'Available on the job board'),
        icon: 'i-lucide-briefcase',
        tone: 'blue',
        to: '/board',
      })
    }
    return tasks
  }

  if (missingAccess.length > 0) {
    tasks.push({
      key: 'comp-missing-access',
      label: tr(
        `${missingAccess.length}× Zugang / Link offen`,
        `${missingAccess.length}× access / link missing`,
      ),
      sub: missingAccess[0]!.title,
      icon: 'i-lucide-key-round',
      tone: 'peach',
      course: missingAccess[0],
    })
  }
  const completedCourses = courses.value.filter((c) => c.status === 'completed')
  if (completedCourses.length > 0) {
    tasks.push({
      key: 'comp-rate-lecturer',
      label: tr(
        `${completedCourses.length} abgeschlossene Kurse`,
        `${completedCourses.length} completed courses`,
      ),
      sub: tr('Dozenten-Bewertung prüfen oder abgeben', 'Check or submit lecturer rating'),
      icon: 'i-lucide-star',
      tone: 'yellow',
      course: completedCourses[0],
    })
  }
  const waitingForLecturer = courses.value.filter((c) => c.status === 'published' && !c.lecturerId)
  if (waitingForLecturer.length > 0) {
    tasks.push({
      key: 'comp-awaiting-lecturer',
      label: tr(
        `${waitingForLecturer.length} Kurse noch ohne Dozent`,
        `${waitingForLecturer.length} courses awaiting lecturer`,
      ),
      sub: tr('Offen in der Stellenbörse', 'Live on the job board'),
      icon: 'i-lucide-user-search',
      tone: 'blue',
      to: '/courses',
    })
  }
  return tasks
})

const fmtEur = (cents: number) => formatAmount(cents, 'EUR', { forceDisplayOnly: true }).primary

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
        value: fmtEur(s?.totalRevenueCents ?? 0),
        sub: allYearsLabel,
        icon: 'i-lucide-trending-up',
        tone: 'mint' as const,
        mono: true,
      },
      {
        label: t('dashboard.totalProfit'),
        value: fmtEur(s?.totalProfitCents ?? 0),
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
        value: fmtEur(s?.totalEarnedCents ?? 0),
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
      value: fmtEur(s?.totalSpendCents ?? 0),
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
      { to: '/logs', label: t('nav.logs'), icon: 'i-lucide-scroll-text', tone: 'peach' as const },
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
        tone: 'peach' as const,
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

const formatDateBadge = (ymd: string): { day: string; month: string } =>
  sharedFormatDateBadge(ymd, locale.value)

function openCourse(course: CourseItem) {
  selectedCourse.value = course
  detailOpen.value = true
}

function handleCourseUpdated(updated: CourseItem) {
  selectedCourse.value = updated
  loadDashboard()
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

    <!-- Role-Aware Workflow & Action Strip -->
    <section v-if="!loading && workflowTasks.length > 0" class="space-y-3">
      <div class="flex items-center justify-between gap-2">
        <h2 class="font-display text-base font-bold text-[var(--lum-fg)]">
          {{ tr('Workflow & Handlungsbedarf', 'Workflow & Action Needed') }}
        </h2>
        <span class="font-mono-num text-xs font-semibold text-[var(--lum-muted)]">
          {{ workflowTasks.length }}
        </span>
      </div>
      <div class="grid grid-cols-1 gap-3.5 @xl:grid-cols-2 @5xl:grid-cols-3">
        <template v-for="task in workflowTasks" :key="task.key">
          <NuxtLink
            v-if="task.to"
            :to="task.to"
            :class="`tone-${task.tone}`"
            class="surface-tile surface-tile-interactive group flex items-center gap-3.5 rounded-2xl p-4 focus-visible:ring-3 focus-visible:ring-[var(--lum-primary)]/35 focus-visible:outline-none"
          >
            <ToneAvatarOrb :icon="task.icon" :tone="task.tone" size="md" />
            <div class="min-w-0 flex-1">
              <p class="font-display truncate text-base font-bold text-[var(--lum-fg)]">
                {{ task.label }}
              </p>
              <p class="truncate text-sm text-[var(--lum-muted)]">
                {{ task.sub }}
              </p>
            </div>
            <UIcon
              name="i-lucide-arrow-right"
              class="size-4.5 shrink-0 text-[var(--tone)] transition-transform group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </NuxtLink>
          <button
            v-else-if="task.course"
            type="button"
            :class="`tone-${task.tone}`"
            class="surface-tile surface-tile-interactive group flex w-full cursor-pointer items-center gap-3.5 rounded-2xl p-4 text-left focus-visible:ring-3 focus-visible:ring-[var(--lum-primary)]/35 focus-visible:outline-none"
            @click="openCourse(task.course)"
          >
            <ToneAvatarOrb :icon="task.icon" :tone="task.tone" size="md" />
            <div class="min-w-0 flex-1">
              <p class="font-display truncate text-base font-bold text-[var(--lum-fg)]">
                {{ task.label }}
              </p>
              <p class="truncate text-sm text-[var(--lum-muted)]">
                {{ task.sub }}
              </p>
            </div>
            <UIcon
              name="i-lucide-arrow-right"
              class="size-4.5 shrink-0 text-[var(--tone)] transition-transform group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </button>
        </template>
      </div>
    </section>

    <!-- 12-Column Bento Row: Upcoming Sessions + Action Tiles -->
    <section class="grid grid-cols-1 gap-4 sm:gap-5 @4xl:grid-cols-12">
      <!-- Left: Upcoming Sessions Bento Card -->
      <div
        class="tone-sky surface-bento relative flex flex-col gap-4 overflow-hidden rounded-3xl p-4 sm:p-6 @4xl:col-span-7"
      >
        <div class="relative flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-3">
            <ToneAvatarOrb icon="i-lucide-calendar-days" tone="sky" size="md" />
            <div>
              <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">
                {{ locale === 'en' ? 'Next sessions' : 'Nächste Termine' }}
              </h2>
              <p class="text-sm text-[var(--lum-muted)]">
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
            size="sm"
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
          <ToneAvatarOrb icon="i-lucide-calendar" tone="sky" size="md" />
          <p class="text-sm font-medium text-[var(--lum-muted)]">
            {{ t('dashboard.noUpcoming') }}
          </p>
        </div>

        <div v-else class="relative flex flex-col gap-2.5">
          <button
            v-for="c in upcomingCourses.slice(0, 3)"
            :key="c.id"
            type="button"
            :class="`tone-${resolveAutoTone(c.labels?.[0] || c.templateId || c.title)}`"
            class="surface-tile surface-tile-interactive group flex w-full cursor-pointer items-center gap-3.5 rounded-2xl p-3.5 text-left focus-visible:ring-3 focus-visible:ring-[var(--lum-primary)]/35 focus-visible:outline-none"
            @click="openCourse(c)"
          >
            <div
              class="lum-orb flex size-13 shrink-0 flex-col items-center justify-center rounded-2xl leading-none ring-2 ring-[var(--lum-surface)]/80"
              aria-hidden="true"
            >
              <span class="font-mono-num text-base font-bold">
                {{ formatDateBadge(c.firstStartDate).day }}
              </span>
              <span class="mt-0.5 text-xs font-bold tracking-wide opacity-90">
                {{ formatDateBadge(c.firstStartDate).month }}
              </span>
            </div>

            <div class="min-w-0 flex-1 space-y-1.5">
              <p
                class="font-display truncate text-base font-bold text-[var(--lum-fg)] transition-colors group-hover:text-[var(--lum-primary)]"
              >
                {{ c.title }}
              </p>
              <div class="flex flex-wrap items-center gap-2">
                <CompanyToneBadge
                  :name="c.companyName"
                  :code="c.companyCode"
                  :tone="c.companyTone"
                />
                <span class="font-mono-num text-xs font-medium text-[var(--lum-muted)]">
                  {{ c.courseCode }}
                </span>
              </div>
            </div>

            <span
              class="lum-pill-tone font-mono-num hidden shrink-0 items-center rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap sm:inline-flex"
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
          class="surface-tile surface-tile-interactive group relative flex gap-3 overflow-hidden rounded-3xl p-4 focus-visible:ring-3 focus-visible:ring-[var(--lum-primary)]/35 focus-visible:outline-none sm:p-5"
        >
          <template v-if="idx === quickLinks.length - 1">
            <div class="relative flex min-w-0 items-center gap-3">
              <ToneAvatarOrb :icon="item.icon" :tone="item.tone" size="md" />
              <span class="font-display truncate text-base font-bold text-[var(--lum-fg)]">
                {{ item.label }}
              </span>
            </div>
            <UIcon
              name="i-lucide-arrow-up-right"
              class="relative size-4.5 shrink-0 text-[var(--lum-muted)] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[var(--lum-primary)]"
              aria-hidden="true"
            />
          </template>

          <template v-else>
            <div class="relative flex items-start justify-between gap-2">
              <ToneAvatarOrb :icon="item.icon" :tone="item.tone" size="md" />
              <UIcon
                name="i-lucide-arrow-up-right"
                class="size-4.5 shrink-0 text-[var(--lum-muted)] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[var(--tone)]"
                aria-hidden="true"
              />
            </div>
            <span
              class="font-display relative min-w-0 text-base leading-snug font-bold break-words text-[var(--lum-fg)]"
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
      @updated="handleCourseUpdated"
      @cloned="loadDashboard"
      @deleted="loadDashboard"
      @edit="handleEditFromDetail"
      @request-change="
        (p) =>
          navigateTo({
            path: '/courses',
            query: { requestChangeCourseId: p.courseId, requestType: p.requestType },
          })
      "
    />
  </div>
</template>
