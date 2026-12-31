<script setup lang="ts">
import {
  LUMINOVIA_TONES,
  type AccessType,
  type CoursePayoutMode,
  type LuminoviaTone,
} from '#shared/schemas/common'
import { formatEuroCents } from '#shared/utils/money'
import { formatApiError } from '~/utils/error'

export interface WizardCompanyOption {
  id: string
  code: string
  name: string
  labelTone: LuminoviaTone
  defaultHasCredentials?: boolean
}

export interface WizardLecturerOption {
  id: string
  name: string
  email: string
  payoutMode?: 'percent' | 'fixed' | 'daily'
  payoutValue?: number
}

export interface WizardLabelOption {
  id: string
  name: string
  tone: LuminoviaTone
  companyId?: string | null
}

export interface DraftSession {
  startDate: string
  endDate: string
  startTime: string
  endTime: string
  label: string
}

export interface WizardTemplateOption {
  id: string
  companyId: string
  companyName: string
  companyCode: string
  companyTone: LuminoviaTone
  title: string
  description: string
  className?: string
  labels?: string[]
  requiresExam: boolean
  requiresCertification: boolean
  accessType: AccessType
  credentialsProvided: boolean
  meetingLink: string | null
  companyPriceCents: number
  defaultSessions: DraftSession[]
  lecturerPayoutOverrideMode?: CoursePayoutMode
  lecturerPayoutOverrideValue?: number | null
  internalNotes?: string
}

const labelsModel = defineModel<string[]>('labels', { default: () => [] })
const payoutModeModel = defineModel<CoursePayoutMode>('payoutMode', { default: 'auto' })
const payoutRawModel = defineModel<string>('payoutRaw', { default: '50' })

const props = withDefaults(
  defineProps<{
    mode?: 'company' | 'labels' | 'payout'
    autoExpand?: boolean
    availableLabels?: WizardLabelOption[]
    priceCents?: number | null
    feeCents?: number | null
  }>(),
  {
    mode: 'company',
    autoExpand: false,
    availableLabels: () => [],
    priceCents: null,
    feeCents: null,
  },
)

const emit = defineEmits<{
  created: [company: WizardCompanyOption]
}>()

const { locale, t } = useLocale()
const toast = useToast()
const tr = (de: string, en: string) => (locale.value === 'en' ? en : de)

// Quick-Create Company state
const expanded = ref(props.autoExpand)
const saving = ref(false)
const localError = ref<string | null>(null)
const form = reactive({
  code: '',
  name: '',
  contactPerson: '',
  contactEmail: '',
  labelTone: 'blue' as LuminoviaTone,
  createAccount: true,
})

// Labels Picker state
const labelDraft = ref('')
const fetchedLabels = ref<WizardLabelOption[]>([])

watch(
  () => props.autoExpand,
  (shouldExpand) => {
    if (shouldExpand) expanded.value = true
  },
  { immediate: true },
)

onMounted(async () => {
  if (props.mode === 'labels' && props.availableLabels.length === 0) {
    fetchedLabels.value = await $fetch<WizardLabelOption[]>('/api/labels').catch(() => [])
  }
})

const effectiveLabels = computed(() =>
  props.availableLabels.length > 0 ? props.availableLabels : fetchedLabels.value,
)

const unselectedSuggestedLabels = computed(() => {
  const lower = new Set(labelsModel.value.map((l) => l.toLowerCase()))
  return effectiveLabels.value.filter((l) => !lower.has(l.name.toLowerCase()))
})

const payoutModeItems = computed(() => [
  { label: t('courses.payoutAuto'), value: 'auto' },
  { label: t('courses.payoutPercent'), value: 'percent' },
  { label: t('courses.payoutFixed'), value: 'fixed' },
  { label: t('courses.payoutDaily'), value: 'daily' },
])

const payoutValueLabel = computed(() =>
  payoutModeModel.value === 'percent'
    ? t('courses.payoutPercent')
    : payoutModeModel.value === 'daily'
      ? t('courses.payoutDaily')
      : t('courses.payoutFixed'),
)

