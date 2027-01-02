<script setup lang="ts">
import type { PayoutModeType, UserRole } from '#shared/schemas/common'
import {
  defaultPayoutForRole,
  formatPayoutRule,
  formatPayoutValueInput,
  parsePayoutInput,
} from '#shared/utils/money'
import { extractApiErrorCode, formatApiError } from '~/utils/error'

export interface GovernanceCompanyOption {
  id: string
  code: string
  name: string
}

export interface GovernanceLecturerDetail {
  id: string
  role?: UserRole
  canBookCourses?: boolean
  payoutMode?: PayoutModeType
  payoutValue?: number
  isBlockedByCompany?: boolean
  blockReason?: string | null
  blockedByCompanyIds?: string[]
  blocks?: Array<{ id: string; companyId: string; companyName: string; reason: string }>
}

const props = defineProps<{
  detail: GovernanceLecturerDetail
  companies: GovernanceCompanyOption[]
  canEditPayoutAndBooking: boolean
}>()

const emit = defineEmits<{
  updated: []
  refresh: []
}>()

const { locale, t, tr } = useLocale()
const { user, isManagement, isCompany } = useAuthSession()
const toast = useToast()

const rolePayoutDefaults = computed(() => defaultPayoutForRole(props.detail?.role ?? 'lecturer'))
const payoutMode = ref<PayoutModeType>('percent')
const payoutRaw = ref('50')
const togglingBooking = ref(false)
const savingPayout = ref(false)
const blockCompanyId = ref('')
const blockReason = ref('')
const savingBlock = ref(false)
const isSyncingMode = ref(false)

const payoutModeItems = computed(() => [
  { label: t('courses.payoutPercent'), value: 'percent' },
  { label: t('courses.payoutFixed'), value: 'fixed' },
  { label: t('courses.payoutDaily'), value: 'daily' },
])

const payoutValueLabel = computed(() =>
  payoutMode.value === 'percent'
    ? t('courses.payoutPercent')
    : payoutMode.value === 'daily'
      ? t('courses.payoutDaily')
      : t('courses.payoutFixed'),
)

const unblockedCompanies = computed(() => {
  const blockedIds = new Set(props.detail.blockedByCompanyIds ?? [])
  return props.companies
    .filter((c) => !blockedIds.has(c.id))
    .map((c) => ({ label: `${c.code} · ${c.name}`, value: c.id }))
})

function syncFromDetail(data: GovernanceLecturerDetail) {
  isSyncingMode.value = true
  const defaults = defaultPayoutForRole(data.role ?? 'lecturer')
  const mode = data.payoutMode ?? defaults.mode
  payoutMode.value = mode
  const fallbackVal = mode === defaults.mode ? defaults.value : 0
  payoutRaw.value = formatPayoutValueInput(
    mode,
    data.payoutValue ?? fallbackVal,
    locale.value,
    mode === 'percent' ? String(defaults.value / 100) : '0',
  )
  blockCompanyId.value =
    props.companies.find((c) => !(data.blockedByCompanyIds ?? []).includes(c.id))?.id ?? ''
  nextTick(() => {
    isSyncingMode.value = false
  })
}

watch(
  () => [props.detail.id, props.detail.role, props.detail.payoutMode, props.detail.payoutValue],
  () => syncFromDetail(props.detail),
  { immediate: true },
)

watch(payoutMode, (next, prev) => {
  if (isSyncingMode.value || next === prev) return
  if (next === 'percent') {
    payoutRaw.value = formatPayoutValueInput(
      'percent',
      rolePayoutDefaults.value.mode === 'percent' ? rolePayoutDefaults.value.value : 5000,
      locale.value,
      '50',
    )
  } else {
    payoutRaw.value = formatPayoutValueInput(next, 0, locale.value, '0')
  }
})

async function applyPayoutUpdate(
  body: { payoutMode: PayoutModeType; payoutValue: number; canBookCourses?: boolean },
  title: string,
) {
  await $fetch(`/api/lecturers/${props.detail.id}/payout`, {
    method: 'PUT',
    body,
  })
  clearGlobalSearchCache()
  toast.add({ color: 'success', title })
  emit('refresh')
  emit('updated')
}

