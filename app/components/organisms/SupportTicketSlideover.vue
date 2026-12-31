<script setup lang="ts">
import type { TicketCategory, TicketPriority, TicketStatus } from '#shared/schemas/support'

export interface TicketMessageItem {
  id: string
  ticketId: string
  authorUserId: string | null
  authorName: string
  authorRole: string
  body: string
  createdAt: string
}

export interface TicketDetailItem {
  id: string
  ticketCode: string
  authorUserId: string
  authorName: string
  authorEmail: string
  authorRole: string
  subject: string
  category: TicketCategory
  priority: TicketPriority
  status: TicketStatus
  messageCount: number
  createdAt: string
  updatedAt: string
  messages?: TicketMessageItem[]
}

const open = defineModel<boolean>('open', { default: false })

const props = defineProps<{
  ticketId: string | null
}>()

const emit = defineEmits<{
  updated: []
}>()

const { locale, t } = useLocale()
const { user, isAdmin } = useAuthSession()
const toast = useToast()

const ticket = ref<TicketDetailItem | null>(null)
const loading = ref(false)
const replyBody = ref('')
const sending = ref(false)
const statusValue = ref<TicketStatus>('open')
const updatingStatus = ref(false)
const deleteConfirmOpen = ref(false)
const deleting = ref(false)

const statusOptions = computed(() =>
  isAdmin.value
    ? [
        { label: t('statuses.open'), value: 'open' },
        { label: t('statuses.in_progress'), value: 'in_progress' },
        { label: t('statuses.resolved'), value: 'resolved' },
        { label: t('statuses.closed'), value: 'closed' },
      ]
    : [
        { label: t('statuses.resolved'), value: 'resolved' },
        { label: t('statuses.closed'), value: 'closed' },
      ],
)

async function loadTicket() {
  if (!props.ticketId) {
    ticket.value = null
    return
  }
  loading.value = true
  try {
    const res = await $fetch<TicketDetailItem>(`/api/support/tickets/${props.ticketId}`)
    ticket.value = res
    statusValue.value = res.status
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Load failed' })
  } finally {
    loading.value = false
  }
}

watch(
  () => [open.value, props.ticketId],
  ([isOpen]) => {
    if (isOpen && props.ticketId) {
      replyBody.value = ''
      loadTicket()
    }
  },
)

async function sendReply() {
  if (!ticket.value || !replyBody.value.trim()) return
  sending.value = true
  try {
    const updated = await $fetch<TicketDetailItem>(
      `/api/support/tickets/${ticket.value.id}/messages`,
      {
        method: 'POST',
        body: { body: replyBody.value.trim() },
      },
    )
    ticket.value = updated
    statusValue.value = updated.status
    replyBody.value = ''
    emit('updated')
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Reply failed' })
  } finally {
    sending.value = false
  }
}

async function changeStatus(nextStatus: TicketStatus) {
  if (!ticket.value || nextStatus === ticket.value.status) return
  updatingStatus.value = true
  try {
    const updated = await $fetch<TicketDetailItem>(`/api/support/tickets/${ticket.value.id}`, {
      method: 'PATCH',
      body: { status: nextStatus },
    })
    ticket.value = updated
    statusValue.value = updated.status
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Status updated.' : 'Status aktualisiert.',
    })
    emit('updated')
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Update failed' })
  } finally {
    updatingStatus.value = false
  }
}

async function confirmDeleteTicket() {
  if (!ticket.value || !isAdmin.value) return
  deleting.value = true
  try {
    await $fetch(`/api/support/tickets/${ticket.value.id}`, { method: 'DELETE' })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Ticket deleted.' : 'Ticket gelöscht.',
    })
    deleteConfirmOpen.value = false
    open.value = false
    emit('updated')
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Delete failed' })
  } finally {
    deleting.value = false
  }
}
</script>

