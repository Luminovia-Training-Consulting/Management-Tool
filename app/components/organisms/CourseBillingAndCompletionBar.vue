<script setup lang="ts">
import type { CancellationBillingMode, ClientBillingStatus } from '#shared/schemas/common'
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'
import { clearGlobalSearchCache } from '~/composables/useGlobalSearch'
import { formatApiError } from '~/utils/error'

const props = defineProps<{
  course: CourseItem
  isManagement: boolean
  isCompany: boolean
}>()

const emit = defineEmits<{
  updated: [course: CourseItem]
  cloned: [course: CourseItem]
  error: [message: string]
}>()

const { locale, tr } = useLocale()
const toast = useToast()

const busyBilling = ref(false)
const busyArchive = ref(false)
const busyClone = ref(false)
const pendingStorno = ref<CancellationBillingMode | null>(null)
const stornoConfirmOpen = computed({
  get: () => pendingStorno.value !== null,
  set: (v: boolean) => {
    if (!v) pendingStorno.value = null
  },
})

const canStorno = computed(
  () =>
    props.course.status !== 'cancelled' &&
    props.course.status !== 'completed' &&
    !props.course.archivedAt,
)

const billingOptions = computed<Array<{ label: string; value: ClientBillingStatus }>>(() => [
  { label: tr('Nicht gestellt', 'Unbilled'), value: 'unbilled' },
  { label: tr('Rechnung gestellt', 'Invoiced'), value: 'invoiced' },
  { label: tr('Bezahlt', 'Paid'), value: 'paid' },
])

async function updateBilling(next: ClientBillingStatus) {
  if (!props.isManagement) return
  busyBilling.value = true
  try {
    const res = await $fetch<{
      clientBillingStatus: ClientBillingStatus
      clientInvoicedAt: string | null
      clientPaidAt: string | null
    }>(`/api/courses/${props.course.id}/billing`, {
      method: 'PATCH',
      body: { clientBillingStatus: next },
    })
    emit('updated', { ...props.course, ...res })
    toast.add({
      color: 'success',
      title: tr('Kundenrechnung aktualisiert.', 'Client billing updated.'),
    })
  } catch (err) {
    const msg = formatApiError(err, locale.value)
    emit('error', msg)
    toast.add({ color: 'error', title: msg })
  } finally {
    busyBilling.value = false
  }
}

async function handleClone() {
  busyClone.value = true
  try {
    const cloned = await $fetch<CourseItem>(`/api/courses/${props.course.id}/clone`, {
      method: 'POST',
    })
    clearGlobalSearchCache()
    toast.add({
      color: 'success',
      title: tr(
        `Kurs als Entwurf dupliziert (${cloned.courseCode}).`,
        `Cloned as draft (${cloned.courseCode}).`,
      ),
    })
    emit('cloned', cloned)
  } catch (err) {
    const msg = formatApiError(err, locale.value)
    emit('error', msg)
    toast.add({ color: 'error', title: msg })
  } finally {
    busyClone.value = false
  }
}

async function handleArchive(payload: {
  archived?: boolean
  stornoMode?: CancellationBillingMode
}) {
  if (!props.isManagement) return
  busyArchive.value = true
  try {
    const updated = await $fetch<CourseItem>(`/api/courses/${props.course.id}/archive`, {
      method: 'POST',
      body: payload,
    })
    toast.add({
      color: 'success',
      title: payload.archived
        ? tr('Kurs archiviert.', 'Course archived.')
        : payload.archived === false
          ? tr('Kurs wiederhergestellt.', 'Course restored.')
          : tr('Storno-Status gespeichert.', 'Cancellation billing saved.'),
    })
    pendingStorno.value = null
    emit('updated', updated)
  } catch (err) {
    const msg = formatApiError(err, locale.value)
    emit('error', msg)
    toast.add({ color: 'error', title: msg })
  } finally {
    busyArchive.value = false
  }
}
</script>

<template>
  <!-- Strictly hidden from lecturers! -->
  <div
    v-if="props.isManagement || props.isCompany"
    class="lum-subtile flex flex-wrap items-center justify-between gap-3 rounded-2xl p-3.5 text-xs"
  >
    <div class="flex flex-wrap items-center gap-3">
      <div v-if="props.isManagement" class="flex items-center gap-2">
        <span class="font-semibold text-[var(--lum-muted)]">
          {{ tr('Kundenrechnung', 'Client billing') }}:
        </span>
        <USelect
          :model-value="props.course.clientBillingStatus ?? 'unbilled'"
          :items="billingOptions"
          value-key="value"
          size="xs"
          class="w-40"
          :disabled="busyBilling"
          :aria-label="tr('Kundenrechnung', 'Client billing')"
          @update:model-value="(val) => updateBilling(val as ClientBillingStatus)"
        />
      </div>
      <div v-else-if="props.course.clientBillingStatus" class="flex items-center gap-2">
        <span class="font-semibold text-[var(--lum-muted)]">
          {{ tr('Kundenrechnung', 'Client billing') }}:
        </span>
        <CourseStatusBadge :status="props.course.clientBillingStatus" />
      </div>

      <span
        v-if="props.course.freeCancellationUntil"
        class="font-mono-num text-xs text-[var(--lum-muted)]"
      >
        {{ tr('Stornofrist:', 'Free cancel until:') }} {{ props.course.freeCancellationUntil }}
      </span>
    </div>

    <div class="flex flex-wrap items-center gap-1.5">
      <UButton
        size="xs"
        color="neutral"
        variant="outline"
        icon="i-lucide-copy"
        :loading="busyClone"
        @click="handleClone"
      >
        {{ tr('Duplizieren', 'Clone') }}
      </UButton>
      <template v-if="props.isManagement">
        <UButton
          v-if="canStorno"
          size="xs"
          color="warning"
          variant="soft"
          icon="i-lucide-ban"
          :loading="busyArchive"
          @click="pendingStorno = 'billable'"
        >
          {{ tr('Storno (berechenbar)', 'Cancel (billable)') }}
        </UButton>
        <UButton
          v-if="canStorno"
          size="xs"
          color="neutral"
          variant="soft"
          icon="i-lucide-archive"
          :loading="busyArchive"
          @click="pendingStorno = 'no_fee'"
        >
          {{ tr('Storno (kostenfrei)', 'Cancel (no fee)') }}
        </UButton>
        <UButton
          v-else-if="props.course.archivedAt"
          size="xs"
          color="success"
          variant="soft"
          icon="i-lucide-archive-restore"
          :loading="busyArchive"
          @click="handleArchive({ archived: false })"
        >
          {{ tr('Wiederherstellen', 'Restore') }}
        </UButton>
      </template>
    </div>

    <ConfirmActionModal
      v-model:open="stornoConfirmOpen"
      :title="
        pendingStorno === 'billable'
          ? tr('Kurs berechenbar stornieren & archivieren?', 'Cancel (billable) & archive course?')
          : tr('Kurs kostenfrei stornieren & archivieren?', 'Cancel (no fee) & archive course?')
      "
      :description="
        pendingStorno === 'billable'
          ? tr(
              'Der Kurs wird als berechenbar storniert und ins Archiv verschoben.',
              'The course will be marked cancelled (billable) and moved to the archive.',
            )
          : tr(
              'Der Kurs wird kostenfrei storniert und ins Archiv verschoben.',
              'The course will be marked cancelled (no fee) and moved to the archive.',
            )
      "
      :loading="busyArchive"
      danger
      @confirm="pendingStorno && handleArchive({ stornoMode: pendingStorno, archived: true })"
    />
  </div>
</template>
