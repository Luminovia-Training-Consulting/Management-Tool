<script setup lang="ts">
import { euroToCentsSchema, type LuminoviaTone } from '#shared/schemas/common'
import { formatEuroCents } from '#shared/utils/money'
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'
import type {
  FinanceChartAdminPerCompany,
  FinanceChartAdminPerLecturer,
  FinanceChartSummary,
} from '~/components/organisms/FinanceAnalyticsCharts.vue'
import type { InvoiceItem } from '~/components/organisms/InvoiceTableSlideover.vue'
import { formatApiError } from '~/utils/error'

interface CompanyPerLecturer {
  lecturerId: string
  lecturerName: string
  lecturerAvatarFileId?: string | null
  coursesCount: number
  taughtDays: number
  avgRating: number | null
  ratingCount: number
}

interface LecturerOption {
  id: string
  name: string
  email: string
}

const { locale, t } = useLocale()
const tr = (de: string, en: string) => (locale.value === 'en' ? en : de)
const { user, isManagement, isLecturer, isCompany, isDualLecturer } = useAuthSession()
const route = useRoute()
const toast = useToast()

const SENTINEL_NONE = '__none__'
const financeScope = ref<'platform' | 'personal'>('platform')
const selectedYear = ref('all')

const isPersonalLecturerView = computed(
  () =>
    isLecturer.value ||
    (isManagement.value && isDualLecturer.value && financeScope.value === 'personal'),
)
const isPlatformManagementView = computed(() => isManagement.value && !isPersonalLecturerView.value)
const canSubmitInvoices = computed(() => isLecturer.value || isManagement.value)

const yearOptions = computed(() => [
  { label: t('finance.allYears'), value: 'all' },
  { label: '2026', value: '2026' },
  { label: '2027', value: '2027' },
  { label: '2028', value: '2028' },
])

const loading = ref(true)
const summary = ref<FinanceChartSummary | null>(null)
const invoices = ref<InvoiceItem[]>([])
const selectableCourses = ref<CourseItem[]>([])
const adminLecturers = ref<LecturerOption[]>([])

const uploadOpen = ref(false)
const uploading = ref(false)
const invoiceNumber = ref('')
const invoiceAmountEuro = ref('')
const invoiceDueDate = ref('')
const invoiceCourseId = ref<string>(SENTINEL_NONE)
const invoiceLecturerId = ref<string>(SENTINEL_NONE)
const invoiceNotes = ref('')
const invoiceFile = ref<File | null>(null)
const lastAutoAmount = ref('')
const lastAutoNumber = ref('')

function formatFeeEuroInput(cents: number): string {
  return (cents / 100).toFixed(2).replace('.', locale.value === 'de' ? ',' : '.')
}

function buildSuggestedInvoiceNumber(course: CourseItem): string {
  const yearPart = course.firstStartDate?.slice(0, 4) || String(new Date().getFullYear())
  const suffix =
    course.courseCode.split('-').pop() || String(invoices.value.length + 1).padStart(3, '0')
  return `RE-${yearPart}-${suffix}`
}

const displayedInvoices = computed(() =>
  isManagement.value && isDualLecturer.value && financeScope.value === 'personal'
    ? invoices.value.filter((inv) => inv.lecturerId === user.value?.id)
    : invoices.value,
)

const invoicedCourseIds = computed(
  () =>
    new Set(invoices.value.map((inv) => inv.courseId).filter((id): id is string => Boolean(id))),
)

const eligibleCourses = computed(() =>
  selectableCourses.value.filter((c) => {
    if (c.status !== 'assigned' && c.status !== 'completed') return false
    if (isPersonalLecturerView.value && user.value?.id) {
      return !c.lecturerId || c.lecturerId === user.value.id
    }
    return true
  }),
)

