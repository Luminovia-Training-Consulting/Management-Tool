<script setup lang="ts">
import { SUPPORTED_CURRENCIES, euroToCentsSchema } from '#shared/schemas/common'
import type { CurrencyCode } from '#shared/schemas/common'
import { computeInvoiceUrgency } from '#shared/schemas/finance'
import type { InvoiceStatus, InvoiceUrgency } from '#shared/schemas/finance'
import { centsToEuroInput } from '#shared/utils/money'
import { formatApiError } from '~/utils/error'

export type { InvoiceUrgency }

export interface InvoiceItem {
  id: string
  invoiceNumber: string
  lecturerId: string
  lecturerName: string
  lecturerEmail: string
  lecturerAvatarFileId?: string | null
  courseId: string | null
  courseCode: string | null
  courseTitle: string | null
  courseCurrency?: CurrencyCode | null
  fileId: string | null
  fileName: string | null
  currency?: CurrencyCode
  amountCents: number
  expectedAmountCents?: number | null
  deltaCents?: number | null
  amountMismatch?: boolean
  status: InvoiceStatus
  dueDate?: string | null
  urgency?: InvoiceUrgency | string
  notes: string
  checkedAt?: string | null
  paidAt: string | null
  paidByUserId: string | null
  createdAt: string
  updatedAt: string
}

const VALID_URGENCIES = new Set<InvoiceUrgency>([
  'paid',
  'overdue',
  'immediate',
  'very_important',
  'due_soon',
  'important',
  'normal',
  'rejected',
])

const props = withDefaults(
  defineProps<{
    invoices: InvoiceItem[]
    loading?: boolean
    personalView?: boolean
  }>(),
  {
    loading: false,
    personalView: false,
  },
)

const emit = defineEmits<{
  updated: []
}>()

const { locale, t } = useLocale()
const { user, isAdmin, isManagement } = useAuthSession()
const toast = useToast()

const selected = ref<InvoiceItem | null>(null)
const inspectorOpen = ref(false)
const editNumber = ref('')
const editAmountEuro = ref('')
const editCurrency = ref<CurrencyCode>('EUR')
const editDueDate = ref('')
const editStatus = ref<InvoiceStatus>('open')
const actionNotes = ref('')
const busy = ref(false)
const togglingId = ref<string | null>(null)
const deleteConfirmOpen = ref(false)
const deleting = ref(false)
const previewOpen = ref(false)
const previewFile = ref<
  import('~/components/molecules/FilePreviewModal.vue').PreviewableFile | null
>(null)

function openInvoicePreview(inv: InvoiceItem) {
  if (!inv.fileId) return
  previewFile.value = {
    id: inv.fileId,
    label: inv.invoiceNumber,
    originalName: inv.fileName || `${inv.invoiceNumber}.pdf`,
    mimeType: 'application/pdf',
  }
  previewOpen.value = true
}

const showManagementControls = computed(() => isManagement.value && !props.personalView)
const currencyItems = computed(() => SUPPORTED_CURRENCIES.map((c) => ({ label: c, value: c })))

function canMutateInvoice(inv: InvoiceItem | null | undefined): boolean {
  if (!inv || !showManagementControls.value) return false
  return isAdmin.value || inv.lecturerId !== user.value?.id
}

const statusItems = computed(() => [
  { label: t('statuses.open'), value: 'open' },
  { label: t('statuses.checked'), value: 'checked' },
  { label: t('statuses.paid'), value: 'paid' },
  { label: t('statuses.rejected'), value: 'rejected' },
])

function resolveUrgency(inv: InvoiceItem): InvoiceUrgency {
  if (inv.status === 'paid') return 'paid'
  if (inv.status === 'rejected') return 'rejected'
  if (inv.urgency && VALID_URGENCIES.has(inv.urgency as InvoiceUrgency)) {
    return inv.urgency as InvoiceUrgency
  }
  return computeInvoiceUrgency(inv.status, inv.dueDate ?? null)
}

