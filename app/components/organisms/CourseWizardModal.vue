<script setup lang="ts">
import {
  SUPPORTED_CURRENCIES,
  euroToCentsSchema,
  type AccessType,
  type ClaimMode,
  type CoursePayoutMode,
  type CourseStatus,
  type CurrencyCode,
} from '#shared/schemas/common'
import { addBerlinDays, countInclusiveDays, formatBerlinDate } from '#shared/utils/dates'
import {
  centsToEuroInput,
  computeLecturerFeeCents,
  formatPayoutValueInput,
  parsePayoutInput,
} from '#shared/utils/money'
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'
import type CourseWizardQuickCompany from '~/components/organisms/CourseWizardQuickCompany.vue'
import type {
  DraftSession,
  WizardCompanyOption,
  WizardLabelOption,
  WizardLecturerOption,
  WizardTemplateOption,
} from '~/components/organisms/CourseWizardQuickCompany.vue'
import { formatApiError } from '~/utils/error'

export type {
  DraftSession,
  WizardCompanyOption,
  WizardLabelOption,
  WizardLecturerOption,
  WizardTemplateOption,
}

const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{
  editingCourse?: CourseItem | null
  editingTemplate?: WizardTemplateOption | null
  templateOnly?: boolean
  initialTemplate?: WizardTemplateOption | null
  companies: WizardCompanyOption[]
  lecturers: WizardLecturerOption[]
  templates: WizardTemplateOption[]
  availableLabels?: WizardLabelOption[]
}>()
const emit = defineEmits<{
  saved: [course: CourseItem]
  templateSaved: []
  companyCreated: [company: WizardCompanyOption]
}>()

const { locale, t, tr } = useLocale()
const { user, isManagement, isCompany } = useAuthSession()
const toast = useToast()
const NONE = '__none__'

const step = ref<1 | 2 | 3>(1)
const errorMsg = ref<string | null>(null)
const submitting = ref(false)
const extraCompanies = ref<WizardCompanyOption[]>([])
const labelsPickerRef = ref<InstanceType<typeof CourseWizardQuickCompany> | null>(null)

const f = reactive({
  selectedTemplateId: NONE,
  title: '',
  description: '',
  className: '',
  labels: [] as string[],
  companyId: '',
  sessions: [] as DraftSession[],
  requiresExam: false,
  requiresCertification: false,
  accessType: 'company_credentials' as AccessType,
  credentialsProvided: false,
  meetingLink: '',
  currency: 'EUR' as CurrencyCode,
  claimMode: 'instant' as ClaimMode,
  freeCancellationUntil: '',
  companyPriceEuro: '2500,00',
  lecturerPayoutMode: 'auto' as CoursePayoutMode,
  lecturerPayoutRaw: '50',
  seniorLecturerPayoutRaw: '',
  lecturerId: NONE,
  internalNotes: '',
  saveAsTemplate: false,
  targetStatus: 'published' as CourseStatus,
})

const isEditing = computed(() => Boolean(props.editingCourse))
const isTemplateMode = computed(() => Boolean(props.templateOnly || props.editingTemplate))
const modalTitle = computed(() => {
  if (isTemplateMode.value) {
    return props.editingTemplate
      ? tr(
          `Vorlage bearbeiten — ${props.editingTemplate.title}`,
          `Edit template — ${props.editingTemplate.title}`,
        )
      : tr('Vorlage anlegen', 'New template')
  }
  return isEditing.value
    ? `${t('common.edit')} — ${props.editingCourse?.courseCode}`
    : t('courses.newCourse')
})

const effectiveCompanies = computed<WizardCompanyOption[]>(() => {
  const byId = new Map<string, WizardCompanyOption>()
  for (const c of props.companies) byId.set(c.id, c)
  for (const c of extraCompanies.value) byId.set(c.id, c)
  return Array.from(byId.values())
})

function onQuickCompanyCreated(created: WizardCompanyOption) {
  extraCompanies.value = [...extraCompanies.value, created]
  f.companyId = created.id
  emit('companyCreated', created)
}

function makeDefaultSession(): DraftSession {
  const start = addBerlinDays(formatBerlinDate(), 21)
  return {
    startDate: start,
    endDate: addBerlinDays(start, 1),
    startTime: '09:00',
    endTime: '17:00',
    label: tr('Modul 1', 'Module 1'),
  }
}

