<script setup lang="ts">
import type { TicketCategory, TicketPriority, TicketStatus } from '#shared/schemas/support'
import { formatApiError } from '~/utils/error'

export interface TicketMessageItem {
  id: string
  ticketId: string
  authorUserId: string | null
  authorName: string
  authorRole: string
  authorAvatarFileId?: string | null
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
  authorAvatarFileId?: string | null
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
const editMetaOpen = ref(false)
const savingMeta = ref(false)
const metaForm = reactive({
  subject: '',
  category: 'course' as TicketCategory,
  priority: 'normal' as TicketPriority,
})
const deleteConfirmOpen = ref(false)
const deleting = ref(false)
const msgToDelete = ref<TicketMessageItem | null>(null)
const deleteMsgConfirmOpen = ref(false)
const deletingMsg = ref(false)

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

const categoryOptions = computed(() => [
  { label: locale.value === 'en' ? 'Course' : 'Kurs', value: 'course' },
  { label: locale.value === 'en' ? 'Billing' : 'Abrechnung', value: 'billing' },
  { label: locale.value === 'en' ? 'Technical' : 'Technisch', value: 'technical' },
  { label: locale.value === 'en' ? 'Account' : 'Account', value: 'account' },
])

const priorityOptions = computed(() => [
  { label: 'Normal', value: 'normal' },
  { label: locale.value === 'en' ? 'High' : 'Hoch', value: 'high' },
])

function syncMeta(res: TicketDetailItem) {
  statusValue.value = res.status
  metaForm.subject = res.subject
  metaForm.category = res.category
  metaForm.priority = res.priority
}

async function loadTicket() {
  if (!props.ticketId) {
    ticket.value = null
    return
  }
  loading.value = true
  try {
    const res = await $fetch<TicketDetailItem>(`/api/support/tickets/${props.ticketId}`)
    ticket.value = res
    syncMeta(res)
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    loading.value = false
  }
}

watch(
  () => [open.value, props.ticketId],
  ([isOpen]) => {
    if (isOpen && props.ticketId) {
      replyBody.value = ''
      editMetaOpen.value = false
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
      { method: 'POST', body: { body: replyBody.value.trim() } },
    )
    ticket.value = updated
    syncMeta(updated)
    replyBody.value = ''
    emit('updated')
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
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
    syncMeta(updated)
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Status updated.' : 'Status aktualisiert.',
    })
    emit('updated')
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    updatingStatus.value = false
  }
}

async function saveMetadata() {
  if (!ticket.value || !isAdmin.value || metaForm.subject.trim().length < 3) return
  savingMeta.value = true
  try {
    const updated = await $fetch<TicketDetailItem>(`/api/support/tickets/${ticket.value.id}`, {
      method: 'PATCH',
      body: {
        subject: metaForm.subject.trim(),
        category: metaForm.category,
        priority: metaForm.priority,
      },
    })
    ticket.value = updated
    syncMeta(updated)
    editMetaOpen.value = false
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Ticket updated.' : 'Ticket aktualisiert.',
    })
    emit('updated')
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    savingMeta.value = false
  }
}

function promptDeleteMessage(msg: TicketMessageItem) {
  msgToDelete.value = msg
  deleteMsgConfirmOpen.value = true
}

async function confirmDeleteMessage() {
  if (!ticket.value || !msgToDelete.value || !isAdmin.value) return
  deletingMsg.value = true
  try {
    await $fetch(`/api/support/tickets/${ticket.value.id}/messages/${msgToDelete.value.id}`, {
      method: 'DELETE',
    })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Message deleted.' : 'Nachricht gelöscht.',
    })
    deleteMsgConfirmOpen.value = false
    msgToDelete.value = null
    await loadTicket()
    emit('updated')
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    deletingMsg.value = false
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
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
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
          class="space-y-3 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] p-3.5"
        >
          <div class="flex flex-wrap items-center justify-between gap-2.5">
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
                  categoryOptions.find((c) => c.value === ticket?.category)?.label ??
                  ticket.category
                }}
              </UBadge>
            </div>

            <div v-if="isAdmin" class="flex items-center gap-1.5">
              <UButton
                color="neutral"
                variant="soft"
                size="xs"
                :icon="editMetaOpen ? 'i-lucide-chevron-up' : 'i-lucide-pencil'"
                :aria-label="t('common.edit')"
                @click="editMetaOpen = !editMetaOpen"
              />
              <div class="w-36">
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

          <div
            v-if="isAdmin && editMetaOpen"
            class="space-y-3 border-t border-[var(--lum-hairline)] pt-3"
          >
            <UFormField :label="t('support.ticketSubject')">
              <UInput v-model="metaForm.subject" class="w-full" />
            </UFormField>
            <div class="grid grid-cols-2 gap-2.5">
              <UFormField :label="locale === 'en' ? 'Category' : 'Kategorie'">
                <USelect
                  v-model="metaForm.category"
                  :items="categoryOptions"
                  value-key="value"
                  size="sm"
                  class="w-full"
                />
              </UFormField>
              <UFormField :label="t('support.ticketPriority')">
                <USelect
                  v-model="metaForm.priority"
                  :items="priorityOptions"
                  value-key="value"
                  size="sm"
                  class="w-full"
                />
              </UFormField>
            </div>
            <div class="flex justify-end gap-2">
              <UButton color="neutral" variant="outline" size="xs" @click="editMetaOpen = false">
                {{ t('common.cancel') }}
              </UButton>
              <UButton
                color="primary"
                size="xs"
                icon="i-lucide-save"
                :loading="savingMeta"
                @click="saveMetadata"
              >
                {{ t('common.save') }}
              </UButton>
            </div>
          </div>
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
              <div class="flex min-w-0 items-center gap-2 font-semibold text-[var(--lum-fg)]">
                <ToneAvatarOrb
                  :name="msg.authorName"
                  :avatar-file-id="msg.authorAvatarFileId ?? null"
                  size="sm"
                />
                <span class="truncate">{{ msg.authorName }}</span>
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
              <div class="flex shrink-0 items-center gap-1">
                <span class="font-mono-num text-[11px] text-[var(--lum-muted)]">
                  {{ msg.createdAt.slice(0, 16).replace('T', ' ') }}
                </span>
                <UButton
                  v-if="isAdmin"
                  color="error"
                  variant="ghost"
                  size="xs"
                  icon="i-lucide-trash-2"
                  :aria-label="t('common.delete')"
                  @click="promptDeleteMessage(msg)"
                />
              </div>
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

  <ConfirmActionModal
    v-model:open="deleteMsgConfirmOpen"
    :title="locale === 'en' ? 'Delete message?' : 'Nachricht löschen?'"
    :description="
      locale === 'en'
        ? 'This reply will be permanently removed from the ticket thread.'
        : 'Diese Nachricht wird dauerhaft aus dem Ticket-Verlauf entfernt.'
    "
    danger
    :loading="deletingMsg"
    @confirm="confirmDeleteMessage"
  />
</template>