function urgencyMeta(inv: InvoiceItem): {
  key: InvoiceUrgency
  label: string
  classes: string
  dot: string
} {
  const key = resolveUrgency(inv)
  const en = locale.value === 'en'
  switch (key) {
    case 'paid':
      return {
        key,
        label: en ? 'Paid' : 'Bezahlt',
        classes: 'border-emerald-500/35 bg-emerald-500/14 text-emerald-800 dark:text-emerald-200',
        dot: 'bg-emerald-500',
      }
    case 'overdue':
      return {
        key,
        label: en ? 'Overdue' : 'Überfällig',
        classes: 'border-rose-500/40 bg-rose-500/16 text-rose-800 dark:text-rose-200',
        dot: 'bg-rose-500',
      }
    case 'immediate':
      return {
        key,
        label: en ? 'Pay immediately' : 'Sofort bezahlen',
        classes: 'border-red-500/40 bg-red-500/15 text-red-800 dark:text-red-200',
        dot: 'bg-red-500',
      }
    case 'very_important':
      return {
        key,
        label: en ? 'Very important' : 'Sehr wichtig',
        classes: 'border-orange-500/40 bg-orange-500/15 text-orange-800 dark:text-orange-200',
        dot: 'bg-orange-500',
      }
    case 'due_soon':
      return {
        key,
        label: en ? 'Due within 1 week' : 'In 1 Woche fällig',
        classes: 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-200',
        dot: 'bg-amber-500',
      }
    case 'important':
      return {
        key,
        label: en ? 'Important' : 'Wichtig',
        classes: 'border-violet-500/35 bg-violet-500/14 text-violet-800 dark:text-violet-200',
        dot: 'bg-violet-500',
      }
    case 'rejected':
      return {
        key,
        label: en ? 'Rejected' : 'Abgelehnt',
        classes: 'border-rose-400/35 bg-rose-500/10 text-rose-800 dark:text-rose-200',
        dot: 'bg-rose-500',
      }
    case 'normal':
    default:
      return {
        key: 'normal',
        label: en ? 'Open · Normal' : 'Offen · Nicht dringend',
        classes: 'border-sky-500/30 bg-sky-500/12 text-sky-800 dark:text-sky-200',
        dot: 'bg-sky-500',
      }
  }
}

const formatEuroInput = (cents: number): string => centsToEuroInput(cents, locale.value)

function syncEditInputs(inv: InvoiceItem) {
  editNumber.value = inv.invoiceNumber
  editAmountEuro.value = formatEuroInput(inv.amountCents)
  editCurrency.value = inv.currency ?? 'EUR'
  editDueDate.value = inv.dueDate ?? ''
  editStatus.value = inv.status
  actionNotes.value = inv.notes ?? ''
}

function openInvoice(inv: InvoiceItem) {
  selected.value = inv
  syncEditInputs(inv)
  inspectorOpen.value = true
}

watch(
  () => props.invoices,
  (list) => {
    if (!selected.value) return
    const fresh = list.find((i) => i.id === selected.value?.id)
    if (fresh) {
      selected.value = fresh
      syncEditInputs(fresh)
    } else {
      selected.value = null
      inspectorOpen.value = false
      deleteConfirmOpen.value = false
    }
  },
)

async function saveInvoiceChanges() {
  if (!selected.value || !canMutateInvoice(selected.value)) return
  const parsedAmount = euroToCentsSchema.safeParse(editAmountEuro.value)
  if (!editNumber.value.trim() || !parsedAmount.success || parsedAmount.data <= 0) {
    toast.add({
      color: 'error',
      title:
        locale.value === 'en'
          ? 'Please enter a valid invoice number and amount.'
          : 'Bitte gültige Rechnungsnummer und Betrag eingeben.',
    })
    return
  }
  busy.value = true
  try {
    await $fetch(`/api/invoices/${selected.value.id}`, {
      method: 'PUT',
      body: {
        invoiceNumber: editNumber.value.trim(),
        amountCents: parsedAmount.data,
        currency: editCurrency.value,
        dueDate: editDueDate.value.trim() || null,
        status: editStatus.value,
        notes: actionNotes.value.trim(),
      },
    })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Invoice updated.' : 'Rechnung aktualisiert.',
    })
    inspectorOpen.value = false
    emit('updated')
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    busy.value = false
  }
}