const centsToEuro = (cents: number) => centsToEuroInput(cents, locale.value)
const formatPayoutInput = (mode?: CoursePayoutMode, val?: number | null): string =>
  formatPayoutValueInput(mode, val, locale.value, '50')

function hydrateSource(
  src: {
    companyId: string
    title: string
    description: string
    className?: string
    labels?: string[]
    currency?: CurrencyCode
    claimMode?: ClaimMode
    freeCancellationUntil?: string | null
    requiresExam: boolean
    requiresCertification: boolean
    accessType: AccessType
    credentialsProvided: boolean
    meetingLink: string | null
    companyPriceCents?: number
    internalNotes?: string
  },
  rawSessions: DraftSession[],
  payoutMode?: CoursePayoutMode,
  payoutVal?: number | null,
  applyMgmtCompany = true,
  seniorPayoutVal?: number | null,
  allowEmptySessions = false,
) {
  Object.assign(f, {
    title: src.title,
    description: src.description,
    className: src.className ?? '',
    labels: [...(src.labels ?? [])],
    ...(applyMgmtCompany ? { companyId: src.companyId } : {}),
    currency: src.currency ?? 'EUR',
    claimMode: src.claimMode ?? 'instant',
    freeCancellationUntil: src.freeCancellationUntil ?? '',
    requiresExam: src.requiresExam,
    requiresCertification: src.requiresCertification,
    accessType: src.accessType,
    credentialsProvided: src.credentialsProvided,
    meetingLink: src.meetingLink ?? '',
    companyPriceEuro:
      typeof src.companyPriceCents === 'number' ? centsToEuro(src.companyPriceCents) : '0',
    sessions:
      rawSessions.length > 0
        ? rawSessions.map((s) => ({
            ...(s.id ? { id: s.id } : {}),
            startDate: s.startDate,
            endDate: s.endDate,
            startTime: s.startTime || '09:00',
            endTime: s.endTime || '17:00',
            label: s.label || '',
            ...(s.lecturerId !== undefined ? { lecturerId: s.lecturerId } : {}),
          }))
        : allowEmptySessions
          ? []
          : [makeDefaultSession()],
    lecturerPayoutMode: payoutMode ?? 'auto',
    lecturerPayoutRaw: formatPayoutInput(payoutMode, payoutVal),
    seniorLecturerPayoutRaw:
      seniorPayoutVal !== null && seniorPayoutVal !== undefined
        ? formatPayoutInput(payoutMode, seniorPayoutVal)
        : '',
    internalNotes: src.internalNotes ?? '',
  })
}

function applyTemplate(tpl: WizardTemplateOption, allowEmptySessions = false) {
  hydrateSource(
    tpl,
    tpl.defaultSessions,
    tpl.lecturerPayoutOverrideMode,
    tpl.lecturerPayoutOverrideValue,
    isManagement.value,
    tpl.seniorLecturerPayoutOverrideValue,
    allowEmptySessions,
  )
}

function resetForm() {
  step.value = 1
  errorMsg.value = null
  f.selectedTemplateId = NONE

  if (props.editingCourse) {
    const c = props.editingCourse
    hydrateSource(
      c,
      c.sessions,
      c.lecturerPayoutMode,
      c.lecturerPayoutValue,
      true,
      (c as CourseItem & { seniorLecturerPayoutValue?: number | null }).seniorLecturerPayoutValue,
    )
    Object.assign(f, {
      lecturerId: c.lecturerId ?? NONE,
      saveAsTemplate: false,
      targetStatus: c.status,
    })
    return
  }
  if (props.editingTemplate) {
    applyTemplate(props.editingTemplate, true)
    Object.assign(f, {
      companyId: props.editingTemplate.companyId,
      lecturerId: NONE,
      saveAsTemplate: false,
      targetStatus: 'draft' as CourseStatus,
    })
    return
  }

  const nextCompanyId = isCompany.value
    ? (user.value?.companyId ?? '')
    : (effectiveCompanies.value[0]?.id ?? '')
  const matched = effectiveCompanies.value.find((co) => co.id === nextCompanyId)
  Object.assign(f, {
    title: '',
    description: '',
    className: '',
    labels: [],
    companyId: nextCompanyId,
    sessions: [makeDefaultSession()],
    currency: 'EUR' as CurrencyCode,
    claimMode: 'instant' as ClaimMode,
    freeCancellationUntil: '',
    requiresExam: false,
    requiresCertification: false,
    accessType: 'company_credentials' as AccessType,
    credentialsProvided: Boolean(matched?.defaultHasCredentials),
    meetingLink: '',
    companyPriceEuro: '2500,00',
    lecturerPayoutMode: 'auto' as CoursePayoutMode,
    lecturerPayoutRaw: '50',
    seniorLecturerPayoutRaw: '',
    lecturerId: NONE,
    internalNotes: '',
    saveAsTemplate: false,
    targetStatus: 'published' as CourseStatus,
  })
  if (props.initialTemplate) {
    f.selectedTemplateId = props.initialTemplate.id
    applyTemplate(props.initialTemplate)
  }
}

