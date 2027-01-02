<script setup lang="ts">
import {
  SUPPORTED_CURRENCIES,
  euroToCentsSchema,
  isManagementRole,
  type CurrencyCode,
  type UserRole,
} from '#shared/schemas/common'
import { centsToEuroInput, resolveExpectedLecturerCourseFeeCents } from '#shared/utils/money'
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'
import type { InvoiceItem } from '~/components/organisms/InvoiceTableSlideover.vue'
import { formatApiError } from '~/utils/error'

interface LecturerOption {
  id: string
  name: string
  email: string
  role?: UserRole
}

const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{
  courses: CourseItem[]
  invoices: InvoiceItem[]
  adminLecturers: LecturerOption[]
  isPersonalLecturerView: boolean
  isPlatformManagementView: boolean
}>()
const emit = defineEmits<{
  submitted: []
}>()

const { locale, t, tr } = useLocale()
const { user, isManagement, isAdmin } = useAuthSession()
const toast = useToast()

const SENTINEL_NONE = '__none__'
const currencyOptions = SUPPORTED_CURRENCIES.map((c) => ({ label: c, value: c }))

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

const formatFeeInput = (cents: number): string => centsToEuroInput(cents, locale.value)

function buildSuggestedInvoiceNumber(course: CourseItem): string {
  const yearPart = course.firstStartDate?.slice(0, 4) || String(new Date().getFullYear())
  const suffix =
    course.courseCode.split('-').pop() || String(props.invoices.length + 1).padStart(3, '0')
  return `RE-${yearPart}-${suffix}`
}

const invoicedCourseIds = computed(() => {
  const targetLecturerId = props.isPersonalLecturerView
    ? (user.value?.id ?? null)
    : invoiceLecturerId.value !== SENTINEL_NONE
      ? invoiceLecturerId.value
      : null
  const splitCourseIds = new Set(
    props.courses.filter((c) => (c.payoutSplits?.length ?? 0) > 1).map((c) => c.id),
  )
  return new Set(
    props.invoices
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

const selectableLecturers = computed(() =>
  props.adminLecturers.filter(
    (l) => isAdmin.value || l.id === user.value?.id || !l.role || !isManagementRole(l.role),
  ),
)

const eligibleCourses = computed(() =>
  props.courses.filter((c) => {
    if (c.status !== 'assigned' && c.status !== 'completed') return false
    if (props.isPersonalLecturerView && user.value?.id) {
      return (
        isLecturerOnCourse(c, user.value.id) &&
        (resolveExpectedLecturerCourseFeeCents(c, user.value.id) ?? 0) > 0
      )
    }
    if (props.isPlatformManagementView && invoiceLecturerId.value !== SENTINEL_NONE) {
      if (!isLecturerOnCourse(c, invoiceLecturerId.value)) return false
      if (
        (c.payoutSplits?.length ?? 0) > 0 &&
        resolveExpectedLecturerCourseFeeCents(c, invoiceLecturerId.value) === 0
      ) {
        return false
      }
      return true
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
  ...selectableLecturers.value.map((l) => ({ label: `${l.name} (${l.email})`, value: l.id })),
])

watch(invoiceLecturerId, (lecId) => {
  if (!props.isPlatformManagementView || invoiceCourseId.value === SENTINEL_NONE) return
  const matched = props.courses.find((c) => c.id === invoiceCourseId.value)
  if (!matched) return
  if (lecId !== SENTINEL_NONE && !isLecturerOnCourse(matched, lecId)) {
    invoiceCourseId.value = SENTINEL_NONE
    return
  }
  const feeCents =
    lecId !== SENTINEL_NONE
      ? resolveExpectedLecturerCourseFeeCents(matched, lecId)
      : (matched.lecturerFeeCents ?? null)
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
  const matched = props.courses.find((c) => c.id === courseId)
  if (!matched) return
  if (matched.currency) invoiceCurrency.value = matched.currency
  const keepSelectedLec =
    props.isPlatformManagementView &&
    invoiceLecturerId.value !== SENTINEL_NONE &&
    isLecturerOnCourse(matched, invoiceLecturerId.value)
  const preferredLecId =
    matched.lecturerId &&
    ((resolveExpectedLecturerCourseFeeCents(matched, matched.lecturerId) ?? 0) > 0 ||
      !(matched.payoutSplits?.length ?? 0))
      ? matched.lecturerId
      : (matched.payoutSplits?.find((s) => s.amountCents > 0)?.lecturerId ?? matched.lecturerId)
  const allowedPreferredLecId =
    preferredLecId && selectableLecturers.value.some((l) => l.id === preferredLecId)
      ? preferredLecId
      : null
  const targetLecId = keepSelectedLec
    ? invoiceLecturerId.value
    : props.isPlatformManagementView
      ? allowedPreferredLecId
      : user.value?.id
  const feeCents =
    targetLecId && targetLecId !== SENTINEL_NONE
      ? resolveExpectedLecturerCourseFeeCents(matched, targetLecId)
      : (matched.lecturerFeeCents ?? null)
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
  if (props.isPlatformManagementView && !keepSelectedLec && allowedPreferredLecId) {
    invoiceLecturerId.value = allowedPreferredLecId
  }
})

function onPdfSelected(event: Event) {
  const input = event.target as HTMLInputElement
  invoiceFile.value = input.files?.[0] ?? null
}

function openModal(prefillCourseId?: string) {
  invoiceNumber.value = ''
  invoiceAmountEuro.value = ''
  invoiceCurrency.value = 'EUR'
  invoiceDueDate.value = ''
  lastAutoAmount.value = ''
  lastAutoNumber.value = ''
  invoiceCourseId.value = SENTINEL_NONE
  invoiceLecturerId.value = props.isPersonalLecturerView
    ? (user.value?.id ?? SENTINEL_NONE)
    : SENTINEL_NONE
  invoiceNotes.value = ''
  invoiceFile.value = null
  if (import.meta.client) {
    const el = document.getElementById('invoice-pdf-file') as HTMLInputElement | null
    if (el) el.value = ''
  }
  open.value = true
  if (prefillCourseId) {
    nextTick(() => {
      invoiceCourseId.value = prefillCourseId
    })
  }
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
  if (props.isPlatformManagementView && invoiceLecturerId.value === SENTINEL_NONE) {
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
    const effectiveLecturerId = props.isPersonalLecturerView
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
      if (props.isPlatformManagementView && effectiveLecturerId) {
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

    clearGlobalSearchCache()
    toast.add({ color: 'success', title: t('finance.invoiceUploaded') })
    open.value = false
    emit('submitted')
  } catch (err) {
    if (uploadedFileId) {
      await $fetch(`/api/files/${uploadedFileId}`, { method: 'DELETE' }).catch(() => {})
    }
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    uploading.value = false
  }
}

defineExpose({ openModal, invoicedCourseIds })
</script>

<template>
  <UModal v-model:open="open" :title="t('finance.uploadInvoice')">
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
        <UFormField v-if="props.isPlatformManagementView" :label="t('courses.lecturer')" required>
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
        <UButton color="neutral" variant="outline" @click="open = false">
          {{ t('common.cancel') }}
        </UButton>
        <UButton color="primary" icon="i-lucide-upload" :loading="uploading" @click="submitInvoice">
          {{ t('common.upload') }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>