async function markChecked(target?: InvoiceItem) {
  const inv = target ?? selected.value
  if (!inv || !isManagement.value) return
  if (target) togglingId.value = inv.id
  else busy.value = true
  try {
    await $fetch(`/api/invoices/${inv.id}/status`, {
      method: 'PATCH',
      body: {
        status: 'checked',
        ...(!target && actionNotes.value.trim() ? { notes: actionNotes.value.trim() } : {}),
      },
    })
    toast.add({
      color: 'success',
      title:
        locale.value === 'en' ? 'Invoice marked as checked.' : 'Rechnung als geprüft markiert.',
    })
    if (!target) inspectorOpen.value = false
    emit('updated')
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    togglingId.value = null
    busy.value = false
  }
}

async function markPaid(target?: InvoiceItem) {
  const inv = target ?? selected.value
  if (!inv || !isManagement.value) return
  if (target) togglingId.value = inv.id
  else busy.value = true
  try {
    await $fetch(`/api/invoices/${inv.id}/pay`, {
      method: 'POST',
      body: { notes: !target ? actionNotes.value.trim() || undefined : undefined },
    })
    toast.add({ color: 'success', title: t('finance.invoicePaid') })
    if (!target) inspectorOpen.value = false
    emit('updated')
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    togglingId.value = null
    busy.value = false
  }
}

async function markOpen(target?: InvoiceItem) {
  const inv = target ?? selected.value
  if (!inv || !isManagement.value) return
  if (target) togglingId.value = inv.id
  else busy.value = true
  try {
    await $fetch(`/api/invoices/${inv.id}/status`, {
      method: 'PATCH',
      body: {
        status: 'open',
        ...(!target && actionNotes.value.trim() ? { notes: actionNotes.value.trim() } : {}),
      },
    })
    toast.add({
      color: 'success',
      title:
        locale.value === 'en' ? 'Invoice set back to Open.' : 'Rechnung wieder auf Offen gesetzt.',
    })
    if (!target) inspectorOpen.value = false
    emit('updated')
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    togglingId.value = null
    busy.value = false
  }
}

async function markRejected() {
  if (!selected.value || !isManagement.value) return
  busy.value = true
  try {
    await $fetch(`/api/invoices/${selected.value.id}/status`, {
      method: 'PATCH',
      body: { status: 'rejected', notes: actionNotes.value.trim() },
    })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Invoice rejected.' : 'Rechnung abgelehnt.',
    })
    inspectorOpen.value = false
    emit('updated')
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    busy.value = false
  }
}

function promptDeleteFromRow(inv: InvoiceItem) {
  selected.value = inv
  deleteConfirmOpen.value = true
}

async function confirmDeleteInvoice() {
  if (!selected.value || !isAdmin.value) return
  deleting.value = true
  try {
    await $fetch(`/api/invoices/${selected.value.id}`, { method: 'DELETE' })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Invoice deleted.' : 'Rechnung gelöscht.',
    })
    deleteConfirmOpen.value = false
    inspectorOpen.value = false
    emit('updated')
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    deleting.value = false
  }
}

function statusTone(status: InvoiceStatus): 'yellow' | 'mint' | 'pink' | 'slate' {
  switch (status) {
    case 'open':
      return 'yellow'
    case 'paid':
      return 'mint'
    case 'rejected':
      return 'pink'
    default:
      return 'slate'
  }
}
</script>