watch(open, (isOpen) => {
  if (isOpen) resetForm()
})
watch(
  () => f.companyId,
  (nextId) => {
    if (
      !open.value ||
      isEditing.value ||
      Boolean(props.editingTemplate) ||
      f.selectedTemplateId !== NONE
    )
      return
    const matched = effectiveCompanies.value.find((co) => co.id === nextId)
    if (matched && f.accessType === 'company_credentials')
      f.credentialsProvided = Boolean(matched.defaultHasCredentials)
  },
)
watch(
  () => f.selectedTemplateId,
  (nextId, prevId) => {
    if (!open.value || isEditing.value || isTemplateMode.value) return
    if (nextId === NONE) {
      if (prevId && prevId !== NONE) {
        const matched = effectiveCompanies.value.find((co) => co.id === f.companyId)
        Object.assign(f, {
          title: '',
          description: '',
          className: '',
          labels: [],
          sessions: [makeDefaultSession()],
          currency: 'EUR' as CurrencyCode,
          claimMode: 'instant' as ClaimMode,
          freeCancellationUntil: '',
          requiresExam: false,
          requiresCertification: false,
          accessType: 'company_credentials' as AccessType,
          credentialsProvided: Boolean(matched?.defaultHasCredentials),
          meetingLink: '',
          companyPriceEuro: '2500,00',
          lecturerPayoutMode: 'auto' as CoursePayoutMode,
          lecturerPayoutRaw: '50',
          seniorLecturerPayoutRaw: '',
          internalNotes: '',
        })
      }
      return
    }
    const tpl = props.templates.find((item) => item.id === nextId)
    if (tpl) applyTemplate(tpl)
  },
)
watch(
  () => f.lecturerId,
  (nextId) => {
    if (!open.value || isTemplateMode.value) return
    if (nextId !== NONE && f.targetStatus === 'published') f.targetStatus = 'assigned'
    else if (nextId === NONE && f.targetStatus === 'assigned') f.targetStatus = 'published'
  },
)
watch(
  () => f.targetStatus,
  (nextStatus) => {
    if (open.value && !isTemplateMode.value && nextStatus === 'published' && f.lecturerId !== NONE)
      f.lecturerId = NONE
  },
)

const templateItems = computed(() => [
  { label: tr('— Keine Vorlage —', '— No template —'), value: NONE },
  ...props.templates.map((tpl) => ({ label: `${tpl.title} (${tpl.companyCode})`, value: tpl.id })),
])
const companyItems = computed(() =>
  effectiveCompanies.value.map((c) => ({ label: `${c.code} · ${c.name}`, value: c.id })),
)
const lecturerItems = computed(() => [
  { label: tr('— Offen (Stellenbörse) —', '— Unassigned (Job Board) —'), value: NONE },
  ...props.lecturers.map((l) => ({ label: `${l.name} (${l.email})`, value: l.id })),
])
const currencyItems = computed(() =>
  SUPPORTED_CURRENCIES.map((code) => ({ label: code, value: code })),
)
const claimModeItems = computed(() => [
  {
    label: tr('Sofort-Übernahme (Instant Claim)', 'Instant claim'),
    value: 'instant' as ClaimMode,
  },
  {
    label: tr('1-Klick-Bewerbung (Admin bestätigt)', '1-Click apply (Admin confirms)'),
    value: 'apply' as ClaimMode,
  },
])
const statusOptions = computed(() => [
  { label: t('courses.saveDraft'), value: 'draft' },
  { label: t('courses.publishNow'), value: 'published' },
  ...(isManagement.value
    ? [
        { label: t('courses.assignDirect'), value: 'assigned' },
        { label: t('statuses.completed'), value: 'completed' },
        { label: t('statuses.cancelled'), value: 'cancelled' },
      ]
    : []),
])