async function toggleCanBookCourses() {
  if (!isManagement.value) return
  const nextVal = !props.detail.canBookCourses
  const defaults = rolePayoutDefaults.value
  togglingBooking.value = true
  try {
    await applyPayoutUpdate(
      {
        payoutMode: props.detail.payoutMode ?? defaults.mode,
        payoutValue: props.detail.payoutValue ?? defaults.value,
        canBookCourses: nextVal,
      },
      nextVal
        ? tr('Kursbuchung freigeschaltet.', 'Course booking approved.')
        : tr('Kursbuchung deaktiviert.', 'Course booking revoked.'),
    )
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    togglingBooking.value = false
  }
}

async function savePayoutRule() {
  if (!isManagement.value) return
  const parsed = parsePayoutInput(payoutMode.value, payoutRaw.value)
  if (!parsed.ok) {
    toast.add({ color: 'error', title: tr('Ungültiger Vergütungswert', 'Invalid payout value') })
    return
  }
  savingPayout.value = true
  try {
    await applyPayoutUpdate(
      { payoutMode: payoutMode.value, payoutValue: parsed.value },
      t('directory.payoutUpdated'),
    )
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    savingPayout.value = false
  }
}

async function setCompanyBlock(companyId: string, blocked: boolean) {
  if (!companyId) return
  savingBlock.value = true
  try {
    if (blocked) {
      const trimmedReason = blockReason.value.trim()
      await $fetch(`/api/companies/${companyId}/blocks`, {
        method: 'POST',
        body: {
          lecturerId: props.detail.id,
          reason: trimmedReason.length >= 3 ? trimmedReason : '',
        },
      })
      blockReason.value = ''
    } else {
      await $fetch(`/api/companies/${companyId}/blocks/${props.detail.id}`, { method: 'DELETE' })
    }
    clearGlobalSearchCache()
    toast.add({
      color: 'success',
      title: blocked
        ? tr('Dozent für Unternehmen gesperrt.', 'Lecturer blocked for company.')
        : tr('Sperre aufgehoben.', 'Block lifted.'),
    })
    emit('refresh')
    emit('updated')
  } catch (err) {
    if (extractApiErrorCode(err) === 'BLOCK_DEADLINE_PASSED') {
      const lecturerId = props.detail.id
      const reason =
        blockReason.value.trim() ||
        tr(
          'Sperrantrag wegen kurzfristigem Kursstart (< 7 Tage).',
          'Block request within 7 days of start.',
        )
      toast.add({
        color: 'warning',
        title: formatApiError(err, locale.value),
        actions: [
          {
            label: tr('Änderungsantrag senden', 'Send change request'),
            onClick: async () => {
              try {
                await $fetch('/api/change-requests', {
                  method: 'POST',
                  body: { lecturerId, requestType: 'block_lecturer', reason },
                })
                blockReason.value = ''
                toast.add({
                  color: 'success',
                  title: tr(
                    'Änderungsantrag an das Management gesendet.',
                    'Change request sent to management.',
                  ),
                })
              } catch (reqErr) {
                toast.add({ color: 'error', title: formatApiError(reqErr, locale.value) })
              }
            },
          },
        ],
      })
    } else {
      toast.add({ color: 'error', title: formatApiError(err, locale.value) })
    }
  } finally {
    savingBlock.value = false
  }
}
</script>

