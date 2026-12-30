<script setup lang="ts">
import { euroToCentsSchema, type LuminoviaTone } from '#shared/schemas/common'
import { formatEuroCents } from '#shared/utils/money'
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'
import type { InvoiceItem } from '~/components/organisms/InvoiceTableSlideover.vue'

interface AdminPerLecturer {
  lecturerId: string
  lecturerName: string
  lecturerEmail: string
  coursesCount: number
  taughtDays: number
  totalFeeCents: number
  paidCents: number
  openInvoicesCents: number
  utilizationPercent: number
  avgRating: number | null
  ratingCount: number
}

interface AdminPerCompany {
  companyId: string
  companyName: string
  companyCode: string
  labelTone: LuminoviaTone
  coursesCount: number
  totalSpendCents: number
  totalProfitCents: number
}

interface CompanyPerLecturer {
  lecturerId: string
  lecturerName: string
  coursesCount: number
  taughtDays: number
  avgRating: number | null
  ratingCount: number
}

interface FinanceSummary {
  role: 'admin' | 'lecturer' | 'company'
  year: number | null
  totalCourses: number
  avgRating: number | null
  totalRevenueCents?: number
  totalLecturerFeesCents?: number
  totalProfitCents?: number
  openInvoicesCount?: number
  openInvoicesCents?: number
  paidInvoicesCents?: number
  perLecturer?: Array<AdminPerLecturer | CompanyPerLecturer>
  perCompany?: AdminPerCompany[]
  totalEarnedCents?: number
  paidCents?: number
  taughtDays?: number
  utilizationPercent?: number
  totalSpendCents?: number
  upcomingCourses?: number
}

const { locale, t } = useLocale()
const { isAdmin, isLecturer, isCompany } = useAuthSession()
const route = useRoute()
const toast = useToast()

const SENTINEL_NONE = '__none__'

const selectedYear = ref('all')
const yearOptions = computed(() => [
  { label: t('finance.allYears'), value: 'all' },
  { label: '2026', value: '2026' },
  { label: '2027', value: '2027' },
  { label: '2028', value: '2028' },
])

const loading = ref(true)
const summary = ref<FinanceSummary | null>(null)
const invoices = ref<InvoiceItem[]>([])
const lecturerCourses = ref<CourseItem[]>([])

// Upload Invoice modal (lecturer)
const uploadOpen = ref(false)
const uploading = ref(false)
const invoiceNumber = ref('')
const invoiceAmountEuro = ref('')
const invoiceCourseId = ref<string>(SENTINEL_NONE)
const invoiceNotes = ref('')
const invoiceFile = ref<File | null>(null)

function formatFeeEuroInput(cents: number): string {
  return (cents / 100).toFixed(2).replace('.', locale.value === 'de' ? ',' : '.')
}

const courseOptions = computed(() => [
  {
    label: locale.value === 'en' ? '— No linked course —' : '— Kein Kurs verknüpft —',
    value: SENTINEL_NONE,
  },
  ...lecturerCourses.value.map((c) => ({
    label: `${c.courseCode} · ${c.title}`,
    value: c.id,
  })),
])

watch(invoiceCourseId, (courseId) => {
  if (courseId === SENTINEL_NONE || invoiceAmountEuro.value.trim()) return
  const matched = lecturerCourses.value.find((c) => c.id === courseId)
  if (matched && typeof matched.lecturerFeeCents === 'number') {
    invoiceAmountEuro.value = formatFeeEuroInput(matched.lecturerFeeCents)
  }
})