<template>
  <div>
    <div v-if="loading" class="lum-card space-y-2.5 rounded-3xl p-4">
      <div v-for="n in 4" :key="n" class="shimmer-bar h-12 rounded-2xl" />
    </div>

    <EmptyStateCard
      v-else-if="props.invoices.length === 0"
      icon="i-lucide-file-text"
      :title="t('finance.noInvoices')"
      tone="slate"
    />

    <div
      v-else
      tabindex="0"
      role="region"
      :aria-label="t('nav.finance')"
      class="lum-table-region lum-card rounded-3xl p-3 sm:p-4"
    >
      <table class="w-full min-w-[760px] border-separate border-spacing-y-2.5 text-left text-sm">
        <thead>
          <tr>
            <th
              scope="col"
              class="px-4 py-1.5 text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
            >
              {{ t('finance.invoiceNumber') }}
            </th>
            <th
              v-if="showManagementControls"
              scope="col"
              class="px-4 py-1.5 text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
            >
              {{ t('courses.lecturer') }}
            </th>
            <th
              scope="col"
              class="px-4 py-1.5 text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
            >
              {{ t('finance.linkedCourse') }}
            </th>
            <th
              scope="col"
              class="px-4 py-1.5 text-right text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
            >
              {{ t('finance.amount') }}
            </th>
            <th
              scope="col"
              class="px-4 py-1.5 text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
            >
              {{ t('common.status') }}
            </th>
            <th
              scope="col"
              class="px-4 py-1.5 text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
            >
              {{ locale === 'en' ? 'Date / Due' : 'Datum / Fälligkeit' }}
            </th>
            <th
              v-if="showManagementControls"
              scope="col"
              class="px-4 py-1.5 text-right text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
            >
              {{ t('common.actions') }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="inv in props.invoices"
            :key="inv.id"
            class="group cursor-pointer"
            @click="openInvoice(inv)"
          >
            <td
              class="border-y border-l border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-4 py-3 transition-colors first:rounded-l-2xl group-hover:bg-[var(--lum-accent)]/25"
            >
              <div class="flex items-center gap-2.5">
                <ToneAvatarOrb icon="i-lucide-file-text" :tone="statusTone(inv.status)" size="sm" />
                <button
                  type="button"
                  class="font-mono-num cursor-pointer font-semibold text-[var(--lum-primary)] hover:underline"
                >
                  {{ inv.invoiceNumber }}
                </button>
              </div>
            </td>
            <td
              v-if="showManagementControls"
              class="border-y border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-4 py-3 font-medium text-[var(--lum-fg)] transition-colors group-hover:bg-[var(--lum-accent)]/25"
            >
              <div class="flex items-center gap-2">
                <ToneAvatarOrb
                  :name="inv.lecturerName"
                  :avatar-file-id="inv.lecturerAvatarFileId ?? null"
                  size="sm"
                />
                <span>{{ inv.lecturerName }}</span>
              </div>
            </td>
            <td
              class="border-y border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-4 py-3 text-xs text-[var(--lum-muted)] transition-colors group-hover:bg-[var(--lum-accent)]/25"
            >
              <span v-if="inv.courseCode" class="font-mono-num font-semibold text-[var(--lum-fg)]">
                {{ inv.courseCode }}
              </span>
              <span v-if="inv.courseTitle"> · {{ inv.courseTitle }}</span>
              <span v-if="!inv.courseCode">—</span>
            </td>
            <td
              class="border-y border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-4 py-3 text-right transition-colors group-hover:bg-[var(--lum-accent)]/25"
            >
              <div class="flex flex-col items-end gap-0.5">
                <MoneyText :cents="inv.amountCents" :currency="inv.currency ?? 'EUR'" />
                <span
                  v-if="inv.amountMismatch"
                  class="lum-pill-tone tone-peach rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap"
                >
                  {{ locale === 'en' ? 'Mismatch' : 'Abweichung' }}
                </span>
              </div>
            </td>
            <td
              class="border-y border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-4 py-3 transition-colors group-hover:bg-[var(--lum-accent)]/25"
            >
              <div class="flex flex-wrap items-center gap-1.5">
                <CourseStatusBadge
                  v-if="
                    inv.status === 'checked' ||
                    (inv.status === 'open' && urgencyMeta(inv).key !== 'normal')
                  "
                  :status="inv.status"
                />
                <span
                  v-if="inv.status !== 'checked'"
                  class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap"
                  :class="urgencyMeta(inv).classes"
                >
                  <span
                    class="size-1.5 shrink-0 rounded-full"
                    :class="urgencyMeta(inv).dot"
                    aria-hidden="true"
                  />
                  {{ urgencyMeta(inv).label }}
                </span>
              </div>
            </td>
            <td
              class="font-mono-num border-y border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-4 py-3 text-xs text-[var(--lum-muted)] transition-colors group-hover:bg-[var(--lum-accent)]/25"
              :class="!showManagementControls ? 'border-r last:rounded-r-2xl' : ''"
            >
              <div>{{ inv.createdAt.slice(0, 10) }}</div>
              <div v-if="inv.dueDate" class="text-xs font-semibold text-[var(--lum-fg)]">
                {{ locale === 'en' ? 'Due:' : 'Fällig:' }} {{ inv.dueDate }}
              </div>
            </td>
            <td
              v-if="showManagementControls"
              class="border-y border-r border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-4 py-3 text-right transition-colors last:rounded-r-2xl group-hover:bg-[var(--lum-accent)]/25"
              @click.stop
            >
              <div class="inline-flex items-center justify-end gap-1">
                <UButton
                  v-if="canMutateInvoice(inv) && inv.status === 'open'"
                  color="info"
                  variant="soft"
                  size="xs"
                  icon="i-lucide-clipboard-check"
                  class="rounded-full"
                  :loading="togglingId === inv.id"
                  @click="markChecked(inv)"
                >
                  {{ locale === 'en' ? 'Check' : 'Prüfen' }}
                </UButton>
                <UButton
                  v-if="
                    canMutateInvoice(inv) && (inv.status === 'open' || inv.status === 'checked')
                  "
                  color="success"
                  variant="soft"
                  size="xs"
                  icon="i-lucide-check-circle-2"
                  class="rounded-full"
                  :loading="togglingId === inv.id"
                  @click="markPaid(inv)"
                >
                  {{ locale === 'en' ? 'Pay' : 'Bezahlen' }}
                </UButton>
                <UButton
                  v-else-if="canMutateInvoice(inv)"
                  color="neutral"
                  variant="soft"
                  size="xs"
                  icon="i-lucide-rotate-ccw"
                  class="rounded-full"
                  :loading="togglingId === inv.id"
                  @click="markOpen(inv)"
                >
                  {{ locale === 'en' ? 'Reopen' : 'Reaktivieren' }}
                </UButton>
                <UButton
                  v-if="isAdmin"
                  color="error"
                  variant="ghost"
                  size="xs"
                  icon="i-lucide-trash-2"
                  class="rounded-full"
                  :aria-label="locale === 'en' ? 'Delete invoice' : 'Rechnung löschen'"
                  @click="promptDeleteFromRow(inv)"
                />
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <USlideover
      v-model:open="inspectorOpen"
      :title="selected?.invoiceNumber ?? t('nav.finance')"
      :description="selected?.lecturerName ?? ''"
    >
      <template #body>
        <div v-if="selected" class="space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5">
              <CourseStatusBadge :status="selected.status" />
              <span
                v-if="
                  urgencyMeta(selected).key !== 'paid' && urgencyMeta(selected).key !== 'rejected'
                "
                class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold"
                :class="urgencyMeta(selected).classes"
              >
                <span
                  class="size-1.5 shrink-0 rounded-full"
                  :class="urgencyMeta(selected).dot"
                  aria-hidden="true"
                />
                {{ urgencyMeta(selected).label }}
              </span>
            </div>
            <MoneyText
              :cents="selected.amountCents"
              :currency="selected.currency ?? 'EUR'"
              class="text-2xl"
            />
          </div>

          <UAlert
            v-if="selected.amountMismatch"
            color="warning"
            variant="subtle"
            icon="i-lucide-alert-triangle"
            :title="
              locale === 'en'
                ? 'Amount differs from agreed fee'
                : 'Betrag weicht vom vereinbarten Honorar ab'
            "
          >
            <template #description>
              <div class="flex flex-wrap items-center gap-2 text-xs">
                <span>{{ locale === 'en' ? 'Expected:' : 'Erwartet:' }}</span>
                <MoneyText
                  :cents="selected.expectedAmountCents ?? 0"
                  :currency="selected.currency ?? 'EUR'"
                />
                <span>· Δ</span>
                <MoneyText
                  :cents="selected.deltaCents ?? 0"
                  :currency="selected.currency ?? 'EUR'"
                  :show-converted="false"
                />
              </div>
            </template>
          </UAlert>

          <div
            :class="`tone-${statusTone(selected.status)}`"
            class="lum-card space-y-2.5 rounded-2xl p-4 text-sm"
          >
            <div class="flex justify-between gap-2">
              <span class="text-[var(--lum-muted)]">{{ t('courses.lecturer') }}</span>
              <span class="font-semibold text-[var(--lum-fg)]">{{ selected.lecturerName }}</span>
            </div>
            <div class="flex justify-between gap-2">
              <span class="text-[var(--lum-muted)]">{{ t('finance.linkedCourse') }}</span>
              <span class="text-right font-medium text-[var(--lum-fg)]">
                {{ selected.courseCode ? `${selected.courseCode} · ${selected.courseTitle}` : '—' }}
              </span>
            </div>
            <div class="flex justify-between gap-2">
              <span class="text-[var(--lum-muted)]">{{ t('common.date') }}</span>
              <span class="font-mono-num text-[var(--lum-fg)]">{{
                selected.createdAt.slice(0, 10)
              }}</span>
            </div>
            <div v-if="selected.dueDate" class="flex justify-between gap-2">
              <span class="text-[var(--lum-muted)]">
                {{ locale === 'en' ? 'Due date' : 'Fälligkeitsdatum' }}
              </span>
              <span class="font-mono-num font-semibold text-[var(--lum-fg)]">
                {{ selected.dueDate }}
              </span>
            </div>
            <div v-if="selected.checkedAt" class="flex justify-between gap-2">
              <span class="text-[var(--lum-muted)]">
                {{ locale === 'en' ? 'Checked at' : 'Geprüft am' }}
              </span>
              <span class="font-mono-num font-semibold text-[var(--lum-primary)]">
                {{ selected.checkedAt.slice(0, 10) }}
              </span>
            </div>
            <div v-if="selected.paidAt" class="flex justify-between gap-2">
              <span class="text-[var(--lum-muted)]">{{ t('finance.paidAt') }}</span>
              <span class="font-mono-num font-semibold text-[var(--lum-success)]">
                {{ selected.paidAt.slice(0, 10) }}
              </span>
            </div>
          </div>

          <div
            v-if="selected.fileId"
            class="lum-subtile flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5"
          >
            <div class="flex min-w-0 items-center gap-2.5">
              <ToneAvatarOrb icon="i-lucide-file-text" tone="blue" size="sm" />
              <span class="truncate text-xs font-semibold text-[var(--lum-fg)]">
                {{ selected.fileName || t('finance.pdfFile') }}
              </span>
            </div>
            <div class="flex shrink-0 items-center gap-1">
              <UButton
                color="neutral"
                variant="ghost"
                size="xs"
                icon="i-lucide-eye"
                class="rounded-full"
                :aria-label="t('materials.preview')"
                @click="openInvoicePreview(selected)"
              />
              <UButton
                :to="`/api/files/${selected.fileId}`"
                external
                color="primary"
                variant="soft"
                size="xs"
                icon="i-lucide-download"
                class="rounded-full"
              >
                {{ t('common.download') }}
              </UButton>
            </div>
          </div>

          <div
            v-if="!showManagementControls && selected.notes"
            class="lum-subtile rounded-2xl p-3.5 text-xs"
          >
            <div class="mb-1 font-semibold text-[var(--lum-muted)]">{{ t('common.notes') }}</div>
            <p class="whitespace-pre-line text-[var(--lum-fg)]">{{ selected.notes }}</p>
          </div>

          <!-- Management Edit Form (Admin & Manager, blocked on manager's own invoice) -->
          <div
            v-if="canMutateInvoice(selected)"
            class="space-y-3 border-t border-[var(--lum-hairline)] pt-4"
          >
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <UFormField :label="t('finance.invoiceNumber')">
                <UInput v-model="editNumber" class="font-mono-num w-full" />
              </UFormField>
              <UFormField :label="t('finance.amount')">
                <UInput v-model="editAmountEuro" class="font-mono-num w-full" />
              </UFormField>
              <UFormField :label="locale === 'en' ? 'Currency' : 'Währung'">
                <USelect
                  v-model="editCurrency"
                  :items="currencyItems"
                  value-key="value"
                  class="w-full"
                />
              </UFormField>
            </div>
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <UFormField :label="t('common.status')">
                <USelect
                  v-model="editStatus"
                  :items="statusItems"
                  value-key="value"
                  class="w-full"
                />
              </UFormField>
              <UFormField :label="locale === 'en' ? 'Due date' : 'Fälligkeitsdatum'">
                <UInput v-model="editDueDate" type="date" class="font-mono-num w-full" />
              </UFormField>
            </div>
            <UFormField :label="t('common.notes')">
              <UTextarea v-model="actionNotes" :rows="3" class="w-full" />
            </UFormField>

            <div class="flex flex-wrap gap-2">
              <UButton
                color="primary"
                icon="i-lucide-save"
                :loading="busy"
                @click="saveInvoiceChanges"
              >
                {{ t('common.save') }}
              </UButton>
              <UButton
                v-if="selected.status === 'open'"
                color="info"
                variant="soft"
                icon="i-lucide-clipboard-check"
                :loading="busy"
                @click="markChecked()"
              >
                {{ locale === 'en' ? 'Mark checked' : 'Als geprüft markieren' }}
              </UButton>
              <UButton
                v-if="selected.status === 'open' || selected.status === 'checked'"
                color="success"
                variant="soft"
                icon="i-lucide-check-circle"
                :loading="busy"
                @click="markPaid()"
              >
                {{ t('finance.markPaid') }}
              </UButton>
              <UButton
                v-else
                color="warning"
                variant="soft"
                icon="i-lucide-rotate-ccw"
                :loading="busy"
                @click="markOpen()"
              >
                {{ locale === 'en' ? 'Set back to Open' : 'Wieder auf Offen setzen' }}
              </UButton>
              <UButton
                v-if="selected.status !== 'rejected'"
                color="error"
                variant="soft"
                icon="i-lucide-x-circle"
                :loading="busy"
                @click="markRejected"
              >
                {{ t('finance.markRejected') }}
              </UButton>
            </div>
          </div>
        </div>
      </template>

      <template #footer>
        <div class="flex w-full items-center justify-between gap-2">
          <UButton
            v-if="isAdmin && selected"
            color="error"
            variant="ghost"
            icon="i-lucide-trash-2"
            @click="deleteConfirmOpen = true"
          >
            {{ locale === 'en' ? 'Delete invoice' : 'Rechnung löschen' }}
          </UButton>
          <span v-else />
          <UButton color="neutral" variant="outline" @click="inspectorOpen = false">
            {{ t('common.close') }}
          </UButton>
        </div>
      </template>
    </USlideover>

    <ConfirmActionModal
      v-model:open="deleteConfirmOpen"
      :title="locale === 'en' ? 'Delete invoice?' : 'Rechnung löschen?'"
      :description="
        locale === 'en'
          ? 'Deleting this invoice unlocks the linked course so the lecturer can submit a replacement invoice.'
          : 'Durch das Löschen wird der verknüpfte Kurs wieder freigegeben, sodass eine Ersatzrechnung eingereicht werden kann.'
      "
      danger
      :loading="deleting"
      @confirm="confirmDeleteInvoice"
    />

    <FilePreviewModal v-model:open="previewOpen" :file="previewFile" />
  </div>
</template>