const financialPreviewCards = computed(() => {
  if (props.priceCents === null || props.feeCents === null) return []
  const margin = props.priceCents - props.feeCents
  const pct = props.priceCents > 0 ? Math.round((margin / props.priceCents) * 100) : 0
  return [
    {
      label: t('courses.companyPrice'),
      amount: formatEuroCents(props.priceCents, locale.value),
      tone: 'tone-blue',
      pct: null,
    },
    {
      label: t('courses.lecturerFee'),
      amount: formatEuroCents(props.feeCents, locale.value),
      tone: 'tone-mint',
      pct: null,
    },
    {
      label: t('courses.platformShare'),
      amount: formatEuroCents(margin, locale.value),
      tone: 'tone-lilac',
      pct,
    },
  ]
})

function toneForLabel(name: string): LuminoviaTone {
  const found = effectiveLabels.value.find((l) => l.name.toLowerCase() === name.toLowerCase())
  if (found && LUMINOVIA_TONES.includes(found.tone)) return found.tone
  let h = 0
  for (let i = 0; i < name.length; i += 1) h = (h * 31 + name.charCodeAt(i)) >>> 0
  return LUMINOVIA_TONES[h % LUMINOVIA_TONES.length] ?? 'blue'
}

function addLabelChip(raw?: string) {
  const candidate = (raw ?? labelDraft.value).trim().slice(0, 60)
  if (!candidate || labelsModel.value.length >= 20) return
  if (!labelsModel.value.some((x) => x.toLowerCase() === candidate.toLowerCase())) {
    const canonical =
      effectiveLabels.value.find((l) => l.name.toLowerCase() === candidate.toLowerCase())?.name ??
      candidate
    labelsModel.value = [...labelsModel.value, canonical]
  }
  if (raw === undefined) labelDraft.value = ''
}

function removeLabelChip(name: string) {
  labelsModel.value = labelsModel.value.filter((l) => l !== name)
}

function onLabelInputKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter') {
    event.preventDefault()
    if (!event.isComposing && event.keyCode !== 229) addLabelChip()
  }
}

function flushPendingLabel() {
  if (labelDraft.value.trim()) addLabelChip()
}

defineExpose({ flushPendingLabel })

function resetFields() {
  Object.assign(form, {
    code: '',
    name: '',
    contactPerson: '',
    contactEmail: '',
    labelTone: 'blue' as LuminoviaTone,
    createAccount: true,
  })
  localError.value = null
}

