<script setup lang="ts">
import type { InvoiceStatus } from '#shared/schemas/finance'

export interface InvoiceItem {
  id: string
  invoiceNumber: string
  lecturerId: string
  lecturerName: string
  lecturerEmail: string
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
const actionNotes = ref('')
const busy = ref(false)

function openInvoice(inv: InvoiceItem) {
  selected.value = inv
  actionNotes.value = inv.notes ?? ''
  inspectorOpen.value = true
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
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Action failed' })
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
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Action failed' })
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div>
    <div v-if="loading" class="lum-card space-y-3 p-5">
      <div v-for="n in 4" :key="n" class="shimmer-bar h-11 rounded-xl" />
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
      class="lum-table-region lum-card"
    >
      <table class="w-full min-w-[680px] border-collapse text-left text-sm">
        <thead class="border-b border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)]">
          <tr>
            <th
              class="px-4 py-3 text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
            >
              {{ t('finance.invoiceNumber') }}
            </th>
            <th
              v-if="isAdmin"
              class="px-4 py-3 text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
            >
              {{ t('courses.lecturer') }}
            </th>
            <th
              class="px-4 py-3 text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
            >
              {{ t('finance.linkedCourse') }}
            </th>
            <th
              class="px-4 py-3 text-right text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
            >
              {{ t('finance.amount') }}
            </th>
            <th
              class="px-4 py-3 text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
            >
              {{ t('common.status') }}
            </th>
            <th
              class="px-4 py-3 text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
            >
              {{ t('common.date') }}
            </th>
          </tr>
        </thead>
        <tbody class="divide-y divide-[var(--lum-hairline)]">
          <tr
            v-for="inv in props.invoices"
            :key="inv.id"
            class="cursor-pointer transition-colors hover:bg-[var(--lum-surface-muted)]/70"
            @click="openInvoice(inv)"
          >
            <td class="px-4 py-3">
              <button
                type="button"
                class="font-mono-num cursor-pointer font-semibold text-[var(--lum-primary)] hover:underline"
              >
                {{ inv.invoiceNumber }}
              </button>
            </td>
            <td v-if="isAdmin" class="px-4 py-3 font-medium text-[var(--lum-fg)]">
              {{ inv.lecturerName }}
            </td>
            <td class="px-4 py-3 text-xs text-[var(--lum-muted)]">
              <span v-if="inv.courseCode" class="font-mono-num font-semibold text-[var(--lum-fg)]">
                {{ inv.courseCode }}
              </span>
              <span v-if="inv.courseTitle"> · {{ inv.courseTitle }}</span>
              <span v-if="!inv.courseCode">—</span>
            </td>
            <td class="px-4 py-3 text-right">
              <MoneyText :cents="inv.amountCents" />
            </td>
            <td class="px-4 py-3">
              <CourseStatusBadge :status="inv.status" />
            </td>
            <td class="font-mono-num px-4 py-3 text-xs text-[var(--lum-muted)]">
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
            class="space-y-2 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] p-4 text-sm"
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
            class="flex items-center justify-between gap-2 rounded-xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-3 py-2.5"
          >
            <div class="flex min-w-0 items-center gap-2">
              <UIcon name="i-lucide-file-text" class="size-4 shrink-0 text-[var(--lum-primary)]" />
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
            >
              {{ t('common.download') }}
            </UButton>
          </div>

          <div
            v-if="!isAdmin && selected.notes"
            class="rounded-xl border border-[var(--lum-hairline)] p-3 text-xs"
          >
            <div class="mb-1 font-semibold text-[var(--lum-muted)]">{{ t('common.notes') }}</div>
            <p class="whitespace-pre-line text-[var(--lum-fg)]">{{ selected.notes }}</p>
          </div>

          <div v-if="isAdmin" class="space-y-3 border-t border-[var(--lum-hairline)] pt-4">
            <UFormField :label="t('common.notes')">
              <UTextarea v-model="actionNotes" :rows="3" class="w-full" />
            </UFormField>

            <div class="flex flex-wrap gap-2">
              <UButton
                v-if="selected.status !== 'paid'"
                color="success"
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
        <div class="flex w-full justify-end">
          <UButton color="neutral" variant="outline" @click="inspectorOpen = false">
            {{ t('common.close') }}
          </UButton>
        </div>
      </template>
    </USlideover>
  </div>
</template>