const courseOptions = computed(() => {
  const suffix = tr('(Bereits abgerechnet)', '(Already invoiced)')
  return [
    { label: tr('— Kein Kurs verknüpft —', '— No linked course —'), value: SENTINEL_NONE },
    ...eligibleCourses.value.map((c) => {
      const taken = invoicedCourseIds.value.has(c.id)
      return {
        label: taken ? `${c.courseCode} · ${c.title} ${suffix}` : `${c.courseCode} · ${c.title}`,
        value: c.id,
        disabled: taken,
      }
    }),
  ]
})

const lecturerOptions = computed(() => [
  { label: tr('— Dozent wählen —', '— Select lecturer —'), value: SENTINEL_NONE },
  ...adminLecturers.value.map((l) => ({ label: `${l.name} (${l.email})`, value: l.id })),
])

watch(invoiceCourseId, (courseId) => {
  if (courseId === SENTINEL_NONE) return
  const matched = selectableCourses.value.find((c) => c.id === courseId)
  if (!matched) return
  if (
    typeof matched.lecturerFeeCents === 'number' &&
    (!invoiceAmountEuro.value.trim() || invoiceAmountEuro.value === lastAutoAmount.value)
  ) {
    const formatted = formatFeeEuroInput(matched.lecturerFeeCents)
    invoiceAmountEuro.value = formatted
    lastAutoAmount.value = formatted
  }
  if (!invoiceNumber.value.trim() || invoiceNumber.value === lastAutoNumber.value) {
    const suggested = buildSuggestedInvoiceNumber(matched)
    invoiceNumber.value = suggested
    lastAutoNumber.value = suggested
  }
  if (isPlatformManagementView.value && matched.lecturerId) {
    invoiceLecturerId.value = matched.lecturerId
  }
})

async function loadFinance() {
  loading.value = true
  try {
    const query: Record<string, string | number> = {}
    if (selectedYear.value !== 'all') query.year = Number(selectedYear.value)
    if (isManagement.value && isDualLecturer.value && financeScope.value === 'personal') {
      query.scope = 'personal'
    }

    const reqs: Promise<unknown>[] = [
      $fetch<FinanceChartSummary>('/api/finance/summary', {
        query: Object.keys(query).length > 0 ? query : undefined,
      }),
    ]
    if (isManagement.value || isLecturer.value) {
      reqs.push($fetch<InvoiceItem[]>('/api/invoices').catch(() => []))
    }
    if (isLecturer.value) {
      reqs.push($fetch<CourseItem[]>('/api/courses', { query: { scope: 'mine' } }).catch(() => []))
    } else if (isManagement.value) {
      reqs.push($fetch<CourseItem[]>('/api/courses').catch(() => []))
      reqs.push($fetch<LecturerOption[]>('/api/lecturers').catch(() => []))
    }
    const [sumRes, invRes, cRes, lecRes] = await Promise.all(reqs)
    summary.value = sumRes as FinanceChartSummary
    if (isManagement.value || isLecturer.value) {
      invoices.value = Array.isArray(invRes) ? (invRes as InvoiceItem[]) : []
      selectableCourses.value = Array.isArray(cRes) ? (cRes as CourseItem[]) : []
    }
    if (isManagement.value) {
      adminLecturers.value = Array.isArray(lecRes) ? (lecRes as LecturerOption[]) : []
    }
  } catch {
    summary.value = null
  } finally {
    loading.value = false
  }
}

onMounted(async () => {
  await loadFinance()
  const rawCourseId = route.query.invoiceCourseId
  if (canSubmitInvoices.value && typeof rawCourseId === 'string' && rawCourseId.trim()) {
    const matched = selectableCourses.value.find((c) => c.id === rawCourseId.trim())
    if (matched && !invoicedCourseIds.value.has(matched.id)) {
      if (isManagement.value && isDualLecturer.value && matched.lecturerId === user.value?.id) {
        financeScope.value = 'personal'
      }
      openUploadModal()
      invoiceCourseId.value = matched.id
      if (isPlatformManagementView.value && matched.lecturerId) {
        invoiceLecturerId.value = matched.lecturerId
      }
      if (typeof matched.lecturerFeeCents === 'number') {
        const formatted = formatFeeEuroInput(matched.lecturerFeeCents)
        invoiceAmountEuro.value = formatted
        lastAutoAmount.value = formatted
      }
    }
  }
})