async function handleQuickCreate() {
  localError.value = null
  const code = form.code.trim().toUpperCase()
  const name = form.name.trim()
  const contactPerson = form.contactPerson.trim()
  const contactEmail = form.contactEmail.trim()

  if (code.length < 2 || !/^[A-Za-z0-9-]+$/.test(code)) {
    localError.value = tr(
      'Code benötigt mind. 2 Buchstaben/Ziffern/Bindestriche (z. B. CBW).',
      'Code requires min. 2 letters/digits/hyphens (e.g. CBW).',
    )
    return
  }
  if (name.length < 2 || contactPerson.length < 2 || !contactEmail.includes('@')) {
    localError.value = tr(
      'Bitte Unternehmensname, Ansprechpartner und gültige Kontakt-E-Mail ausfüllen.',
      'Please fill company name, contact person, and valid email.',
    )
    return
  }

  saving.value = true
  try {
    const created = await $fetch<WizardCompanyOption>('/api/companies', {
      method: 'POST',
      body: { code, name, contactPerson, contactEmail, labelTone: form.labelTone },
    })
    let accountCreated = false
    if (form.createAccount && contactEmail) {
      const userRes = await $fetch('/api/users', {
        method: 'POST',
        body: {
          name: contactPerson,
          email: contactEmail,
          role: 'company',
          companyId: created.id,
          sendInvite: true,
        },
      }).catch(() => null)
      accountCreated = Boolean(userRes)
    }
    toast.add({
      color: 'success',
      title: accountCreated
        ? tr(
            'Unternehmen & Account angelegt — Einladungs-E-Mail gesendet.',
            'Company & account created — invite email queued.',
          )
        : tr('Unternehmen angelegt & ausgewählt.', 'Company created & selected.'),
    })
    resetFields()
    expanded.value = false
    emit('created', created)
  } catch (err) {
    const msg = formatApiError(err, locale.value)
    localError.value = msg
    toast.add({ color: 'error', title: msg })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <!-- Step 3 Management Payout Override & 3-Column Glass Preview Strip -->
  <div v-if="mode === 'payout'" class="lum-glass-panel space-y-3.5 rounded-2xl p-4">
    <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <UFormField :label="t('courses.payoutRule')">
        <USelect
          v-model="payoutModeModel"
          :items="payoutModeItems"
          value-key="value"
          class="w-full"
        />
      </UFormField>
      <UFormField v-if="payoutModeModel !== 'auto'" :label="payoutValueLabel">
        <UInput
          v-model="payoutRawModel"
          class="font-mono-num w-full"
          :placeholder="payoutModeModel === 'percent' ? '50' : '1200,00'"
        />
      </UFormField>
    </div>

    <div
      v-if="financialPreviewCards.length > 0"
      class="grid grid-cols-1 gap-2.5 border-t border-[var(--lum-hairline)] pt-3 sm:grid-cols-3"
    >
      <div
        v-for="card in financialPreviewCards"
        :key="card.label"
        :class="card.tone"
        class="surface-tile rounded-xl p-3"
      >
        <div class="text-[10px] font-semibold tracking-wider text-[var(--lum-muted)] uppercase">
          {{ card.label }}
        </div>
        <div class="mt-1 flex items-center gap-1.5">
          <span
            class="font-mono-num text-sm font-bold"
            :class="card.pct !== null ? 'text-[var(--lum-success)]' : 'text-[var(--lum-fg)]'"
          >
            {{ card.amount }}
          </span>
          <span
            v-if="card.pct !== null"
            class="font-mono-num rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-[var(--lum-success)]"
          >
            {{ card.pct }}%
          </span>
        </div>
      </div>
    </div>
  </div>

  <!-- Step 1 Interactive Topics & Labels Tag-Chip Picker -->
  <div v-else-if="mode === 'labels'" class="space-y-1.5">
    <label class="block text-sm font-medium text-[var(--lum-fg)]">{{ t('courses.labels') }}</label>
    <div class="lum-subtile space-y-2.5 rounded-2xl p-3">
      <div v-if="labelsModel.length > 0" class="flex flex-wrap items-center gap-1.5">
        <span
          v-for="lbl in labelsModel"
          :key="lbl"
          :class="`tone-${toneForLabel(lbl)}`"
          class="lum-pill-tone inline-flex items-center gap-1 rounded-full py-0.5 pr-1.5 pl-2.5 text-xs font-semibold"
        >
          <UIcon name="i-lucide-tag" class="size-3 shrink-0" aria-hidden="true" />
          <span>{{ lbl }}</span>
          <button
            type="button"
            :aria-label="`${t('common.delete')} ${lbl}`"
            class="grid size-4 cursor-pointer place-items-center rounded-full opacity-75 hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/15"
            @click="removeLabelChip(lbl)"
          >
            <UIcon name="i-lucide-x" class="size-2.5" aria-hidden="true" />
          </button>
        </span>
      </div>

      <div class="flex items-center gap-2">
        <UInput
          v-model="labelDraft"
          size="sm"
          class="flex-1"
          :placeholder="tr('Thema / Label eingeben + Enter…', 'Add topic or label + Enter…')"
          @keydown="onLabelInputKeydown"
        />
        <UButton
          color="primary"
          variant="soft"
          size="sm"
          icon="i-lucide-plus"
          :aria-label="t('courses.labels')"
          :disabled="!labelDraft.trim()"
          @click="addLabelChip()"
        />
      </div>

      <div v-if="unselectedSuggestedLabels.length > 0" class="flex flex-wrap items-center gap-1.5">
        <button
          v-for="sug in unselectedSuggestedLabels.slice(0, 12)"
          :key="sug.id"
          type="button"
          :class="`tone-${sug.tone}`"
          class="lum-glass-pill inline-flex cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium text-[var(--lum-muted)] hover:text-[var(--lum-fg)]"
          @click="addLabelChip(sug.name)"
        >
          <span class="size-1.5 rounded-full bg-[var(--tone)]" aria-hidden="true" />
          <span>+ {{ sug.name }}</span>
        </button>
      </div>
    </div>
  </div>

  <!-- Step 1 Inline Quick-Create Company Sub-Card -->
  <div v-else>
    <button
      v-if="!expanded"
      type="button"
      class="lum-glass-pill inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold text-[var(--lum-primary)] focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none"
      @click="expanded = true"
    >
      <UIcon name="i-lucide-plus" class="size-3.5" aria-hidden="true" />
      <span>{{ t('courses.quickCreateCompany') }}</span>
    </button>

    <div
      v-else
      :class="`tone-${form.labelTone}`"
      class="lum-glass-panel space-y-3.5 rounded-2xl p-4"
    >
      <div class="flex items-start justify-between gap-2">
        <div class="space-y-0.5">
          <div class="flex items-center gap-1.5 text-xs font-bold text-[var(--lum-fg)]">
            <UIcon
              name="i-lucide-building-2"
              class="size-4 text-[var(--lum-primary)]"
              aria-hidden="true"
            />
            <span>{{ t('courses.quickCreateCompany') }}</span>
          </div>
          <p v-if="autoExpand" class="text-[11px] text-[var(--lum-muted)]">
            {{
              tr(
                'Noch kein Unternehmen vorhanden — lege das Unternehmen direkt hier an, um sofort fortzufahren.',
                'No companies exist yet — create your first partner company directly here to continue.',
              )
            }}
          </p>
        </div>

        <button
          v-if="!autoExpand"
          type="button"
          :aria-label="t('common.close')"
          class="grid size-6 cursor-pointer place-items-center rounded-full text-[var(--lum-muted)] hover:bg-[var(--lum-surface-muted)] hover:text-[var(--lum-fg)]"
          @click="expanded = false"
        >
          <UIcon name="i-lucide-x" class="size-3.5" aria-hidden="true" />
        </button>
      </div>

      <UAlert
        v-if="localError"
        color="error"
        variant="subtle"
        icon="i-lucide-alert-triangle"
        :title="localError"
      />

      <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <UFormField label="Code" required>
          <UInput
            v-model="form.code"
            placeholder="CBW"
            class="font-mono-num w-full uppercase"
            size="sm"
          />
        </UFormField>
        <UFormField :label="tr('Unternehmensname', 'Company name')" required class="sm:col-span-2">
          <UInput v-model="form.name" placeholder="CBW Hamburg GmbH" class="w-full" size="sm" />
        </UFormField>
      </div>

      <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <UFormField :label="t('directory.contactPerson')" required>
          <UInput
            v-model="form.contactPerson"
            :placeholder="tr('Max Mustermann', 'Jane Doe')"
            class="w-full"
            size="sm"
          />
        </UFormField>
        <UFormField :label="tr('Kontakt-E-Mail', 'Contact email')" required>
          <UInput
            v-model="form.contactEmail"
            type="email"
            placeholder="kontakt@firma.de"
            class="w-full"
            size="sm"
          />
        </UFormField>
      </div>

      <UCheckbox
        v-model="form.createAccount"
        :label="
          tr(
            'Direkt Unternehmens-Account erstellen & Einladungs-E-Mail senden',
            'Directly create company account & send invite email',
          )
        "
      />

      <div class="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="mr-1 text-[11px] font-semibold text-[var(--lum-muted)]"
            >{{ t('directory.labelTone') }}:</span
          >
          <button
            v-for="tone in LUMINOVIA_TONES"
            :key="tone"
            type="button"
            :aria-label="tone"
            :aria-pressed="form.labelTone === tone"
            :class="[
              `tone-${tone}`,
              form.labelTone === tone
                ? 'ring-2 ring-[var(--tone)] ring-offset-1 ring-offset-[var(--lum-surface)]'
                : 'opacity-70 hover:opacity-100',
            ]"
            class="lum-pill-tone inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2 text-[10px] font-semibold capitalize transition-all"
            @click="form.labelTone = tone"
          >
            <span class="size-2 rounded-full bg-[var(--tone)]" aria-hidden="true" />
            {{ tone }}
          </button>
        </div>

        <div class="flex items-center gap-2">
          <UButton
            v-if="!autoExpand"
            color="neutral"
            variant="ghost"
            size="xs"
            @click="expanded = false"
          >
            {{ t('common.cancel') }}
          </UButton>
          <UButton
            color="primary"
            size="xs"
            icon="i-lucide-check"
            class="rounded-full"
            :loading="saving"
            @click="handleQuickCreate"
          >
            {{ t('common.create') }}
          </UButton>
        </div>
      </div>
    </div>
  </div>
</template>
