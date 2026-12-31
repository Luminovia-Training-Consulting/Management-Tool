<script setup lang="ts">
import { euroToCentsSchema } from '#shared/schemas/common'
import type { InvoiceStatus } from '#shared/schemas/finance'
import { formatApiError } from '~/utils/error'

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
  fileId: string | null
  fileName: string | null
  amountCents: number
  status: InvoiceStatus
  notes: string
  paidAt: string | null
  paidByUserId: string | null
  createdAt: string
  updatedAt: string
}

const props = withDefaults(
  defineProps<{
    invoices: InvoiceItem[]
    loading?: boolean
  }>(),
  {
    loading: false,
  },
)

const emit = defineEmits<{
  updated: []
}>()

const { locale, t } = useLocale()
const { isAdmin } = useAuthSession()
const toast = useToast()

const selected = ref<InvoiceItem | null>(null)
const inspectorOpen = ref(false)
const editNumber = ref('')
const editAmountEuro = ref('')
const editStatus = ref<InvoiceStatus>('open')
const actionNotes = ref('')
const busy = ref(false)
const deleteConfirmOpen = ref(false)
const deleting = ref(false)

const statusItems = computed(() => [
  { label: t('statuses.open'), value: 'open' },
  { label: t('statuses.paid'), value: 'paid' },
  { label: t('statuses.rejected'), value: 'rejected' },
])

function formatEuroInput(cents: number): string {
  return (cents / 100).toFixed(2).replace('.', locale.value === 'de' ? ',' : '.')
}

function openInvoice(inv: InvoiceItem) {
  selected.value = inv
  editNumber.value = inv.invoiceNumber
  editAmountEuro.value = formatEuroInput(inv.amountCents)
  editStatus.value = inv.status
  actionNotes.value = inv.notes ?? ''
  inspectorOpen.value = true
}

async function saveInvoiceChanges() {
  if (!selected.value || !isAdmin.value) return
  const parsedAmount = euroToCentsSchema.safeParse(editAmountEuro.value)
  if (!editNumber.value.trim() || !parsedAmount.success || parsedAmount.data <= 0) {
    toast.add({
      color: 'error',
      title:
        locale.value === 'en'
          ? 'Please enter a valid invoice number and Euro amount.'
          : 'Bitte gültige Rechnungsnummer und Euro-Betrag eingeben.',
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

async function markPaid() {
  if (!selected.value || !isAdmin.value) return
  busy.value = true
  try {
    await $fetch(`/api/invoices/${selected.value.id}/pay`, {
      method: 'POST',
      body: { notes: actionNotes.value.trim() || undefined },
    })
    toast.add({ color: 'success', title: t('finance.invoicePaid') })
    inspectorOpen.value = false
    emit('updated')
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    busy.value = false
  }
}

async function markRejected() {
  if (!selected.value || !isAdmin.value) return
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
    <div v-if="loading" class="tone-mint surface-bento space-y-2.5 rounded-3xl p-4">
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
      class="lum-table-region tone-mint surface-bento rounded-3xl p-3 sm:p-4"
    >
      <table class="w-full min-w-[680px] border-separate border-spacing-y-2.5 text-left text-sm">
        <thead>
          <tr>
            <th
              class="px-4 py-1.5 text-[11px] font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
            >
              {{ t('finance.invoiceNumber') }}
            </th>
            <th
              v-if="isAdmin"
              class="px-4 py-1.5 text-[11px] font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
            >
              {{ t('courses.lecturer') }}
            </th>
            <th
              class="px-4 py-1.5 text-[11px] font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
            >
              {{ t('finance.linkedCourse') }}
            </th>
            <th
              class="px-4 py-1.5 text-right text-[11px] font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
            >
              {{ t('finance.amount') }}
            </th>
            <th
              class="px-4 py-1.5 text-[11px] font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
            >
              {{ t('common.status') }}
            </th>
            <th
              class="px-4 py-1.5 text-[11px] font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
            >
              {{ t('common.date') }}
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
              v-if="isAdmin"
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
              <MoneyText :cents="inv.amountCents" />
            </td>
            <td
              class="border-y border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-4 py-3 transition-colors group-hover:bg-[var(--lum-accent)]/25"
            >
              <CourseStatusBadge :status="inv.status" />
            </td>
            <td
              class="font-mono-num border-y border-r border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-4 py-3 text-xs text-[var(--lum-muted)] transition-colors last:rounded-r-2xl group-hover:bg-[var(--lum-accent)]/25"
            >
              {{ inv.createdAt.slice(0, 10) }}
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
          <div class="flex items-center justify-between gap-2">
            <CourseStatusBadge :status="selected.status" />
            <MoneyText :cents="selected.amountCents" class="text-2xl" />
          </div>

          <div
            :class="`tone-${statusTone(selected.status)}`"
            class="surface-tile space-y-2.5 rounded-2xl p-4 text-sm"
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

          <div v-if="!isAdmin && selected.notes" class="lum-subtile rounded-2xl p-3.5 text-xs">
            <div class="mb-1 font-semibold text-[var(--lum-muted)]">{{ t('common.notes') }}</div>
            <p class="whitespace-pre-line text-[var(--lum-fg)]">{{ selected.notes }}</p>
          </div>

          <!-- Admin Edit Form -->
          <div v-if="isAdmin" class="space-y-3 border-t border-[var(--lum-hairline)] pt-4">
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <UFormField :label="t('finance.invoiceNumber')">
                <UInput v-model="editNumber" class="font-mono-num w-full" />
              </UFormField>
              <UFormField :label="t('finance.amount')">
                <UInput v-model="editAmountEuro" class="font-mono-num w-full" />
              </UFormField>
            </div>
            <UFormField :label="t('common.status')">
              <USelect v-model="editStatus" :items="statusItems" value-key="value" class="w-full" />
            </UFormField>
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
                v-if="selected.status !== 'paid'"
                color="success"
                variant="soft"
                icon="i-lucide-check-circle"
                :loading="busy"
                @click="markPaid"
              >
                {{ t('finance.markPaid') }}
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
            {{ t('common.delete') }}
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
          ? 'The invoice and its unreferenced PDF file will be permanently deleted.'
          : 'Die Rechnung und eine nicht anderweitig referenzierte PDF-Datei werden dauerhaft gelöscht.'
      "
      danger
      :loading="deleting"
      @confirm="confirmDeleteInvoice"
    />
  </div>
</template>