watch([selectedYear, financeScope], loadFinance)

const kpis = computed(() => {
  const s = summary.value
  const avg =
    s?.avgRating !== null && s?.avgRating !== undefined ? `${s.avgRating.toFixed(1)}/5` : '–'
  if (s?.role === 'admin' || (isPlatformManagementView.value && !s)) {
    return [
      {
        label: t('finance.revenue'),
        value: formatEuroCents(s?.totalRevenueCents ?? 0, locale.value),
        icon: 'i-lucide-trending-up',
        tone: 'blue' as const,
      },
      {
        label: t('finance.lecturerCost'),
        value: formatEuroCents(s?.totalLecturerFeesCents ?? 0, locale.value),
        icon: 'i-lucide-users',
        tone: 'sky' as const,
      },
      {
        label: t('finance.profit'),
        value: formatEuroCents(s?.totalProfitCents ?? 0, locale.value),
        icon: 'i-lucide-wallet',
        tone: 'mint' as const,
      },
      {
        label: t('dashboard.openInvoices'),
        value: s?.openInvoicesCount ?? 0,
        sub: formatEuroCents(s?.openInvoicesCents ?? 0, locale.value),
        icon: 'i-lucide-file-text',
        tone: 'yellow' as const,
      },
    ]
  }
  if (s?.role === 'lecturer' || isPersonalLecturerView.value) {
    return [
      {
        label: t('dashboard.totalEarnings'),
        value: formatEuroCents(s?.totalEarnedCents ?? 0, locale.value),
        icon: 'i-lucide-wallet',
        tone: 'mint' as const,
      },
      {
        label: t('statuses.paid'),
        value: formatEuroCents(s?.paidCents ?? 0, locale.value),
        icon: 'i-lucide-check-circle',
        tone: 'blue' as const,
      },
      {
        label: t('dashboard.openInvoices'),
        value: formatEuroCents(s?.openInvoicesCents ?? 0, locale.value),
        icon: 'i-lucide-clock',
        tone: 'yellow' as const,
      },
      {
        label: t('dashboard.avgRating'),
        value: avg,
        icon: 'i-lucide-star',
        tone: 'lilac' as const,
      },
    ]
  }
  return [
    {
      label: t('dashboard.totalCost'),
      value: formatEuroCents(s?.totalSpendCents ?? 0, locale.value),
      icon: 'i-lucide-wallet',
      tone: 'blue' as const,
    },
    {
      label: t('finance.coursesCount'),
      value: s?.totalCourses ?? 0,
      icon: 'i-lucide-book-open',
      tone: 'mint' as const,
    },
    {
      label: t('dashboard.upcomingCourses'),
      value: s?.upcomingCourses ?? 0,
      icon: 'i-lucide-calendar-days',
      tone: 'sky' as const,
    },
    { label: t('dashboard.avgRating'), value: avg, icon: 'i-lucide-star', tone: 'yellow' as const },
  ]
})

function onPdfSelected(event: Event) {
  const input = event.target as HTMLInputElement
  invoiceFile.value = input.files?.[0] ?? null
}

function openUploadModal() {
  invoiceNumber.value = ''
  invoiceAmountEuro.value = ''
  invoiceDueDate.value = ''
  lastAutoAmount.value = ''
  lastAutoNumber.value = ''
  invoiceCourseId.value = SENTINEL_NONE
  invoiceLecturerId.value = isPersonalLecturerView.value
    ? (user.value?.id ?? SENTINEL_NONE)
    : (adminLecturers.value[0]?.id ?? SENTINEL_NONE)
  invoiceNotes.value = ''
  invoiceFile.value = null
  uploadOpen.value = true
}