async function loadFinance() {
  loading.value = true
  try {
    const reqs: Promise<unknown>[] = [
      $fetch<FinanceSummary>('/api/finance/summary', {
        query: selectedYear.value === 'all' ? undefined : { year: Number(selectedYear.value) },
      }),
    ]
    if (isAdmin.value || isLecturer.value) {
      reqs.push($fetch<InvoiceItem[]>('/api/invoices').catch(() => []))
    }
    if (isLecturer.value) {
      reqs.push($fetch<CourseItem[]>('/api/courses', { query: { scope: 'mine' } }).catch(() => []))
    }
    const [sumRes, invRes, cRes] = await Promise.all(reqs)
    summary.value = sumRes as FinanceSummary
    if (isAdmin.value || isLecturer.value) {
      invoices.value = Array.isArray(invRes) ? (invRes as InvoiceItem[]) : []
    }
    if (isLecturer.value) {
      lecturerCourses.value = Array.isArray(cRes) ? (cRes as CourseItem[]) : []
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
  if (isLecturer.value && typeof rawCourseId === 'string' && rawCourseId.trim()) {
    const matched = lecturerCourses.value.find((c) => c.id === rawCourseId.trim())
    if (matched) {
      openUploadModal()
      invoiceCourseId.value = matched.id
      if (typeof matched.lecturerFeeCents === 'number') {
        invoiceAmountEuro.value = formatFeeEuroInput(matched.lecturerFeeCents)
      }
    }
  }
})
watch(selectedYear, loadFinance)

const kpis = computed(() => {
  const s = summary.value
  const avg =
    s?.avgRating !== null && s?.avgRating !== undefined ? `${s.avgRating.toFixed(1)}/5` : '–'

  if (isAdmin.value) {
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

  if (isLecturer.value) {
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
    {
      label: t('dashboard.avgRating'),
      value: avg,
      icon: 'i-lucide-star',
      tone: 'yellow' as const,
    },
  ]
})

function onPdfSelected(event: Event) {
  const input = event.target as HTMLInputElement
  invoiceFile.value = input.files?.[0] ?? null
}

function openUploadModal() {
  invoiceNumber.value = ''
  invoiceAmountEuro.value = ''
  invoiceCourseId.value = SENTINEL_NONE
  invoiceNotes.value = ''
  invoiceFile.value = null
  uploadOpen.value = true
}

async function submitInvoice() {
  const parsedAmount = euroToCentsSchema.safeParse(invoiceAmountEuro.value)
  if (!invoiceNumber.value.trim() || !parsedAmount.success || parsedAmount.data <= 0) {
    toast.add({
      color: 'error',
      title:
        locale.value === 'en'
          ? 'Enter invoice number and valid Euro amount.'
          : 'Bitte Rechnungsnummer und gültigen Betrag eingeben.',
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
      if (invoiceCourseId.value !== SENTINEL_NONE) {
        fd.append('courseId', invoiceCourseId.value)
      }
      const uploaded = await $fetch<{ id: string }>('/api/files/upload', {
        method: 'POST',
        body: fd,
      })
      fileId = uploaded.id
    }

    await $fetch('/api/invoices', {
      method: 'POST',
      body: {
        invoiceNumber: invoiceNumber.value.trim(),
        courseId: invoiceCourseId.value === SENTINEL_NONE ? null : invoiceCourseId.value,
        fileId,
        amountCents: parsedAmount.data,
        notes: invoiceNotes.value.trim(),
      },
    })

    toast.add({ color: 'success', title: t('finance.invoiceUploaded') })
    uploadOpen.value = false
    await loadFinance()
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Upload failed' })
  } finally {
    uploading.value = false
  }
}

const adminPerLecturer = computed<AdminPerLecturer[]>(() =>
  isAdmin.value ? ((summary.value?.perLecturer ?? []) as AdminPerLecturer[]) : [],
)

const companyPerLecturer = computed<CompanyPerLecturer[]>(() =>
  isCompany.value ? ((summary.value?.perLecturer ?? []) as CompanyPerLecturer[]) : [],
)

const LECTURER_TONES: readonly LuminoviaTone[] = ['blue', 'mint', 'lilac', 'sky', 'peach', 'yellow']

function lecturerTone(index: number): LuminoviaTone {
  return LECTURER_TONES[index % LECTURER_TONES.length] ?? 'blue'
}

function profitSharePercent(row: AdminPerCompany): number {
  if (!row.totalSpendCents || row.totalSpendCents <= 0) return 0
  return Math.max(0, Math.min(100, (row.totalProfitCents / row.totalSpendCents) * 100))
}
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
          v-if="isLecturer"
          class="btn-brand-gradient"
          icon="i-lucide-file-up"
          @click="openUploadModal"
        >
          {{ t('finance.uploadInvoice') }}
        </UButton>
      </template>
    </PageHeroBanner>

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

    <!-- Lecturer Utilization Progress Bar -->
    <section
      v-if="isLecturer && summary"
      class="tone-sky surface-tile relative space-y-4 overflow-hidden rounded-3xl p-6"
    >
      <span
        class="pointer-events-none absolute -top-12 -right-12 size-40 rounded-full opacity-22 blur-2xl"
        style="background: var(--tone)"
        aria-hidden="true"
      />
      <div class="relative flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3">
          <ToneAvatarOrb icon="i-lucide-activity" tone="sky" size="lg" />
          <div>
            <h2 class="font-display text-base font-bold text-[var(--lum-fg)]">
              {{
                t('dashboard.utilization', {
                  year: selectedYear === 'all' ? t('finance.allYears') : selectedYear,
                })
              }}
            </h2>
            <p class="font-mono-num text-xs text-[var(--lum-muted)]">
              {{ summary.taughtDays ?? 0 }} / 220 {{ t('finance.daysCount') }}
            </p>
          </div>
        </div>
        <span class="lum-pill-tone font-mono-num rounded-full px-3 py-1 text-sm font-bold">
          {{ (summary.utilizationPercent ?? 0).toFixed(1) }}%
        </span>
      </div>
      <div class="relative">
        <UProgress
          :model-value="Math.min(100, summary.utilizationPercent ?? 0)"
          color="info"
          size="lg"
        />
      </div>
    </section>

    <!-- Admin Per-Lecturer Breakdown -->
    <section v-if="isAdmin && adminPerLecturer.length > 0" class="space-y-3">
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
              <ToneAvatarOrb :name="row.lecturerName" :tone="lecturerTone(idx)" size="lg" />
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
                <span class="font-mono-num font-bold text-[var(--tone)]">
                  {{ row.utilizationPercent.toFixed(1) }}%
                </span>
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
            <div class="lum-subtile rounded-2xl p-3">
              <div
                class="text-[10px] font-semibold tracking-wide text-[var(--lum-muted)] uppercase"
              >
                {{ t('finance.lecturerCost') }}
              </div>
              <div class="mt-0.5">
                <MoneyText :cents="row.totalFeeCents" />
              </div>
            </div>
            <div class="lum-subtile rounded-2xl p-3">
              <div
                class="text-[10px] font-semibold tracking-wide text-[var(--lum-muted)] uppercase"
              >
                {{ t('statuses.paid') }}
              </div>
              <div class="mt-0.5">
                <MoneyText :cents="row.paidCents" muted />
              </div>
            </div>
          </div>
        </article>
      </div>
    </section>

    <!-- Admin Per-Company Breakdown -->
    <section v-if="isAdmin && (summary?.perCompany?.length ?? 0) > 0" class="space-y-3">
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
              <ToneAvatarOrb :code="row.companyCode" :tone="row.labelTone" size="lg" />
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
              <div class="mt-0.5">
                <MoneyText :cents="row.totalSpendCents" />
              </div>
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
              <span class="font-mono-num font-bold text-[var(--lum-success)]">
                {{ profitSharePercent(row).toFixed(1) }}%
              </span>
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
            <ToneAvatarOrb :name="row.lecturerName" :tone="lecturerTone(idx)" size="lg" />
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

    <!-- Invoices Table + Slideover (Admin & Lecturer ONLY) -->
    <section v-if="isAdmin || isLecturer" class="space-y-3">
      <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">
        {{ locale === 'en' ? 'Invoices' : 'Rechnungen' }}
      </h2>
      <InvoiceTableSlideover :invoices="invoices" :loading="loading" @updated="loadFinance" />
    </section>

    <!-- Upload Invoice Modal (Lecturer) -->
    <UModal v-model:open="uploadOpen" :title="t('finance.uploadInvoice')">
      <template #body>
        <div class="space-y-4">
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
          <UFormField :label="t('finance.linkedCourse')">
            <USelect
              v-model="invoiceCourseId"
              :items="courseOptions"
              value-key="value"
              class="w-full"
            />
          </UFormField>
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
          <UFormField :label="t('common.notes')">
            <UTextarea v-model="invoiceNotes" :rows="2" class="w-full" />
          </UFormField>
        </div>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="outline" @click="uploadOpen = false">
            {{ t('common.cancel') }}
          </UButton>
          <UButton
            color="primary"
            icon="i-lucide-upload"
            :loading="uploading"
            @click="submitInvoice"
          >
            {{ t('common.upload') }}
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