const totalDaysPreview = computed(() => {
  const unique = new Set<string>()
  for (const s of f.sessions) {
    if (!s.startDate || !s.endDate || s.endDate < s.startDate) continue
    const days = countInclusiveDays(s.startDate, s.endDate)
    for (let i = 0; i < Math.min(days, 366); i++) unique.add(addBerlinDays(s.startDate, i))
  }
  return Math.max(1, unique.size)
})

const parsedPriceCents = computed<number | null>(() => {
  const res = euroToCentsSchema.safeParse(f.companyPriceEuro)
  return res.success ? res.data : null
})
const parsedPayoutValue = computed<number | null>(() => {
  if (f.lecturerPayoutMode === 'auto') return null
  const res = parsePayoutInput(f.lecturerPayoutMode, f.lecturerPayoutRaw)
  return res.ok ? res.value : null
})
const parsedSeniorPayoutValue = computed<number | null>(() => {
  if (f.lecturerPayoutMode === 'auto' || !f.seniorLecturerPayoutRaw.trim()) return null
  const res = parsePayoutInput(f.lecturerPayoutMode, f.seniorLecturerPayoutRaw)
  return res.ok ? res.value : null
})
const feePreviewCents = computed<number | null>(() => {
  if (!isManagement.value || parsedPriceCents.value === null) return null
  const lec = f.lecturerId !== NONE ? props.lecturers.find((l) => l.id === f.lecturerId) : undefined
  const isSenior = lec?.role === 'senior_lecturer'
  if (f.lecturerPayoutMode !== 'auto' && parsedPayoutValue.value !== null) {
    const effective =
      isSenior && parsedSeniorPayoutValue.value !== null
        ? parsedSeniorPayoutValue.value
        : parsedPayoutValue.value
    return computeLecturerFeeCents({
      companyPriceCents: parsedPriceCents.value,
      mode: f.lecturerPayoutMode,
      value: effective,
      totalDays: totalDaysPreview.value,
    })
  }
  if (
    lec &&
    (lec.role === 'admin' || lec.role === 'manager') &&
    (lec.payoutMode ?? 'fixed') === 'fixed' &&
    (lec.payoutValue ?? 0) === 0
  ) {
    return 0
  }
  const comp = effectiveCompanies.value.find((c) => c.id === f.companyId)
  if (
    comp?.defaultLecturerPayoutMode &&
    comp.defaultLecturerPayoutMode !== 'auto' &&
    comp.defaultLecturerPayoutValue !== null &&
    comp.defaultLecturerPayoutValue !== undefined
  ) {
    const effective =
      isSenior &&
      comp.defaultSeniorPayoutValue !== null &&
      comp.defaultSeniorPayoutValue !== undefined
        ? comp.defaultSeniorPayoutValue
        : comp.defaultLecturerPayoutValue
    return computeLecturerFeeCents({
      companyPriceCents: parsedPriceCents.value,
      mode: comp.defaultLecturerPayoutMode,
      value: effective,
      totalDays: totalDaysPreview.value,
    })
  }
  return computeLecturerFeeCents({
    companyPriceCents: parsedPriceCents.value,
    mode: lec?.payoutMode ?? 'percent',
    value: lec?.payoutValue ?? (isSenior ? 6250 : 5000),
    totalDays: totalDaysPreview.value,
  })
})