<template>
  <USlideover
    v-model:open="open"
    :title="ticket?.subject ?? t('support.tabTickets')"
    :description="ticket ? `${ticket.ticketCode} · ${ticket.authorName}` : ''"
    :ui="{ content: 'sm:max-w-xl' }"
  >
    <template #body>
      <div v-if="loading" class="space-y-3">
        <div class="shimmer-bar h-16 rounded-2xl" />
        <div class="shimmer-bar h-24 rounded-2xl" />
        <div class="shimmer-bar h-24 rounded-2xl" />
      </div>

      <div v-else-if="ticket" class="flex h-full flex-col gap-4">
        <!-- Metadata & Status Control -->
        <div
          class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] p-3.5"
        >
          <div class="flex flex-wrap items-center gap-1.5">
            <CourseStatusBadge :status="ticket.status" />
            <UBadge
              :color="ticket.priority === 'high' ? 'error' : 'neutral'"
              variant="subtle"
              size="sm"
            >
              {{ ticket.priority === 'high' ? (locale === 'en' ? 'High' : 'Hoch') : 'Normal' }}
            </UBadge>
            <UBadge color="info" variant="subtle" size="sm">
              {{
                ticket.category === 'course'
                  ? locale === 'en'
                    ? 'Course'
                    : 'Kurs'
                  : ticket.category === 'billing'
                    ? locale === 'en'
                      ? 'Billing'
                      : 'Abrechnung'
                    : ticket.category === 'technical'
                      ? locale === 'en'
                        ? 'Technical'
                        : 'Technik'
                      : ticket.category === 'account'
                        ? locale === 'en'
                          ? 'Account'
                          : 'Konto'
                        : ticket.category
              }}
            </UBadge>
          </div>

          <div v-if="isAdmin" class="w-40">
            <USelect
              v-model="statusValue"
              :items="statusOptions"
              value-key="value"
              size="sm"
              :disabled="updatingStatus"
              class="w-full"
              @update:model-value="(val) => changeStatus(val as TicketStatus)"
            />
          </div>
          <UButton
            v-else-if="ticket.status !== 'resolved' && ticket.status !== 'closed'"
            color="success"
            variant="soft"
            size="xs"
            icon="i-lucide-check-circle"
            :loading="updatingStatus"
            @click="changeStatus('resolved')"
          >
            {{ t('statuses.resolved') }}
          </UButton>
        </div>

        <!-- Thread -->
        <div class="flex-1 space-y-3 overflow-y-auto pr-1">
          <div
            v-for="msg in ticket.messages ?? []"
            :key="msg.id"
            class="rounded-2xl border p-3.5 text-sm"
            :class="
              msg.authorUserId === user?.id
                ? 'ml-6 border-[var(--lum-primary)]/30 bg-[var(--lum-accent)]/40'
                : 'mr-6 border-[var(--lum-hairline)] bg-[var(--lum-surface)]'
            "
          >
            <div class="mb-1.5 flex items-center justify-between gap-2 text-xs">
              <div class="flex items-center gap-1.5 font-semibold text-[var(--lum-fg)]">
                <span>{{ msg.authorName }}</span>
                <UBadge color="neutral" variant="subtle" size="xs">
                  {{
                    msg.authorRole === 'admin' ||
                    msg.authorRole === 'lecturer' ||
                    msg.authorRole === 'company'
                      ? t(`roles.${msg.authorRole}`)
                      : msg.authorRole
                  }}
                </UBadge>
              </div>
              <span class="font-mono-num text-[11px] text-[var(--lum-muted)]">
                {{ msg.createdAt.slice(0, 16).replace('T', ' ') }}
              </span>
            </div>
            <p class="whitespace-pre-line leading-relaxed text-[var(--lum-fg)]">{{ msg.body }}</p>
          </div>
        </div>

        <!-- Reply Box -->
        <div class="space-y-2.5 border-t border-[var(--lum-hairline)] pt-3">
          <UTextarea
            v-model="replyBody"
            :rows="3"
            class="w-full"
            :placeholder="t('support.replyPlaceholder')"
          />
          <div class="flex justify-end">
            <UButton
              color="primary"
              icon="i-lucide-send"
              :disabled="!replyBody.trim()"
              :loading="sending"
              @click="sendReply"
            >
              {{ t('support.sendReply') }}
            </UButton>
          </div>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex w-full items-center justify-between gap-2">
        <UButton
          v-if="isAdmin && ticket"
          color="error"
          variant="ghost"
          icon="i-lucide-trash-2"
          @click="deleteConfirmOpen = true"
        >
          {{ t('common.delete') }}
        </UButton>
        <span v-else />
        <UButton color="neutral" variant="outline" @click="open = false">
          {{ t('common.close') }}
        </UButton>
      </div>
    </template>
  </USlideover>

  <ConfirmActionModal
    v-model:open="deleteConfirmOpen"
    :title="locale === 'en' ? 'Delete support ticket?' : 'Support-Ticket löschen?'"
    :description="
      locale === 'en'
        ? 'This ticket and all messages inside the thread will be permanently deleted.'
        : 'Dieses Ticket und alle zugehörigen Nachrichten werden dauerhaft gelöscht.'
    "
    danger
    :loading="deleting"
    @confirm="confirmDeleteTicket"
  />
</template>
