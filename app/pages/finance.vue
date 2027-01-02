<script setup lang="ts">
import {
  SUPPORTED_CURRENCIES,
  euroToCentsSchema,
  type ClientBillingStatus,
  type CurrencyCode,
} from '#shared/schemas/common'
import { centsToEuroInput } from '#shared/utils/money'
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'
import type { InvoiceItem } from '~/components/organisms/InvoiceTableSlideover.vue'
import type {
  FinanceChartAdminPerCompany,
  FinanceChartAdminPerLecturer,
  FinanceChartSummary,
  OperationalCourseItem,
} from '~/utils/finance-charts'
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

const { locale, t, tr } = useLocale()
const { user, isManagement, isLecturer, isCompany, isDualLecturer } = useAuthSession()
const { formatAmount } = useCurrency()
const route = useRoute()
const toast = useToast()

const SENTINEL_NONE = '__none__'
const financeScope = ref<'platform' | 'personal'>('platform')
const selectedYear = ref('all')
const invoiceSearch = ref(typeof route.query.search === 'string' ? route.query.search : '')

watch(
  () => route.query.search,
  (val) => {
    if (typeof val === 'string') invoiceSearch.value = val
  },
)

const isPersonalLecturerView = computed(
  () =>
    isLecturer.value ||
    (isManagement.value && isDualLecturer.value && financeScope.value === 'personal'),
)
const isPlatformManagementView = computed(() => isManagement.value && !isPersonalLecturerView.value)
const canSubmitInvoices = computed(() => isLecturer.value || isManagement.value)

const currencyOptions = SUPPORTED_CURRENCIES.map((c) => ({ label: c, value: c }))

const loading = ref(true)
const summary = ref<FinanceChartSummary | null>(null)
const invoices = ref<InvoiceItem[]>([])
const selectableCourses = ref<CourseItem[]>([])
const adminLecturers = ref<LecturerOption[]>([])

const yearOptions = computed(() => {
  const years = new Set<string>(['2026', '2027', '2028', String(new Date().getFullYear())])
  for (const c of selectableCourses.value) {
    const y = c.firstStartDate?.slice(0, 4)
    if (y && /^\d{4}$/.test(y)) years.add(y)
  }
  for (const i of invoices.value) {
    const y = i.createdAt?.slice(0, 4)
    if (y && /^\d{4}$/.test(y)) years.add(y)
  }
  return [
    { label: t('finance.allYears'), value: 'all' },
    ...[...years].sort().map((y) => ({ label: y, value: y })),
  ]
})

const uploadOpen = ref(false)
const uploading = ref(false)
const invoiceNumber = ref('')
const invoiceAmountEuro = ref('')
const invoiceCurrency = ref<CurrencyCode>('EUR')
const invoiceDueDate = ref('')
const invoiceCourseId = ref<string>(SENTINEL_NONE)
const invoiceLecturerId = ref<string>(SENTINEL_NONE)
const invoiceNotes = ref('')
const invoiceFile = ref<File | null>(null)
const lastAutoAmount = ref('')
const lastAutoNumber = ref('')
const billingBusyCourseId = ref<string | null>(null)
const accountingMonth = ref('')

const accountingExportUrl = computed(() =>
  accountingMonth.value && /^\d{4}-\d{2}$/.test(accountingMonth.value)
    ? `/api/export/accounting?month=${encodeURIComponent(accountingMonth.value)}`
    : '/api/export/accounting',
)

const formatFeeInput = (cents: number): string => centsToEuroInput(cents, locale.value)
const fmtEur = (cents: number) => formatAmount(cents, 'EUR', { showConverted: true })

function buildSuggestedInvoiceNumber(course: CourseItem): string {
  const yearPart = course.firstStartDate?.slice(0, 4) || String(new Date().getFullYear())
  const suffix =
    course.courseCode.split('-').pop() || String(invoices.value.length + 1).padStart(3, '0')
  return `RE-${yearPart}-${suffix}`
}