function validateStep(current: 1 | 2 | 3): string | null {
  if (current === 1) {
    if (f.title.trim().length < 2) return tr('Kurstitel erforderlich.', 'Course title required.')
    if (!f.description.trim()) return tr('Beschreibung erforderlich.', 'Description required.')
    if (!f.companyId) return tr('Unternehmen wählen.', 'Select a company.')
  }
  if (current === 2) {
    if (!isTemplateMode.value && f.sessions.length === 0)
      return tr('Mindestens ein Termin nötig.', 'At least one session required.')
    for (const s of f.sessions) {
      if (!s.startDate || !s.endDate)
        return tr('Start- und Enddatum nötig.', 'Start and end dates required.')
      if (s.endDate < s.startDate)
        return tr('Enddatum vor Startdatum.', 'End date before start date.')
      if (s.endDate === s.startDate && (s.endTime || '17:00') <= (s.startTime || '09:00'))
        return tr('Endzeit muss nach der Startzeit liegen.', 'End time must be after start time.')
    }
  }
  if (current === 3) {
    if (parsedPriceCents.value === null) return tr('Ungültiger Betrag.', 'Invalid amount.')
    if (isManagement.value && f.lecturerPayoutMode !== 'auto' && parsedPayoutValue.value === null)
      return tr('Ungültige Vergütung.', 'Invalid payout.')
    if (
      isManagement.value &&
      f.lecturerPayoutMode !== 'auto' &&
      f.seniorLecturerPayoutRaw.trim() &&
      parsedSeniorPayoutValue.value === null
    )
      return tr('Ungültige Senior-Vergütung.', 'Invalid senior payout.')
    if (!isTemplateMode.value && f.targetStatus === 'assigned' && f.lecturerId === NONE)
      return tr('Dozent wählen.', 'Select a lecturer.')
  }
  return null
}

function goNext() {
  labelsPickerRef.value?.flushPendingLabel()
  const err = validateStep(step.value)
  if (err) {
    errorMsg.value = err
    return
  }
  errorMsg.value = null
  if (step.value < 3) step.value = (step.value + 1) as 1 | 2 | 3
}
function goBack() {
  errorMsg.value = null
  if (step.value > 1) step.value = (step.value - 1) as 1 | 2 | 3
}

async function handleSubmit() {
  if (submitting.value) return
  labelsPickerRef.value?.flushPendingLabel()
  const err = validateStep(1) ?? validateStep(2) ?? validateStep(3)
  if (err) {
    errorMsg.value = err
    return
  }
  errorMsg.value = null
  submitting.value = true

  const normalizedSessions = f.sessions.map((s) => ({
    startDate: s.startDate,
    endDate: s.endDate,
    startTime: s.startTime || '09:00',
    endTime: s.endTime || '17:00',
    label: s.label.trim(),
    ...(s.lecturerId !== undefined ? { lecturerId: s.lecturerId } : {}),
  }))
  const baseFields: Record<string, unknown> = {
    companyId: isManagement.value ? f.companyId : undefined,
    title: f.title.trim(),
    description: f.description.trim(),
    className: f.className.trim(),
    labels: f.labels,
    currency: f.currency,
    claimMode: f.claimMode,
    requiresExam: f.requiresExam,
    requiresCertification: f.requiresCertification,
    accessType: f.accessType,
    credentialsProvided: f.accessType === 'company_credentials' ? f.credentialsProvided : false,
    meetingLink: f.accessType === 'meeting_link' ? f.meetingLink.trim() || null : null,
    companyPriceCents: parsedPriceCents.value ?? 0,
    ...(!isTemplateMode.value
      ? { freeCancellationUntil: f.freeCancellationUntil.trim() || null }
      : {}),
  }
  const payoutVal = f.lecturerPayoutMode === 'auto' ? null : parsedPayoutValue.value
  const seniorPayoutVal = f.lecturerPayoutMode === 'auto' ? null : parsedSeniorPayoutValue.value

  try {
    if (isTemplateMode.value) {
      const url = props.editingTemplate
        ? `/api/templates/${props.editingTemplate.id}`
        : '/api/templates'
      await $fetch(url, {
        method: props.editingTemplate ? 'PUT' : 'POST',
        body: {
          ...baseFields,
          defaultSessions: normalizedSessions,
          ...(isManagement.value
            ? {
                lecturerPayoutOverrideMode: f.lecturerPayoutMode,
                lecturerPayoutOverrideValue: payoutVal,
                seniorLecturerPayoutOverrideValue: seniorPayoutVal,
                internalNotes: f.internalNotes.trim(),
              }
            : {}),
        },
      })
      toast.add({
        color: 'success',
        title: props.editingTemplate
          ? tr('Vorlage aktualisiert.', 'Template updated.')
          : tr('Vorlage angelegt.', 'Template created.'),
      })
      emit('templateSaved')
    } else {
      const url =
        isEditing.value && props.editingCourse
          ? `/api/courses/${props.editingCourse.id}`
          : '/api/courses'
      const saved = await $fetch<CourseItem>(url, {
        method: isEditing.value ? 'PUT' : 'POST',
        body: {
          ...baseFields,
          lecturerId: f.targetStatus === 'published' || f.lecturerId === NONE ? null : f.lecturerId,
          status: f.targetStatus,
          sessions: normalizedSessions,
          ...(isManagement.value
            ? {
                lecturerPayoutMode: f.lecturerPayoutMode,
                lecturerPayoutValue: payoutVal,
                seniorLecturerPayoutValue: seniorPayoutVal,
                internalNotes: f.internalNotes.trim(),
              }
            : {}),
          ...(!isEditing.value
            ? {
                templateId: f.selectedTemplateId === NONE ? null : f.selectedTemplateId,
                saveAsTemplate: f.saveAsTemplate,
              }
            : {}),
        },
      })
      toast.add({
        color: 'success',
        title: isEditing.value
          ? tr('Kurs aktualisiert.', 'Course updated.')
          : tr('Kurs angelegt.', 'Course created.'),
      })
      emit('saved', saved)
    }
    open.value = false
  } catch (e) {
    const msg = formatApiError(e, locale.value)
    errorMsg.value = msg
    toast.add({ color: 'error', title: msg })
  } finally {
    submitting.value = false
  }
}

