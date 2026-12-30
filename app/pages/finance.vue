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
        value: `${s?.openInvoicesCount ?? 0} (${formatEuroCents(s?.openInvoicesCents ?? 0, locale.value)})`,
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
        :icon="kpi.icon"
        :tone="kpi.tone"
        mono
      />
    </section>

    <!-- Lecturer Utilization Progress Bar -->
    <section v-if="isLecturer && summary" class="lum-card space-y-3 p-5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="font-display text-sm font-bold text-[var(--lum-fg)]">
          {{
            t('dashboard.utilization', {
              year: selectedYear === 'all' ? t('finance.allYears') : selectedYear,
            })
          }}
        </h2>
        <span class="font-mono-num text-sm font-bold text-[var(--lum-primary)]">
          {{ (summary.utilizationPercent ?? 0).toFixed(1) }}% ({{ summary.taughtDays ?? 0 }} / 220
          {{ t('finance.daysCount') }})
        </span>
      </div>
      <UProgress :model-value="summary.utilizationPercent ?? 0" color="primary" size="lg" />
    </section>

    <!-- Admin Per-Lecturer Breakdown -->
    <section v-if="isAdmin && adminPerLecturer.length > 0" class="space-y-3">
      <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">
        {{ t('finance.perLecturer') }}
      </h2>
      <div
        tabindex="0"
        role="region"
        :aria-label="t('finance.perLecturer')"
        class="lum-table-region lum-card"
      >
        <table class="w-full min-w-[740px] border-collapse text-left text-sm">
          <thead class="border-b border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)]">
            <tr>
              <th class="px-4 py-3 text-xs font-semibold text-[var(--lum-muted)] uppercase">
                {{ t('courses.lecturer') }}
              </th>
              <th
                class="px-4 py-3 text-right text-xs font-semibold text-[var(--lum-muted)] uppercase"
              >
                {{ t('finance.coursesCount') }}
              </th>
              <th
                class="px-4 py-3 text-right text-xs font-semibold text-[var(--lum-muted)] uppercase"
              >
                {{ t('finance.daysCount') }}
              </th>
              <th
                class="px-4 py-3 text-right text-xs font-semibold text-[var(--lum-muted)] uppercase"
              >
                {{ t('finance.utilization') }}
              </th>
              <th
                class="px-4 py-3 text-right text-xs font-semibold text-[var(--lum-muted)] uppercase"
              >
                {{ t('finance.lecturerCost') }}
              </th>
              <th
                class="px-4 py-3 text-right text-xs font-semibold text-[var(--lum-muted)] uppercase"
              >
                {{ t('statuses.paid') }}
              </th>
              <th class="px-4 py-3 text-xs font-semibold text-[var(--lum-muted)] uppercase">
                {{ t('finance.ratingAvg') }}
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[var(--lum-hairline)]">
            <tr v-for="row in adminPerLecturer" :key="row.lecturerId">
              <td class="px-4 py-3">
                <div class="font-semibold text-[var(--lum-fg)]">{{ row.lecturerName }}</div>
                <div class="font-mono-num text-xs text-[var(--lum-muted)]">
                  {{ row.lecturerEmail }}
                </div>
              </td>
              <td class="font-mono-num px-4 py-3 text-right">{{ row.coursesCount }}</td>
              <td class="font-mono-num px-4 py-3 text-right">{{ row.taughtDays }}</td>
              <td class="font-mono-num px-4 py-3 text-right">
                {{ row.utilizationPercent.toFixed(1) }}%
              </td>
              <td class="px-4 py-3 text-right"><MoneyText :cents="row.totalFeeCents" /></td>
              <td class="px-4 py-3 text-right"><MoneyText :cents="row.paidCents" muted /></td>
              <td class="px-4 py-3">
                <StarRatingInput :model-value="row.avgRating ?? 0" readonly size="sm" />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- Admin Per-Company Breakdown -->
    <section v-if="isAdmin && (summary?.perCompany?.length ?? 0) > 0" class="space-y-3">
      <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">
        {{ t('finance.perCompany') }}
      </h2>
      <div
        tabindex="0"
        role="region"
        :aria-label="t('finance.perCompany')"
        class="lum-table-region lum-card"
      >
        <table class="w-full min-w-[600px] border-collapse text-left text-sm">
          <thead class="border-b border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)]">
            <tr>
              <th class="px-4 py-3 text-xs font-semibold text-[var(--lum-muted)] uppercase">
                {{ t('courses.company') }}
              </th>
              <th
                class="px-4 py-3 text-right text-xs font-semibold text-[var(--lum-muted)] uppercase"
              >
                {{ t('finance.coursesCount') }}
              </th>
              <th
                class="px-4 py-3 text-right text-xs font-semibold text-[var(--lum-muted)] uppercase"
              >
                {{ t('finance.revenue') }}
              </th>
              <th
                class="px-4 py-3 text-right text-xs font-semibold text-[var(--lum-muted)] uppercase"
              >
                {{ t('finance.profit') }}
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[var(--lum-hairline)]">
            <tr v-for="row in summary?.perCompany ?? []" :key="row.companyId">
              <td class="px-4 py-3">
                <CompanyToneBadge
                  :name="row.companyName"
                  :code="row.companyCode"
                  :tone="row.labelTone"
                />
              </td>
              <td class="font-mono-num px-4 py-3 text-right">{{ row.coursesCount }}</td>
              <td class="px-4 py-3 text-right"><MoneyText :cents="row.totalSpendCents" /></td>
              <td class="px-4 py-3 text-right">
                <MoneyText :cents="row.totalProfitCents" class="text-[var(--lum-success)]" />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- Company Per-Lecturer Breakdown (STRICTLY NO FEES/MARGIN) -->
    <section v-if="isCompany && companyPerLecturer.length > 0" class="space-y-3">
      <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">
        {{ t('finance.perLecturer') }}
      </h2>
      <div
        tabindex="0"
        role="region"
        :aria-label="t('finance.perLecturer')"
        class="lum-table-region lum-card"
      >
        <table class="w-full min-w-[520px] border-collapse text-left text-sm">
          <thead class="border-b border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)]">
            <tr>
              <th class="px-4 py-3 text-xs font-semibold text-[var(--lum-muted)] uppercase">
                {{ t('courses.lecturer') }}
              </th>
              <th
                class="px-4 py-3 text-right text-xs font-semibold text-[var(--lum-muted)] uppercase"
              >
                {{ t('finance.coursesCount') }}
              </th>
              <th
                class="px-4 py-3 text-right text-xs font-semibold text-[var(--lum-muted)] uppercase"
              >
                {{ t('finance.daysCount') }}
              </th>
              <th class="px-4 py-3 text-xs font-semibold text-[var(--lum-muted)] uppercase">
                {{ t('finance.ratingAvg') }}
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[var(--lum-hairline)]">
            <tr v-for="row in companyPerLecturer" :key="row.lecturerId">
              <td class="px-4 py-3 font-semibold text-[var(--lum-fg)]">{{ row.lecturerName }}</td>
              <td class="font-mono-num px-4 py-3 text-right">{{ row.coursesCount }}</td>
              <td class="font-mono-num px-4 py-3 text-right">{{ row.taughtDays }}</td>
              <td class="px-4 py-3">
                <StarRatingInput :model-value="row.avgRating ?? 0" readonly size="sm" />
              </td>
            </tr>
          </tbody>
        </table>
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