const displayedInvoices = computed(() => {
  const scoped =
    isManagement.value && isDualLecturer.value && financeScope.value === 'personal'
      ? invoices.value.filter((inv) => inv.lecturerId === user.value?.id)
      : invoices.value
  const q = invoiceSearch.value.trim().toLowerCase()
  if (!q) return scoped
  return scoped.filter((inv) =>
    `${inv.invoiceNumber} ${inv.courseCode ?? ''} ${inv.courseTitle ?? ''} ${inv.lecturerName ?? ''}`
      .toLowerCase()
      .includes(q),
  )
})

const invoicedCourseIds = computed(() => {
  const targetLecturerId = isPersonalLecturerView.value
    ? (user.value?.id ?? null)
    : invoiceLecturerId.value !== SENTINEL_NONE
      ? invoiceLecturerId.value
      : null
  const splitCourseIds = new Set(
    selectableCourses.value.filter((c) => (c.payoutSplits?.length ?? 0) > 1).map((c) => c.id),
  )
  return new Set(
    invoices.value
      .filter((inv) => {
        if (inv.status === 'rejected' || !inv.courseId) return false
        if (targetLecturerId) return inv.lecturerId === targetLecturerId
        return !splitCourseIds.has(inv.courseId)
      })
      .map((inv) => inv.courseId)
      .filter((id): id is string => Boolean(id)),
  )
})

function isLecturerOnCourse(c: CourseItem, lecturerId: string): boolean {
  return (
    c.lecturerId === lecturerId ||
    (c.payoutSplits ?? []).some((s) => s.lecturerId === lecturerId) ||
    c.sessions.some((s) => s.lecturerId === lecturerId)
  )
}