const wizardSteps = computed(() => [
  { num: 1 as const, label: t('courses.wizardStep1') },
  { num: 2 as const, label: t('courses.wizardStep2') },
  { num: 3 as const, label: t('courses.wizardStep3') },
])
const stepBtnClass = (n: 1 | 2 | 3) =>
  step.value === n
    ? 'border-[var(--lum-primary)] bg-[var(--lum-accent)] text-[var(--lum-primary)]'
    : step.value > n
      ? 'border-[var(--lum-success)]/40 bg-[var(--lum-surface-muted)] text-[var(--lum-fg)]'
      : 'border-[var(--lum-hairline)] bg-[var(--lum-surface)] text-[var(--lum-muted)]'
const stepBadgeClass = (n: 1 | 2 | 3) =>
  step.value === n
    ? 'bg-[var(--lum-primary)] text-[var(--lum-primary-fg)]'
    : step.value > n
      ? 'bg-[var(--lum-success)] text-white'
      : 'bg-[var(--lum-surface-muted)] text-[var(--lum-muted)]'
</script>

<template>
  <UModal
    v-model:open="open"
    :title="modalTitle"
    :description="wizardSteps[step - 1]?.label"
    :ui="{ content: 'sm:max-w-3xl' }"
  >
    <template #body>
      <div class="space-y-5">
        <ol class="grid grid-cols-3 gap-2">
          <li v-for="item in wizardSteps" :key="item.num">
            <button
              type="button"
              class="flex w-full cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-colors"
              :class="stepBtnClass(item.num)"
              @click="item.num < step ? (step = item.num) : undefined"
            >
              <span
                class="font-mono-num grid size-5 shrink-0 place-items-center rounded-full text-xs"
                :class="stepBadgeClass(item.num)"
              >
                <UIcon v-if="step > item.num" name="i-lucide-check" class="size-3" />
                <span v-else>{{ item.num }}</span>
              </span>
              <span class="hidden truncate sm:inline">{{ item.label }}</span>
            </button>
          </li>
        </ol>

        <UAlert
          v-if="errorMsg"
          color="error"
          variant="subtle"
          icon="i-lucide-alert-triangle"
          :title="errorMsg"
        />

        <!-- Step 1: Basics, Quick-Create Company, Class & Labels -->
        <div v-show="step === 1" class="space-y-4">
          <UFormField
            v-if="!isEditing && !isTemplateMode && templates.length > 0"
            :label="t('courses.createFromTemplate')"
          >
            <USelect
              v-model="f.selectedTemplateId"
              :items="templateItems"
              value-key="value"
              class="w-full"
            />
          </UFormField>

          <div v-if="isManagement" class="space-y-2.5">
            <UFormField v-if="effectiveCompanies.length > 0" :label="t('courses.company')" required>
              <USelect
                v-model="f.companyId"
                :items="companyItems"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <CourseWizardQuickCompany
              :auto-expand="effectiveCompanies.length === 0"
              @created="onQuickCompanyCreated"
            />
          </div>

          <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <UFormField :label="t('common.title')" required class="sm:col-span-2">
              <UInput
                v-model="f.title"
                class="w-full"
                :placeholder="tr('z. B. TypeScript & Nuxt 4', 'e.g. TypeScript & Nuxt 4')"
              />
            </UFormField>
            <UFormField :label="t('courses.className')">
              <UInput
                v-model="f.className"
                class="font-mono-num w-full"
                :placeholder="tr('z. B. KURS-2027-A', 'e.g. CLASS-2027-A')"
              />
            </UFormField>
          </div>

          <CourseWizardQuickCompany
            ref="labelsPickerRef"
            v-model:labels="f.labels"
            mode="labels"
            :available-labels="props.availableLabels ?? []"
          />

          <UFormField :label="t('common.description')" required>
            <UTextarea
              v-model="f.description"
              :rows="4"
              class="w-full"
              :placeholder="tr('Lernziele, Zielgruppe…', 'Learning objectives, target group…')"
            />
          </UFormField>
        </div>

        <!-- Step 2: Workday Generator, Sessions & Access -->
        <CourseWizardSessionsStep
          v-show="step === 2"
          v-model:sessions="f.sessions"
          v-model:requires-exam="f.requiresExam"
          v-model:requires-certification="f.requiresCertification"
          v-model:access-type="f.accessType"
          v-model:credentials-provided="f.credentialsProvided"
          v-model:meeting-link="f.meetingLink"
          :total-days-preview="totalDaysPreview"
          :allow-empty="isTemplateMode"
        />

        <!-- Step 3: Compensation, Currency, Claim Mode & Publish -->
        <div v-show="step === 3" class="space-y-4">
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <UFormField
              :label="`${t('courses.companyPrice')} (${f.currency})`"
              required
              class="sm:col-span-2"
            >
              <UInput
                v-model="f.companyPriceEuro"
                class="font-mono-num w-full"
                placeholder="2.500,00"
              />
            </UFormField>
            <UFormField :label="tr('Währung', 'Currency')">
              <USelect
                v-model="f.currency"
                :items="currencyItems"
                value-key="value"
                class="w-full"
              />
            </UFormField>
          </div>

          <CourseWizardQuickCompany
            v-if="isManagement"
            v-model:payout-mode="f.lecturerPayoutMode"
            v-model:payout-raw="f.lecturerPayoutRaw"
            v-model:senior-payout-raw="f.seniorLecturerPayoutRaw"
            mode="payout"
            :price-cents="parsedPriceCents"
            :fee-cents="feePreviewCents"
            :currency="f.currency"
          />

          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <UFormField :label="tr('Vergabemodus', 'Claim mode')">
              <USelect
                v-model="f.claimMode"
                :items="claimModeItems"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <UFormField
              v-if="!isTemplateMode"
              :label="tr('Kostenfreie Stornofrist bis', 'Free cancellation until')"
            >
              <UInput v-model="f.freeCancellationUntil" type="date" class="font-mono-num w-full" />
            </UFormField>
          </div>

          <UFormField v-if="!isTemplateMode" :label="t('common.status')">
            <USelect
              v-model="f.targetStatus"
              :items="statusOptions"
              value-key="value"
              class="w-full"
            />
          </UFormField>

          <UFormField
            v-if="!isTemplateMode && isManagement"
            :label="t('courses.forceAssignLecturer')"
          >
            <USelect
              v-model="f.lecturerId"
              :items="lecturerItems"
              value-key="value"
              class="w-full"
            />
          </UFormField>

          <UFormField v-if="isManagement" :label="t('common.internalNotes')">
            <UTextarea v-model="f.internalNotes" :rows="2" class="w-full" />
          </UFormField>

          <UCheckbox
            v-if="!isEditing && !isTemplateMode"
            v-model="f.saveAsTemplate"
            :label="t('courses.saveAsTemplate')"
          />
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex w-full items-center justify-between gap-2">
        <UButton color="neutral" variant="outline" @click="step === 1 ? (open = false) : goBack()">
          {{ step === 1 ? t('common.cancel') : t('common.back') }}
        </UButton>
        <div class="flex items-center gap-2">
          <UButton v-if="step < 3" color="primary" icon="i-lucide-chevron-right" @click="goNext">{{
            t('common.next')
          }}</UButton>
          <UButton
            v-else
            class="btn-brand-gradient"
            icon="i-lucide-check"
            :loading="submitting"
            @click="handleSubmit"
          >
            {{ isEditing || editingTemplate ? t('common.save') : t('common.create') }}
          </UButton>
        </div>
      </div>
    </template>
  </UModal>
</template>