async function submitInvoice() {
  const parsedAmount = euroToCentsSchema.safeParse(invoiceAmountEuro.value)
  if (!invoiceNumber.value.trim() || !parsedAmount.success || parsedAmount.data <= 0) {
    toast.add({
      color: 'error',
      title: tr(
        'Bitte Rechnungsnummer und gültigen Betrag eingeben.',
        'Enter invoice number and valid Euro amount.',
      ),
    })
    return
  }
  if (
    invoiceCourseId.value !== SENTINEL_NONE &&
    invoicedCourseIds.value.has(invoiceCourseId.value)
  ) {
    toast.add({
      color: 'error',
      title: tr(
        'Für diesen Kurs wurde bereits eine Rechnung eingereicht.',
        'An invoice has already been submitted for this course.',
      ),
    })
    return
  }
  if (isPlatformManagementView.value && invoiceLecturerId.value === SENTINEL_NONE) {
    toast.add({
      color: 'error',
      title: tr(
        'Bitte wähle einen Dozenten für diese Rechnung aus.',
        'Please select a lecturer for this invoice.',
      ),
    })
    return
  }

  uploading.value = true
  try {
    let fileId: string | null = null
    if (invoiceFile.value) {
      const fd = new FormData()
      fd.append('file', invoiceFile.value)
      fd.append('category', 'invoice')
      fd.append('label', invoiceNumber.value.trim())
      if (invoiceCourseId.value !== SENTINEL_NONE) fd.append('courseId', invoiceCourseId.value)
      const uploaded = await $fetch<{ id: string }>('/api/files/upload', {
        method: 'POST',
        body: fd,
      })
      fileId = uploaded.id
    }

    const effectiveLecturerId = isPersonalLecturerView.value
      ? user.value?.id
      : invoiceLecturerId.value !== SENTINEL_NONE
        ? invoiceLecturerId.value
        : undefined

    await $fetch('/api/invoices', {
      method: 'POST',
      body: {
        invoiceNumber: invoiceNumber.value.trim(),
        courseId: invoiceCourseId.value === SENTINEL_NONE ? null : invoiceCourseId.value,
        fileId,
        amountCents: parsedAmount.data,
        dueDate: invoiceDueDate.value.trim() || null,
        notes: invoiceNotes.value.trim(),
        ...(isManagement.value && effectiveLecturerId ? { lecturerId: effectiveLecturerId } : {}),
      },
    })

    toast.add({ color: 'success', title: t('finance.invoiceUploaded') })
    uploadOpen.value = false
    await loadFinance()
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    uploading.value = false
  }
}

const adminPerLecturer = computed<FinanceChartAdminPerLecturer[]>(() =>
  summary.value?.role === 'admin'
    ? ((summary.value?.perLecturer ?? []) as FinanceChartAdminPerLecturer[])
    : [],
)
const companyPerLecturer = computed<CompanyPerLecturer[]>(() =>
  isCompany.value ? ((summary.value?.perLecturer ?? []) as CompanyPerLecturer[]) : [],
)
const LECTURER_TONES: readonly LuminoviaTone[] = ['blue', 'mint', 'lilac', 'sky', 'peach', 'yellow']
const lecturerTone = (index: number): LuminoviaTone =>
  LECTURER_TONES[index % LECTURER_TONES.length] ?? 'blue'
const profitSharePercent = (row: FinanceChartAdminPerCompany): number =>
  !row.totalSpendCents || row.totalSpendCents <= 0
    ? 0
    : Math.max(0, Math.min(100, (row.totalProfitCents / row.totalSpendCents) * 100))
</script>