<template>
  <div class="space-y-5">
    <!-- Management Quick Booking Approval Card -->
    <div
      v-if="props.canEditPayoutAndBooking"
      :class="props.detail.canBookCourses ? 'tone-mint' : 'tone-yellow'"
      class="lum-glass-panel flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4"
    >
      <div class="space-y-0.5">
        <div class="flex items-center gap-1.5 text-xs font-bold text-[var(--lum-fg)]">
          <UIcon
            :name="props.detail.canBookCourses ? 'i-lucide-calendar-check' : 'i-lucide-clock'"
            class="size-4"
            :class="
              props.detail.canBookCourses
                ? 'text-[var(--lum-success)]'
                : 'text-[var(--lum-warning)]'
            "
            aria-hidden="true"
          />
          <span>{{ t('directory.canBookCourses') }}</span>
        </div>
        <p class="text-xs text-[var(--lum-muted)]">
          {{
            props.detail.canBookCourses
              ? t('directory.bookingActive')
              : t('directory.bookingLocked')
          }}
        </p>
      </div>
      <UButton
        :color="props.detail.canBookCourses ? 'warning' : 'success'"
        variant="soft"
        size="xs"
        :icon="props.detail.canBookCourses ? 'i-lucide-shield-off' : 'i-lucide-shield-check'"
        class="rounded-full"
        :loading="togglingBooking"
        @click="toggleCanBookCourses"
      >
        {{
          props.detail.canBookCourses
            ? tr('Freischaltung entziehen', 'Revoke approval')
            : tr('Jetzt freischalten', 'Approve booking')
        }}
      </UButton>
    </div>

    <!-- Management Individual Payout Rule -->
    <div
      v-if="props.canEditPayoutAndBooking"
      class="space-y-3 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] p-4"
    >
      <div class="flex items-center justify-between gap-2">
        <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
          {{ t('directory.payoutSettings') }}
        </h3>
        <span
          v-if="props.detail.payoutMode && typeof props.detail.payoutValue === 'number'"
          class="font-mono-num text-xs font-semibold text-[var(--lum-primary)]"
        >
          {{ formatPayoutRule(props.detail.payoutMode, props.detail.payoutValue, locale) }}
        </span>
      </div>
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <UFormField :label="t('courses.payoutRule')">
          <USelect v-model="payoutMode" :items="payoutModeItems" value-key="value" class="w-full" />
        </UFormField>
        <UFormField :label="payoutValueLabel">
          <UInput v-model="payoutRaw" class="font-mono-num w-full" />
        </UFormField>
      </div>
      <div class="flex justify-end">
        <UButton
          color="primary"
          variant="soft"
          size="sm"
          icon="i-lucide-save"
          :loading="savingPayout"
          @click="savePayoutRule"
        >
          {{ t('common.save') }}
        </UButton>
      </div>
    </div>

    <!-- Company & Management Block / Unblock Section -->
    <div
      v-if="(isCompany && user?.companyId) || isManagement"
      class="space-y-3 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] p-4"
    >
      <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
        {{
          isCompany && props.detail.isBlockedByCompany
            ? t('directory.unblockLecturer')
            : t('directory.blockLecturer')
        }}
      </h3>

      <div v-if="isCompany && user?.companyId && props.detail.isBlockedByCompany" class="space-y-2">
        <p v-if="props.detail.blockReason" class="text-xs text-[var(--lum-muted)]">
          {{ props.detail.blockReason }}
        </p>
        <UButton
          color="success"
          variant="soft"
          size="sm"
          icon="i-lucide-check-circle"
          :loading="savingBlock"
          @click="setCompanyBlock(user.companyId, false)"
        >
          {{ t('directory.unblockLecturer') }}
        </UButton>
      </div>

      <div v-if="isManagement && (props.detail.blocks ?? []).length > 0" class="space-y-2">
        <div
          v-for="b in props.detail.blocks"
          :key="b.id"
          class="flex items-center justify-between gap-2 rounded-xl border border-rose-500/25 bg-rose-500/6 px-3 py-2 text-xs"
        >
          <div class="min-w-0">
            <div class="font-semibold text-[var(--lum-danger)]">{{ b.companyName }}</div>
            <div v-if="b.reason" class="truncate text-[var(--lum-muted)]">{{ b.reason }}</div>
          </div>
          <UButton
            color="neutral"
            variant="outline"
            size="xs"
            :loading="savingBlock"
            @click="setCompanyBlock(b.companyId, false)"
          >
            {{ t('directory.unblockLecturer') }}
          </UButton>
        </div>
      </div>

      <div
        v-if="
          (isCompany && user?.companyId && !props.detail.isBlockedByCompany) ||
          (isManagement && unblockedCompanies.length > 0)
        "
        class="space-y-2.5"
      >
        <USelect
          v-if="isManagement"
          v-model="blockCompanyId"
          :items="unblockedCompanies"
          value-key="value"
          class="w-full"
        />
        <UInput
          v-model="blockReason"
          class="w-full"
          :placeholder="tr('Grund (optional)…', 'Reason (optional)…')"
        />
        <UButton
          color="error"
          variant="soft"
          size="sm"
          icon="i-lucide-ban"
          :disabled="isManagement && !blockCompanyId"
          :loading="savingBlock"
          @click="
            setCompanyBlock(isCompany && user?.companyId ? user.companyId : blockCompanyId, true)
          "
        >
          {{ t('directory.blockLecturer') }}
        </UButton>
      </div>
    </div>
  </div>
</template>