const eligibleCourses = computed(() =>
  selectableCourses.value.filter((c) => {
    if (c.status !== 'assigned' && c.status !== 'completed') return false
    if (isPersonalLecturerView.value && user.value?.id) {
      return Boolean(c.myPayoutSplit) || isLecturerOnCourse(c, user.value.id)
    }
    if (isPlatformManagementView.value && invoiceLecturerId.value !== SENTINEL_NONE) {
      return isLecturerOnCourse(c, invoiceLecturerId.value)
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

watch(invoiceLecturerId, (lecId) => {
  if (!isPlatformManagementView.value || invoiceCourseId.value === SENTINEL_NONE) return
  const matched = selectableCourses.value.find((c) => c.id === invoiceCourseId.value)
  if (!matched) return
  if (lecId !== SENTINEL_NONE && !isLecturerOnCourse(matched, lecId)) {
    invoiceCourseId.value = SENTINEL_NONE
    return
  }
  const splitAmount =
    lecId !== SENTINEL_NONE
      ? (matched.payoutSplits ?? []).find((s) => s.lecturerId === lecId)?.amountCents
      : undefined
  const feeCents = splitAmount ?? matched.lecturerFeeCents
  if (
    typeof feeCents === 'number' &&
    (!invoiceAmountEuro.value.trim() || invoiceAmountEuro.value === lastAutoAmount.value)
  ) {
    const formatted = formatFeeInput(feeCents)
    invoiceAmountEuro.value = formatted
    lastAutoAmount.value = formatted
  }
})

watch(invoiceCourseId, (courseId) => {
  if (courseId === SENTINEL_NONE) return
  const matched = selectableCourses.value.find((c) => c.id === courseId)
  if (!matched) return
  if (matched.currency) invoiceCurrency.value = matched.currency
  const keepSelectedLec =
    isPlatformManagementView.value &&
    invoiceLecturerId.value !== SENTINEL_NONE &&
    isLecturerOnCourse(matched, invoiceLecturerId.value)
  const targetLecId = keepSelectedLec
    ? invoiceLecturerId.value
    : isPlatformManagementView.value
      ? matched.lecturerId
      : user.value?.id
  const splitFee = targetLecId
    ? (matched.payoutSplits ?? []).find((s) => s.lecturerId === targetLecId)?.amountCents
    : undefined
  const feeCents = splitFee ?? matched.myPayoutSplit?.amountCents ?? matched.lecturerFeeCents
  if (
    typeof feeCents === 'number' &&
    (!invoiceAmountEuro.value.trim() || invoiceAmountEuro.value === lastAutoAmount.value)
  ) {
    const formatted = formatFeeInput(feeCents)
    invoiceAmountEuro.value = formatted
    lastAutoAmount.value = formatted
  }
  if (!invoiceNumber.value.trim() || invoiceNumber.value === lastAutoNumber.value) {
    const suggested = buildSuggestedInvoiceNumber(matched)
    invoiceNumber.value = suggested
    lastAutoNumber.value = suggested
  }
  if (isPlatformManagementView.value && !keepSelectedLec && matched.lecturerId) {
    invoiceLecturerId.value = matched.lecturerId
  }
})

function buildSummaryQuery() {
  const query: Record<string, string | number> = {}
  if (selectedYear.value !== 'all') query.year = Number(selectedYear.value)
  if (isManagement.value && isDualLecturer.value && financeScope.value === 'personal') {
    query.scope = 'personal'
  }
  return Object.keys(query).length > 0 ? query : undefined
}

async function loadSummary() {
  loading.value = true
  try {
    summary.value = await $fetch<FinanceChartSummary>('/api/finance/summary', {
      query: buildSummaryQuery(),
    })
  } catch {
    summary.value = null
  } finally {
    loading.value = false
  }
}

async function loadFinance() {
  loading.value = true
  try {
    const reqs: Promise<unknown>[] = [
      $fetch<FinanceChartSummary>('/api/finance/summary', { query: buildSummaryQuery() }),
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

async function setClientBillingStatus(courseId: string, status: ClientBillingStatus) {
  billingBusyCourseId.value = courseId
  try {
    await $fetch(`/api/courses/${courseId}/billing`, {
      method: 'PATCH',
      body: { clientBillingStatus: status },
    })
    toast.add({
      color: 'success',
      title: tr('Kundenrechnungsstatus aktualisiert.', 'Client billing status updated.'),
    })
    await loadFinance()
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    billingBusyCourseId.value = null
  }
}

onMounted(async () => {
  await loadFinance()
  const rawCourseId = route.query.invoiceCourseId
  if (canSubmitInvoices.value && typeof rawCourseId === 'string' && rawCourseId.trim()) {
    const matched = selectableCourses.value.find((c) => c.id === rawCourseId.trim())
    if (matched && !invoicedCourseIds.value.has(matched.id)) {
      const isMine =
        matched.lecturerId === user.value?.id ||
        Boolean(matched.sessions?.some((s) => s.lecturerId === user.value?.id))
      if (isManagement.value && isDualLecturer.value && isMine) {
        financeScope.value = 'personal'
      }
      openUploadModal()
      invoiceCourseId.value = matched.id
    }
  }
})

watch([selectedYear, financeScope], loadSummary)

const kpis = computed(() => {
  const s = summary.value
  const avg =
    s?.avgRating !== null && s?.avgRating !== undefined ? `${s.avgRating.toFixed(1)}/5` : '–'
  if (s?.role === 'admin' || (isPlatformManagementView.value && !s)) {
    const rev = fmtEur(s?.totalRevenueCents ?? 0)
    const fees = fmtEur(s?.totalLecturerFeesCents ?? 0)
    const profit = fmtEur(s?.totalProfitCents ?? 0)
    const openAmt = fmtEur(s?.openInvoicesCents ?? 0)
    return [
      {
        label: t('finance.revenue'),
        value: rev.primary,
        sub: rev.converted ? `≈ ${rev.converted}` : undefined,
        icon: 'i-lucide-trending-up',
        tone: 'blue' as const,
      },
      {
        label: t('finance.lecturerCost'),
        value: fees.primary,
        sub: fees.converted ? `≈ ${fees.converted}` : undefined,
        icon: 'i-lucide-users',
        tone: 'sky' as const,
      },
      {
        label: t('finance.profit'),
        value: profit.primary,
        sub: profit.converted ? `≈ ${profit.converted}` : undefined,
        icon: 'i-lucide-wallet',
        tone: 'mint' as const,
      },
      {
        label: t('dashboard.openInvoices'),
        value: s?.openInvoicesCount ?? 0,
        sub: openAmt.converted ? `${openAmt.primary} (≈ ${openAmt.converted})` : openAmt.primary,
        icon: 'i-lucide-file-text',
        tone: 'yellow' as const,
      },
    ]
  }
  if (s?.role === 'lecturer' || isPersonalLecturerView.value) {
    const earned = fmtEur(s?.totalEarnedCents ?? 0)
    const paid = fmtEur(s?.paidCents ?? 0)
    const openAmt = fmtEur(s?.openInvoicesCents ?? 0)
    return [
      {
        label: t('dashboard.totalEarnings'),
        value: earned.primary,
        sub: earned.converted ? `≈ ${earned.converted}` : undefined,
        icon: 'i-lucide-wallet',
        tone: 'mint' as const,
      },
      {
        label: t('statuses.paid'),
        value: paid.primary,
        sub: paid.converted ? `≈ ${paid.converted}` : undefined,
        icon: 'i-lucide-check-circle',
        tone: 'blue' as const,
      },
      {
        label: t('dashboard.openInvoices'),
        value: openAmt.primary,
        sub: openAmt.converted ? `≈ ${openAmt.converted}` : undefined,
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
  const spend = fmtEur(s?.totalSpendCents ?? 0)
  return [
    {
      label: t('dashboard.totalCost'),
      value: spend.primary,
      sub: spend.converted ? `≈ ${spend.converted}` : undefined,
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
      value: typeof s?.upcomingCourses === 'number' ? s.upcomingCourses : 0,
      icon: 'i-lucide-calendar-days',
      tone: 'sky' as const,
    },
    { label: t('dashboard.avgRating'), value: avg, icon: 'i-lucide-star', tone: 'yellow' as const },
  ]
})

const upcomingCourseItems = computed<OperationalCourseItem[]>(() =>
  Array.isArray(summary.value?.upcomingCourses) ? summary.value.upcomingCourses : [],
)

const cumulativePoints = computed(() => {
  const s = summary.value
  if (!s) return []
  if (s.role === 'admin' && s.monthlySeries) {
    return s.monthlySeries.map((m) => ({
      label: m.month,
      valueCents: m.cumulativeRevenueCents ?? 0,
      secondaryCents: m.cumulativeProfitCents ?? 0,
    }))
  }
  if (s.role === 'lecturer' && s.monthlyEarnings) {
    return s.monthlyEarnings.map((m) => ({
      label: m.month,
      valueCents: m.cumulativeEarnedCents ?? 0,
    }))
  }
  if (s.role === 'company' && s.monthlySpend) {
    return s.monthlySpend.map((m) => ({
      label: m.month,
      valueCents: m.cumulativeSpendCents ?? 0,
    }))
  }
  return []
})

function onPdfSelected(event: Event) {
  const input = event.target as HTMLInputElement
  invoiceFile.value = input.files?.[0] ?? null
}

function openUploadModal() {
  invoiceNumber.value = ''
  invoiceAmountEuro.value = ''
  invoiceCurrency.value = 'EUR'
  invoiceDueDate.value = ''
  lastAutoAmount.value = ''
  lastAutoNumber.value = ''
  invoiceCourseId.value = SENTINEL_NONE
  invoiceLecturerId.value = isPersonalLecturerView.value
    ? (user.value?.id ?? SENTINEL_NONE)
    : (adminLecturers.value[0]?.id ?? SENTINEL_NONE)
  invoiceNotes.value = ''
  invoiceFile.value = null
  if (import.meta.client) {
    const el = document.getElementById('invoice-pdf-file') as HTMLInputElement | null
    if (el) el.value = ''
  }
  uploadOpen.value = true
}

async function submitInvoice() {
  const parsedAmount = euroToCentsSchema.safeParse(invoiceAmountEuro.value)
  if (!invoiceNumber.value.trim() || !parsedAmount.success || parsedAmount.data <= 0) {
    toast.add({
      color: 'error',
      title: tr(
        'Bitte Rechnungsnummer und gültigen Betrag eingeben.',
        'Enter invoice number and valid amount.',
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
  let uploadedFileId: string | null = null
  try {
    const effectiveLecturerId = isPersonalLecturerView.value
      ? user.value?.id
      : invoiceLecturerId.value !== SENTINEL_NONE
        ? invoiceLecturerId.value
        : undefined
    if (invoiceFile.value) {
      const fd = new FormData()
      fd.append('file', invoiceFile.value)
      fd.append('category', 'invoice')
      fd.append('label', invoiceNumber.value.trim())
      if (invoiceCourseId.value !== SENTINEL_NONE) fd.append('courseId', invoiceCourseId.value)
      if (isPlatformManagementView.value && effectiveLecturerId) {
        fd.append('ownerUserId', effectiveLecturerId)
      }
      const uploaded = await $fetch<{ id: string }>('/api/files/upload', {
        method: 'POST',
        body: fd,
      })
      uploadedFileId = uploaded.id
    }

    await $fetch('/api/invoices', {
      method: 'POST',
      body: {
        invoiceNumber: invoiceNumber.value.trim(),
        courseId: invoiceCourseId.value === SENTINEL_NONE ? null : invoiceCourseId.value,
        fileId: uploadedFileId,
        currency: invoiceCurrency.value,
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
    if (uploadedFileId) {
      await $fetch(`/api/files/${uploadedFileId}`, { method: 'DELETE' }).catch(() => {})
    }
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
const adminPerCompany = computed<FinanceChartAdminPerCompany[]>(() =>
  summary.value?.role === 'admin' ? (summary.value?.perCompany ?? []) : [],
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
        <USelect v-model="selectedYear" :items="yearOptions" value-key="value" class="w-32" />
        <input
          v-if="isPlatformManagementView"
          v-model="accountingMonth"
          type="month"
          :aria-label="tr('Export-Monat', 'Export month')"
          class="font-mono-num min-h-10 rounded-xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-2.5 text-xs text-[var(--lum-fg)]"
        />
        <UButton
          v-if="isPlatformManagementView"
          :to="accountingExportUrl"
          external
          color="neutral"
          variant="soft"
          icon="i-lucide-file-archive"
        >
          {{ tr('Monatsabschluss (ZIP)', 'Accounting ZIP') }}
        </UButton>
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

    <InfoDisclosureStrip
      icon="i-lucide-scale"
      :title="
        locale === 'en'
          ? 'Two-sided finance ledger & urgency tiers'
          : 'Zweiseitige Finanzbuchhaltung & Dringlichkeitsstufen'
      "
      :summary="
        locale === 'en'
          ? 'Client AR billing vs. lecturer AP invoices, FX mismatch checks & accounting ZIP'
          : 'Kundenabrechnung (AR) vs. Dozentenhonorare (AP), Abweichungsprüfung & Buchhaltungs-ZIP'
      "
      :items="[
        {
          icon: 'i-lucide-arrow-left-right',
          label: locale === 'en' ? 'AR vs. AP Separation' : 'Trennung AR & AP',
          text:
            locale === 'en'
              ? 'Client billing (Unbilled → Invoiced → Paid) is tracked independently from lecturer payout invoices.'
              : 'Kundenrechnungen (Offen → Fakturiert → Bezahlt) werden getrennt von eingehenden Dozentenrechnungen geführt.',
        },
        {
          icon: 'i-lucide-alert-triangle',
          label: locale === 'en' ? 'Mismatch & FX Check' : 'Abweichungs- & Währungsprüfung',
          text:
            locale === 'en'
              ? 'Invoices are compared against expected fees (including EUR/USD/AUD/CHF conversion tolerance).'
              : 'Eingereichte Beträge werden automatisch mit dem vereinbarten Honorar bzw. Split-Anteil abgeglichen (inkl. FX-Toleranz).',
        },
        {
          icon: 'i-lucide-calendar-clock',
          label: locale === 'en' ? 'Urgency Tiers' : 'Fälligkeits-Dringlichkeit',
          text:
            locale === 'en'
              ? 'Overdue (<0d), Immediate (≤1d), Very important (≤3d), Due soon (≤7d), and Important (≤14d).'
              : 'Überfällig (<0 T), Sofort (≤1 T), Sehr wichtig (≤3 T), Bald fällig (≤7 T) und Wichtig (≤14 T).',
        },
      ]"
    />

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
    <section class="grid grid-cols-1 gap-3.5 sm:gap-4 @xl:grid-cols-2 @4xl:grid-cols-4">
      <template v-if="loading">
        <div v-for="i in 4" :key="i" class="surface-bento tone-slate h-32 rounded-3xl p-5">
          <div class="shimmer-bar h-4 w-24 rounded-full" />
          <div class="shimmer-bar mt-5 h-8 w-32 rounded-full" />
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

    <!-- Executive Unit Economics & Quarterly View -->
    <FinanceExecutiveInsights v-if="!loading && summary" :summary="summary" />

    <!-- Live Operational Overview -->
    <FinanceOperationalOverview
      v-if="!loading && summary"
      :role="summary.role"
      :running-courses="summary.runningCourses ?? []"
      :upcoming-courses="upcomingCourseItems"
      :unbilled-completed-courses="summary.unbilledCompletedCourses"
      :busy-course-id="billingBusyCourseId"
      @set-billing="setClientBillingStatus"
    />

    <!-- AR / AP Pipelines, Cumulative Curve, Currency & Storno -->
    <FinancePipelineAndLeaderboards
      v-if="!loading && summary"
      :role="summary.role"
      :ar-summary="summary.role === 'company' ? summary.billedSummary : summary.arSummary"
      :ap-summary="summary.role === 'lecturer' ? summary.invoicePipeline : summary.apSummary"
      :storno-summary="summary.stornoSummary"
      :per-currency="summary.perCurrency"
      :cumulative-points="cumulativePoints"
    />

    <!-- 2027 Luminous Glass SVG Analytics & Charts -->
    <FinanceAnalyticsCharts v-if="!loading && summary" :summary="summary" />

    <!-- Two-Sided Course Ledger (Management Only — 1-click AR billing switch) -->
    <FinanceCourseLedgerTable
      v-if="!loading && isPlatformManagementView"
      :courses="selectableCourses"
      :busy-course-id="billingBusyCourseId"
      @set-billing="setClientBillingStatus"
    />

    <!-- Role-Isolated Breakdown Grids -->
    <FinanceBreakdownGrids
      v-if="!loading && summary"
      :role="summary.role"
      :is-company="isCompany"
      :admin-per-lecturer="adminPerLecturer"
      :admin-per-company="adminPerCompany"
      :company-per-lecturer="companyPerLecturer"
      :top-topics="summary.topTopics"
    />

    <!-- Invoices Table + Slideover -->
    <section v-if="isManagement || isLecturer" class="space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">
          {{ tr('Rechnungen', 'Invoices') }}
        </h2>
        <div class="flex w-full items-center gap-2 sm:w-72">
          <UInput
            v-model="invoiceSearch"
            icon="i-lucide-search"
            :placeholder="t('common.search')"
            class="w-full"
            :ui="{ base: 'rounded-full' }"
          />
          <UButton
            v-if="invoiceSearch"
            color="neutral"
            variant="ghost"
            size="xs"
            icon="i-lucide-x"
            class="rounded-full"
            :aria-label="t('common.reset')"
            @click="invoiceSearch = ''"
          />
        </div>
      </div>
      <InvoiceTableSlideover
        :invoices="displayedInvoices"
        :loading="loading"
        :personal-view="isPersonalLecturerView"
        @updated="
          () => {
            clearGlobalSearchCache()
            loadFinance()
          }
        "
      />
    </section>

    <!-- Streamlined 1-Invoice-per-Course Upload Modal -->
    <UModal v-model:open="uploadOpen" :title="t('finance.uploadInvoice')">
      <template #body>
        <div class="space-y-4">
          <p class="lum-subtile rounded-2xl px-3.5 py-2.5 text-xs text-[var(--lum-muted)]">
            {{
              tr(
                '1 Rechnung pro Kurs: Kurs wählen (Betrag, Währung & Nummer werden vorausgefüllt) → PDF wählen → Hochladen.',
                '1 invoice per course: Select your course to auto-fill amount, currency & number, attach your PDF, and submit.',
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
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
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
            <UFormField :label="tr('Währung', 'Currency')">
              <USelect
                v-model="invoiceCurrency"
                :items="currencyOptions"
                value-key="value"
                class="w-full"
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