<template>
  <div class="space-y-6">
    <PageHeroBanner
      :eyebrow="t('finance.eyebrow')"
      :title="t('finance.title')"
      :subtitle="t('finance.subtitle')"
      tone="mint"
    >
      <template #actions>
        <USelect v-model="selectedYear" :items="yearOptions" value-key="value" class="w-36" />
        <UButton
          to="/api/export/finance"
          external
          color="neutral"
          variant="outline"
          icon="i-lucide-file-down"
        >
          {{ t('finance.exportJson') }}
        </UButton>
        <UButton
          v-if="canSubmitInvoices"
          class="btn-brand-gradient"
          icon="i-lucide-file-up"
          @click="openUploadModal"
        >
          {{ t('finance.uploadInvoice') }}
        </UButton>
      </template>
    </PageHeroBanner>

    <!-- Dual-Role Segmented Glass Switch -->
    <div
      v-if="isManagement && isDualLecturer"
      class="lum-glass-panel inline-flex flex-wrap items-center gap-1.5 rounded-full p-1.5"
    >
      <button
        type="button"
        class="inline-flex cursor-pointer items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition-all"
        :class="
          financeScope === 'platform'
            ? 'btn-brand-gradient text-white shadow-xs'
            : 'text-[var(--lum-muted)] hover:bg-[var(--lum-surface-muted)] hover:text-[var(--lum-fg)]'
        "
        @click="financeScope = 'platform'"
      >
        <UIcon name="i-lucide-building-2" class="size-3.5" aria-hidden="true" />
        {{ tr('Plattform-Gesamt', 'Platform Total') }}
      </button>
      <button
        type="button"
        class="inline-flex cursor-pointer items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition-all"
        :class="
          financeScope === 'personal'
            ? 'btn-brand-gradient text-white shadow-xs'
            : 'text-[var(--lum-muted)] hover:bg-[var(--lum-surface-muted)] hover:text-[var(--lum-fg)]'
        "
        @click="financeScope = 'personal'"
      >
        <UIcon name="i-lucide-graduation-cap" class="size-3.5" aria-hidden="true" />
        {{ tr('Meine Dozenten-Finanzen', 'My Lecturer Finances') }}
      </button>
    </div>

    <UAlert
      v-if="isCompany"
      color="info"
      variant="subtle"
      icon="i-lucide-shield-check"
      class="rounded-2xl"
      :title="
        tr(
          'Übersicht deiner Kursausgaben & Dozentenbewertungen',
          'Your course spend & lecturer evaluations',
        )
      "
      :description="
        tr(
          'Honorare und Auszahlungsrechnungen sind vertraulich und ausschließlich zwischen Dozenten und Management sichtbar.',
          'Payout invoices and internal fees are strictly private between lecturers and management.',
        )
      "
    />

    <!-- KPI Row -->
    <section class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <template v-if="loading">
        <div v-for="i in 4" :key="i" class="lum-card h-28 p-5">
          <div class="shimmer-bar h-4 w-24 rounded" />
          <div class="shimmer-bar mt-4 h-7 w-28 rounded" />
        </div>
      </template>
      <KpiToneTile
        v-for="kpi in kpis"
        v-else
        :key="kpi.label"
        :label="kpi.label"
        :value="kpi.value"
        :sub="'sub' in kpi ? kpi.sub : undefined"
        :icon="kpi.icon"
        :tone="kpi.tone"
        mono
      />
    </section>

    <!-- 2027 Luminous Glass SVG Analytics & Charts -->
    <FinanceAnalyticsCharts v-if="!loading && summary" :summary="summary" />

    <!-- Management Per-Lecturer Breakdown -->
    <section v-if="summary?.role === 'admin' && adminPerLecturer.length > 0" class="space-y-3">
      <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">
        {{ t('finance.perLecturer') }}
      </h2>
      <div
        role="region"
        :aria-label="t('finance.perLecturer')"
        class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
      >
        <article
          v-for="(row, idx) in adminPerLecturer"
          :key="row.lecturerId"
          :class="`tone-${lecturerTone(idx)}`"
          class="surface-bento surface-bento-interactive relative flex h-full flex-col justify-between gap-4 overflow-hidden rounded-3xl p-5"
        >
          <span
            class="pointer-events-none absolute -top-10 -right-10 size-32 rounded-full opacity-18 blur-2xl"
            style="background: var(--tone)"
            aria-hidden="true"
          />
          <div class="relative space-y-3">
            <div class="flex items-start gap-3">
              <ToneAvatarOrb
                :name="row.lecturerName"
                :avatar-file-id="row.lecturerAvatarFileId ?? null"
                :tone="lecturerTone(idx)"
                size="lg"
              />
              <div class="min-w-0 flex-1">
                <div class="font-display truncate text-base font-bold text-[var(--lum-fg)]">
                  {{ row.lecturerName }}
                </div>
                <div class="font-mono-num truncate text-xs text-[var(--lum-muted)]">
                  {{ row.lecturerEmail }}
                </div>
                <div class="mt-1.5">
                  <StarRatingInput :model-value="row.avgRating ?? 0" readonly size="sm" />
                </div>
              </div>
            </div>
            <div class="space-y-1.5">
              <div class="flex items-center justify-between text-xs">
                <span class="font-semibold text-[var(--lum-muted)]">{{
                  t('finance.utilization')
                }}</span>
                <span class="font-mono-num font-bold text-[var(--tone)]"
                  >{{ row.utilizationPercent.toFixed(1) }}%</span
                >
              </div>
              <div
                role="progressbar"
                :aria-valuenow="Math.round(Math.min(100, Math.max(0, row.utilizationPercent)))"
                aria-valuemin="0"
                aria-valuemax="100"
                :aria-label="`${row.lecturerName} — ${t('finance.utilization')}`"
                class="h-2.5 w-full overflow-hidden rounded-full bg-[var(--lum-surface)]/80 ring-1 ring-[var(--lum-hairline)]/60"
              >
                <div
                  class="h-full rounded-full transition-all duration-300"
                  :style="{
                    width: `${Math.min(100, Math.max(0, row.utilizationPercent))}%`,
                    background:
                      'linear-gradient(90deg, var(--tone), color-mix(in oklab, var(--tone) 68%, var(--lum-primary)))',
                  }"
                />
              </div>
            </div>
          </div>
          <div class="relative grid grid-cols-2 gap-2.5">
            <div
              v-for="m in [
                { label: t('finance.coursesCount'), text: String(row.coursesCount) },
                { label: t('finance.daysCount'), text: String(row.taughtDays) },
              ]"
              :key="m.label"
              class="lum-subtile rounded-2xl p-3"
            >
              <div
                class="text-[10px] font-semibold tracking-wide text-[var(--lum-muted)] uppercase"
              >
                {{ m.label }}
              </div>
              <div class="font-mono-num mt-0.5 text-sm font-bold text-[var(--lum-fg)]">
                {{ m.text }}
              </div>
            </div>
            <div
              v-for="m in [
                { label: t('finance.lecturerCost'), cents: row.totalFeeCents, muted: false },
                { label: t('statuses.paid'), cents: row.paidCents, muted: true },
              ]"
              :key="m.label"
              class="lum-subtile rounded-2xl p-3"
            >
              <div
                class="text-[10px] font-semibold tracking-wide text-[var(--lum-muted)] uppercase"
              >
                {{ m.label }}
              </div>
              <div class="mt-0.5"><MoneyText :cents="m.cents" :muted="m.muted" /></div>
            </div>
          </div>
        </article>
      </div>
    </section>

    <!-- Management Per-Company Breakdown -->
    <section
      v-if="summary?.role === 'admin' && (summary?.perCompany?.length ?? 0) > 0"
      class="space-y-3"
    >
      <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">
        {{ t('finance.perCompany') }}
      </h2>
      <div
        role="region"
        :aria-label="t('finance.perCompany')"
        class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
      >
        <article
          v-for="row in summary?.perCompany ?? []"
          :key="row.companyId"
          :class="`tone-${row.labelTone}`"
          class="surface-tile surface-tile-interactive relative flex h-full flex-col justify-between gap-4 overflow-hidden rounded-3xl p-5"
        >
          <span
            class="pointer-events-none absolute -top-10 -right-10 size-32 rounded-full opacity-20 blur-2xl"
            style="background: var(--tone)"
            aria-hidden="true"
          />
          <div class="relative flex items-start justify-between gap-3">
            <div class="flex min-w-0 items-center gap-3">
              <ToneAvatarOrb
                :code="row.companyCode"
                :avatar-file-id="row.logoFileId ?? null"
                :tone="row.labelTone"
                size="lg"
              />
              <div class="min-w-0">
                <CompanyToneBadge
                  :name="row.companyName"
                  :code="row.companyCode"
                  :tone="row.labelTone"
                />
              </div>
            </div>
            <span
              class="lum-pill-tone font-mono-num shrink-0 rounded-full px-2.5 py-1 text-xs font-bold whitespace-nowrap"
            >
              {{ row.coursesCount }} {{ t('finance.coursesCount') }}
            </span>
          </div>
          <div class="relative grid grid-cols-2 gap-2.5">
            <div class="lum-subtile rounded-2xl p-3">
              <div
                class="text-[10px] font-semibold tracking-wide text-[var(--lum-muted)] uppercase"
              >
                {{ t('finance.revenue') }}
              </div>
              <div class="mt-0.5"><MoneyText :cents="row.totalSpendCents" /></div>
            </div>
            <div class="lum-subtile rounded-2xl p-3">
              <div
                class="text-[10px] font-semibold tracking-wide text-[var(--lum-muted)] uppercase"
              >
                {{ t('finance.profit') }}
              </div>
              <div class="mt-0.5">
                <MoneyText :cents="row.totalProfitCents" class="text-[var(--lum-success)]" />
              </div>
            </div>
          </div>
          <div class="relative space-y-1.5">
            <div class="flex items-center justify-between text-xs">
              <span class="font-semibold text-[var(--lum-muted)]">{{ t('finance.profit') }}</span>
              <span class="font-mono-num font-bold text-[var(--lum-success)]"
                >{{ profitSharePercent(row).toFixed(1) }}%</span
              >
            </div>
            <div
              role="progressbar"
              :aria-valuenow="Math.round(profitSharePercent(row))"
              aria-valuemin="0"
              aria-valuemax="100"
              :aria-label="`${row.companyName} — ${t('finance.profit')}`"
              class="h-2.5 w-full overflow-hidden rounded-full bg-[var(--lum-surface)]/80 ring-1 ring-[var(--lum-hairline)]/60"
            >
              <div
                class="h-full rounded-full transition-all duration-300"
                :style="{
                  width: `${profitSharePercent(row)}%`,
                  background: 'linear-gradient(90deg, var(--tone), var(--lum-success))',
                }"
              />
            </div>
          </div>
        </article>
      </div>
    </section>

    <!-- Company Per-Lecturer Breakdown (STRICTLY NO FEES/MARGIN) -->
    <section v-if="isCompany && companyPerLecturer.length > 0" class="space-y-3">
      <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">
        {{ t('finance.perLecturer') }}
      </h2>
      <div
        role="region"
        :aria-label="t('finance.perLecturer')"
        class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
      >
        <article
          v-for="(row, idx) in companyPerLecturer"
          :key="row.lecturerId"
          :class="`tone-${lecturerTone(idx)}`"
          class="surface-bento surface-bento-interactive relative flex h-full flex-col justify-between gap-4 overflow-hidden rounded-3xl p-5"
        >
          <span
            class="pointer-events-none absolute -top-10 -right-10 size-32 rounded-full opacity-18 blur-2xl"
            style="background: var(--tone)"
            aria-hidden="true"
          />
          <div class="relative flex items-start gap-3">
            <ToneAvatarOrb
              :name="row.lecturerName"
              :avatar-file-id="row.lecturerAvatarFileId ?? null"
              :tone="lecturerTone(idx)"
              size="lg"
            />
            <div class="min-w-0 flex-1 space-y-1.5">
              <div class="font-display truncate text-base font-bold text-[var(--lum-fg)]">
                {{ row.lecturerName }}
              </div>
              <StarRatingInput :model-value="row.avgRating ?? 0" readonly size="sm" />
            </div>
          </div>
          <div class="relative grid grid-cols-2 gap-2.5">
            <div class="lum-subtile rounded-2xl p-3">
              <div
                class="text-[10px] font-semibold tracking-wide text-[var(--lum-muted)] uppercase"
              >
                {{ t('finance.coursesCount') }}
              </div>
              <div class="font-mono-num mt-0.5 text-sm font-bold text-[var(--lum-fg)]">
                {{ row.coursesCount }}
              </div>
            </div>
            <div class="lum-subtile rounded-2xl p-3">
              <div
                class="text-[10px] font-semibold tracking-wide text-[var(--lum-muted)] uppercase"
              >
                {{ t('finance.daysCount') }}
              </div>
              <div class="font-mono-num mt-0.5 text-sm font-bold text-[var(--lum-fg)]">
                {{ row.taughtDays }}
              </div>
            </div>
          </div>
        </article>
      </div>
    </section>

    <!-- Invoices Table + Slideover -->
    <section v-if="isManagement || isLecturer" class="space-y-3">
      <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">
        {{ tr('Rechnungen', 'Invoices') }}
      </h2>
      <InvoiceTableSlideover
        :invoices="displayedInvoices"
        :loading="loading"
        :personal-view="isPersonalLecturerView"
        @updated="loadFinance"
      />
    </section>

    <!-- Streamlined 1-Invoice-per-Course Upload Modal -->
    <UModal v-model:open="uploadOpen" :title="t('finance.uploadInvoice')">
      <template #body>
        <div class="space-y-4">
          <p class="lum-subtile rounded-2xl px-3.5 py-2.5 text-xs text-[var(--lum-muted)]">
            {{
              tr(
                '1 Rechnung pro Kurs: Kurs wählen (Betrag & Nummer werden vorausgefüllt) → PDF wählen → Hochladen.',
                '1 invoice per course: Select your course to auto-fill amount & invoice number, attach your PDF, and submit.',
              )
            }}
          </p>
          <UFormField v-if="isPlatformManagementView" :label="t('courses.lecturer')" required>
            <USelect
              v-model="invoiceLecturerId"
              :items="lecturerOptions"
              value-key="value"
              class="w-full"
            />
          </UFormField>
          <UFormField :label="t('finance.linkedCourse')">
            <USelect
              v-model="invoiceCourseId"
              :items="courseOptions"
              value-key="value"
              class="w-full"
            />
          </UFormField>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <UFormField :label="t('finance.invoiceNumber')" required>
              <UInput
                v-model="invoiceNumber"
                class="font-mono-num w-full"
                placeholder="RE-2027-001"
              />
            </UFormField>
            <UFormField :label="t('finance.amount')" required>
              <UInput
                v-model="invoiceAmountEuro"
                class="font-mono-num w-full"
                placeholder="1.450,00"
              />
            </UFormField>
          </div>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <UFormField :label="t('finance.pdfFile')">
              <input
                id="invoice-pdf-file"
                type="file"
                accept="application/pdf,.pdf"
                :aria-label="t('finance.pdfFile')"
                class="block w-full rounded-xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] px-3 py-2 text-xs text-[var(--lum-fg)] file:mr-3 file:rounded-lg file:border-0 file:bg-[var(--lum-accent)] file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-[var(--lum-primary)]"
                @change="onPdfSelected"
              />
            </UFormField>
            <UFormField :label="tr('Fälligkeitsdatum (optional)', 'Due date (optional)')">
              <UInput v-model="invoiceDueDate" type="date" class="font-mono-num w-full" />
            </UFormField>
          </div>
          <UFormField :label="t('common.notes')">
            <UTextarea v-model="invoiceNotes" :rows="2" class="w-full" />
          </UFormField>
        </div>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="outline" @click="uploadOpen = false">{{
            t('common.cancel')
          }}</UButton>
          <UButton
            color="primary"
            icon="i-lucide-upload"
            :loading="uploading"
            @click="submitInvoice"
            >{{ t('common.upload') }}</UButton
          >
        </div>
      </template>
    </UModal>
  </div>
</template>
