<script setup lang="ts">
import {
  euroToCentsSchema,
  type AccessType,
  type CoursePayoutMode,
  type CourseStatus,
  type LuminoviaTone,
} from '#shared/schemas/common'
import { addBerlinDays, countInclusiveDays, formatBerlinDate } from '#shared/utils/dates'
import { computeLecturerFeeCents, formatEuroCents } from '#shared/utils/money'
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'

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

export interface WizardTemplateOption {
  id: string
  companyId: string
  companyName: string
  companyCode: string
  companyTone: LuminoviaTone
  title: string
  description: string
  requiresExam: boolean
  requiresCertification: boolean
  accessType: AccessType
  credentialsProvided: boolean
  meetingLink: string | null
  companyPriceCents: number
  defaultSessions: Array<{
    startDate: string
    endDate: string
    startTime: string
    endTime: string
    label: string
  }>
  lecturerPayoutOverrideMode?: CoursePayoutMode
  lecturerPayoutOverrideValue?: number | null
  internalNotes?: string
}

interface DraftSession {
  startDate: string
  endDate: string
  startTime: string
  endTime: string
  label: string
}

const open = defineModel<boolean>('open', { default: false })

const props = withDefaults(
  defineProps<{
    editingCourse?: CourseItem | null
    editingTemplate?: WizardTemplateOption | null
    templateOnly?: boolean
    initialTemplate?: WizardTemplateOption | null
    companies: WizardCompanyOption[]
    lecturers: WizardLecturerOption[]
    templates: WizardTemplateOption[]
  }>(),
  {
    editingCourse: null,
    editingTemplate: null,
    templateOnly: false,
    initialTemplate: null,
  },
)

const emit = defineEmits<{
  saved: [course: CourseItem]
  templateSaved: []
}>()

const { locale, t } = useLocale()
const { user, isAdmin, isCompany } = useAuthSession()
const toast = useToast()

const SENTINEL_NONE = '__none__'

const step = ref<1 | 2 | 3>(1)
const errorMsg = ref<string | null>(null)
const submitting = ref(false)

const selectedTemplateId = ref<string>(SENTINEL_NONE)
const title = ref('')
const description = ref('')
const companyId = ref<string>('')
const sessions = ref<DraftSession[]>([])
const requiresExam = ref(false)
const requiresCertification = ref(false)
const accessType = ref<AccessType>('company_credentials')
const credentialsProvided = ref(false)
const meetingLink = ref('')
const companyPriceEuro = ref('0')
const lecturerPayoutMode = ref<CoursePayoutMode>('auto')
const lecturerPayoutRaw = ref('50')
const lecturerId = ref<string>(SENTINEL_NONE)
const internalNotes = ref('')
const saveAsTemplate = ref(false)
const targetStatus = ref<CourseStatus>('published')

const isEditing = computed(() => Boolean(props.editingCourse))
const isTemplateMode = computed(() => props.templateOnly || Boolean(props.editingTemplate))

function makeDefaultSession(): DraftSession {
  const start = addBerlinDays(formatBerlinDate(), 21)
  return {
    startDate: start,
    endDate: addBerlinDays(start, 1),
    startTime: '09:00',
    endTime: '17:00',
    label: locale.value === 'en' ? 'Module 1' : 'Modul 1',
  }
}

function centsToEuroInput(cents: number): string {
  return (cents / 100).toFixed(2).replace('.', locale.value === 'de' ? ',' : '.')
}

function applyTemplate(tpl: WizardTemplateOption) {
  title.value = tpl.title
  description.value = tpl.description
  if (isAdmin.value) {
    companyId.value = tpl.companyId
  }
  requiresExam.value = tpl.requiresExam
  requiresCertification.value = tpl.requiresCertification
  accessType.value = tpl.accessType
  credentialsProvided.value = tpl.credentialsProvided
  meetingLink.value = tpl.meetingLink ?? ''
  companyPriceEuro.value = centsToEuroInput(tpl.companyPriceCents)
  sessions.value =
    tpl.defaultSessions.length > 0
      ? tpl.defaultSessions.map((s) => ({
          startDate: s.startDate,
          endDate: s.endDate,
          startTime: s.startTime || '09:00',
          endTime: s.endTime || '17:00',
          label: s.label || '',
        }))
      : [makeDefaultSession()]

  if (isAdmin.value) {
    lecturerPayoutMode.value = tpl.lecturerPayoutOverrideMode ?? 'auto'
    if (
      tpl.lecturerPayoutOverrideMode === 'percent' &&
      typeof tpl.lecturerPayoutOverrideValue === 'number'
    ) {
      lecturerPayoutRaw.value = String(tpl.lecturerPayoutOverrideValue / 100)
    } else if (typeof tpl.lecturerPayoutOverrideValue === 'number') {
      lecturerPayoutRaw.value = centsToEuroInput(tpl.lecturerPayoutOverrideValue)
    } else {
      lecturerPayoutRaw.value = '50'
    }
    internalNotes.value = tpl.internalNotes ?? ''
  }
}

function resetForm() {
  step.value = 1
  errorMsg.value = null
  selectedTemplateId.value = SENTINEL_NONE

  if (props.editingCourse) {
    const c = props.editingCourse
    title.value = c.title
    description.value = c.description
    companyId.value = c.companyId
    sessions.value = c.sessions.map((s) => ({
      startDate: s.startDate,
      endDate: s.endDate,
      startTime: s.startTime,
      endTime: s.endTime,
      label: s.label,
    }))
    requiresExam.value = c.requiresExam
    requiresCertification.value = c.requiresCertification
    accessType.value = c.accessType
    credentialsProvided.value = c.credentialsProvided
    meetingLink.value = c.meetingLink ?? ''
    companyPriceEuro.value =
      typeof c.companyPriceCents === 'number' ? centsToEuroInput(c.companyPriceCents) : '0'
    lecturerPayoutMode.value = c.lecturerPayoutMode ?? 'auto'
    if (c.lecturerPayoutMode === 'percent' && typeof c.lecturerPayoutValue === 'number') {
      lecturerPayoutRaw.value = String(c.lecturerPayoutValue / 100)
    } else if (typeof c.lecturerPayoutValue === 'number') {
      lecturerPayoutRaw.value = centsToEuroInput(c.lecturerPayoutValue)
    } else {
      lecturerPayoutRaw.value = '50'
    }
    lecturerId.value = c.lecturerId ?? SENTINEL_NONE
    internalNotes.value = c.internalNotes ?? ''
    saveAsTemplate.value = false
    targetStatus.value = c.status
    return
  }

  if (props.editingTemplate) {
    applyTemplate(props.editingTemplate)
    companyId.value = props.editingTemplate.companyId
    lecturerId.value = SENTINEL_NONE
    saveAsTemplate.value = false
    targetStatus.value = 'draft'
    return
  }

  title.value = ''
  description.value = ''
  companyId.value = isCompany.value ? (user.value?.companyId ?? '') : (props.companies[0]?.id ?? '')
  const matchedCompany = props.companies.find((co) => co.id === companyId.value)
  sessions.value = [makeDefaultSession()]
  requiresExam.value = false
  requiresCertification.value = false
  accessType.value = 'company_credentials'
  credentialsProvided.value = Boolean(matchedCompany?.defaultHasCredentials)
  meetingLink.value = ''
  companyPriceEuro.value = '2500,00'
  lecturerPayoutMode.value = 'auto'
  lecturerPayoutRaw.value = '50'
  lecturerId.value = SENTINEL_NONE
  internalNotes.value = ''
  saveAsTemplate.value = false
  targetStatus.value = 'published'

  if (props.initialTemplate) {
    selectedTemplateId.value = props.initialTemplate.id
    applyTemplate(props.initialTemplate)
  }
}

watch(
  () => open.value,
  (isOpen) => {
    if (isOpen) {
      resetForm()
    }
  },
)

watch(companyId, (nextId) => {
  if (
    !open.value ||
    isEditing.value ||
    Boolean(props.editingTemplate) ||
    selectedTemplateId.value !== SENTINEL_NONE
  ) {
    return
  }
  const matched = props.companies.find((co) => co.id === nextId)
  if (matched && accessType.value === 'company_credentials') {
    credentialsProvided.value = Boolean(matched.defaultHasCredentials)
  }
})

watch(selectedTemplateId, (nextId) => {
  if (!open.value || isEditing.value || isTemplateMode.value || nextId === SENTINEL_NONE) return
  const tpl = props.templates.find((item) => item.id === nextId)
  if (tpl) applyTemplate(tpl)
})

watch(lecturerId, (nextLecturerId) => {
  if (!open.value || isTemplateMode.value) return
  if (nextLecturerId !== SENTINEL_NONE && targetStatus.value === 'published') {
    targetStatus.value = 'assigned'
  } else if (nextLecturerId === SENTINEL_NONE && targetStatus.value === 'assigned') {
    targetStatus.value = 'published'
  }
})

watch(targetStatus, (nextStatus) => {
  if (!open.value || isTemplateMode.value) return
  if (nextStatus === 'published' && lecturerId.value !== SENTINEL_NONE) {
    lecturerId.value = SENTINEL_NONE
  }
})

const templateItems = computed(() => [
  { label: locale.value === 'en' ? '— No template —' : '— Keine Vorlage —', value: SENTINEL_NONE },
  ...props.templates.map((tpl) => ({
    label: `${tpl.title} (${tpl.companyCode})`,
    value: tpl.id,
  })),
])

const companyItems = computed(() =>
  props.companies.map((c) => ({
    label: `${c.code} · ${c.name}`,
    value: c.id,
  })),
)

const lecturerItems = computed(() => [
  {
    label: locale.value === 'en' ? '— Unassigned (Job Board) —' : '— Offen (Stellenbörse) —',
    value: SENTINEL_NONE,
  },
  ...props.lecturers.map((l) => ({
    label: `${l.name} (${l.email})`,
    value: l.id,
  })),
])

const accessTypeItems = computed(() => [
  { label: t('courses.accessCredentials'), value: 'company_credentials' },
  { label: t('courses.accessMeetingLink'), value: 'meeting_link' },
])

const payoutModeItems = computed(() => [
  { label: t('courses.payoutAuto'), value: 'auto' },
  { label: t('courses.payoutPercent'), value: 'percent' },
  { label: t('courses.payoutFixed'), value: 'fixed' },
  { label: t('courses.payoutDaily'), value: 'daily' },
])

const statusOptions = computed(() => {
  const base = [
    { label: t('courses.saveDraft'), value: 'draft' },
    { label: t('courses.publishNow'), value: 'published' },
    { label: t('courses.assignDirect'), value: 'assigned' },
  ]
  if (isEditing.value || isAdmin.value) {
    base.push(
      { label: t('statuses.completed'), value: 'completed' },
      { label: t('statuses.cancelled'), value: 'cancelled' },
    )
  }
  return base
})

const totalDaysPreview = computed(() => {
  const unique = new Set<string>()
  for (const s of sessions.value) {
    if (!s.startDate || !s.endDate || s.endDate < s.startDate) continue
    const days = countInclusiveDays(s.startDate, s.endDate)
    for (let i = 0; i < Math.min(days, 366); i++) {
      unique.add(addBerlinDays(s.startDate, i))
    }
  }
  return Math.max(1, unique.size)
})

const parsedPriceCents = computed<number | null>(() => {
  const res = euroToCentsSchema.safeParse(companyPriceEuro.value)
  return res.success ? res.data : null
})

const parsedPayoutValue = computed<number | null>(() => {
  if (lecturerPayoutMode.value === 'auto') return null
  if (lecturerPayoutMode.value === 'percent') {
    const normalized = lecturerPayoutRaw.value.replace(',', '.').trim()
    const num = Number(normalized)
    if (!Number.isFinite(num) || num < 0 || num > 100) return null
    return Math.round(num * 100)
  }
  const res = euroToCentsSchema.safeParse(lecturerPayoutRaw.value)
  return res.success ? res.data : null
})

const feePreviewCents = computed<number | null>(() => {
  if (!isAdmin.value || parsedPriceCents.value === null) return null
  if (lecturerPayoutMode.value !== 'auto' && parsedPayoutValue.value !== null) {
    return computeLecturerFeeCents({
      companyPriceCents: parsedPriceCents.value,
      mode: lecturerPayoutMode.value,
      value: parsedPayoutValue.value,
      totalDays: totalDaysPreview.value,
    })
  }
  const selectedLec =
    lecturerId.value !== SENTINEL_NONE
      ? props.lecturers.find((l) => l.id === lecturerId.value)
      : undefined
  return computeLecturerFeeCents({
    companyPriceCents: parsedPriceCents.value,
    mode: selectedLec?.payoutMode ?? 'percent',
    value: selectedLec?.payoutValue ?? 5000,
    totalDays: totalDaysPreview.value,
  })
})

function addSession() {
  const last = sessions.value[sessions.value.length - 1]
  const nextStart = last?.endDate
    ? addBerlinDays(last.endDate, 7)
    : addBerlinDays(formatBerlinDate(), 21)
  sessions.value.push({
    startDate: nextStart,
    endDate: nextStart,
    startTime: '09:00',
    endTime: '17:00',
    label:
      locale.value === 'en'
        ? `Module ${sessions.value.length + 1}`
        : `Modul ${sessions.value.length + 1}`,
  })
}

function removeSession(index: number) {
  if (sessions.value.length <= 1) return
  sessions.value.splice(index, 1)
}

function validateStep(current: 1 | 2 | 3): string | null {
  if (current === 1) {
    if (title.value.trim().length < 2) {
      return locale.value === 'en'
        ? 'Please enter a course title (min. 2 characters).'
        : 'Bitte gib einen Kurstitel ein (mind. 2 Zeichen).'
    }
    if (!description.value.trim()) {
      return locale.value === 'en'
        ? 'Please enter a course description.'
        : 'Bitte gib eine Kursbeschreibung ein.'
    }
    if (!companyId.value) {
      return locale.value === 'en' ? 'Please select a company.' : 'Bitte wähle ein Unternehmen.'
    }
  }
  if (current === 2) {
    if (sessions.value.length === 0) {
      return locale.value === 'en'
        ? 'At least one session is required.'
        : 'Mindestens ein Termin ist erforderlich.'
    }
    for (const s of sessions.value) {
      if (!s.startDate || !s.endDate) {
        return locale.value === 'en'
          ? 'All sessions require start and end dates.'
          : 'Alle Termine benötigen Start- und Enddatum.'
      }
      if (s.endDate < s.startDate) {
        return locale.value === 'en'
          ? 'Session end date must be on or after start date.'
          : 'Das Enddatum muss am oder nach dem Startdatum liegen.'
      }
    }
  }
  if (current === 3) {
    if (parsedPriceCents.value === null) {
      return locale.value === 'en'
        ? 'Please enter a valid Euro amount (e.g. 2500.00 or 2.500,00).'
        : 'Bitte gib einen gültigen Euro-Betrag ein (z. B. 2.500,00).'
    }
    if (isAdmin.value && lecturerPayoutMode.value !== 'auto' && parsedPayoutValue.value === null) {
      return locale.value === 'en'
        ? 'Please enter a valid payout override value.'
        : 'Bitte gib einen gültigen Vergütungswert ein.'
    }
    if (
      !isTemplateMode.value &&
      targetStatus.value === 'assigned' &&
      lecturerId.value === SENTINEL_NONE
    ) {
      return locale.value === 'en'
        ? 'Select a lecturer when assigning directly.'
        : 'Für eine direkte Zuweisung muss ein Dozent gewählt werden.'
    }
  }
  return null
}

function goNext() {
  const err = validateStep(step.value)
  if (err) {
    errorMsg.value = err
    return
  }
  errorMsg.value = null
  if (step.value < 3) {
    step.value = (step.value + 1) as 1 | 2 | 3
  }
}

function goBack() {
  errorMsg.value = null
  if (step.value > 1) {
    step.value = (step.value - 1) as 1 | 2 | 3
  }
}

async function handleSubmit() {
  const err = validateStep(1) ?? validateStep(2) ?? validateStep(3)
  if (err) {
    errorMsg.value = err
    return
  }
  errorMsg.value = null
  submitting.value = true

  const normalizedSessions = sessions.value.map((s) => ({
    startDate: s.startDate,
    endDate: s.endDate,
    startTime: s.startTime || '09:00',
    endTime: s.endTime || '17:00',
    label: s.label.trim(),
  }))

  if (isTemplateMode.value) {
    const templatePayload: Record<string, unknown> = {
      companyId: isAdmin.value ? companyId.value : undefined,
      title: title.value.trim(),
      description: description.value.trim(),
      requiresExam: requiresExam.value,
      requiresCertification: requiresCertification.value,
      accessType: accessType.value,
      credentialsProvided:
        accessType.value === 'company_credentials' ? credentialsProvided.value : false,
      meetingLink: accessType.value === 'meeting_link' ? meetingLink.value.trim() || null : null,
      companyPriceCents: parsedPriceCents.value ?? 0,
      defaultSessions: normalizedSessions,
    }
    if (isAdmin.value) {
      templatePayload.lecturerPayoutOverrideMode = lecturerPayoutMode.value
      templatePayload.lecturerPayoutOverrideValue =
        lecturerPayoutMode.value === 'auto' ? null : parsedPayoutValue.value
      templatePayload.internalNotes = internalNotes.value.trim()
    }
    try {
      if (props.editingTemplate) {
        await $fetch(`/api/templates/${props.editingTemplate.id}`, {
          method: 'PUT',
          body: templatePayload,
        })
      } else {
        await $fetch('/api/templates', {
          method: 'POST',
          body: templatePayload,
        })
      }
      toast.add({
        color: 'success',
        title: props.editingTemplate
          ? locale.value === 'en'
            ? 'Template updated.'
            : 'Vorlage aktualisiert.'
          : locale.value === 'en'
            ? 'Template created.'
            : 'Vorlage angelegt.',
      })
      emit('templateSaved')
      open.value = false
    } catch (err) {
      const e = err as { data?: { message?: string; statusMessage?: string }; message?: string }
      const msg = e?.data?.message ?? e?.data?.statusMessage ?? e?.message ?? 'Save failed'
      errorMsg.value = msg
      toast.add({ color: 'error', title: msg })
    } finally {
      submitting.value = false
    }
    return
  }

  const resolvedLecturerId =
    targetStatus.value === 'published'
      ? null
      : lecturerId.value === SENTINEL_NONE
        ? null
        : lecturerId.value

  const payload: Record<string, unknown> = {
    companyId: isAdmin.value ? companyId.value : undefined,
    lecturerId: resolvedLecturerId,
    title: title.value.trim(),
    description: description.value.trim(),
    status: targetStatus.value,
    requiresExam: requiresExam.value,
    requiresCertification: requiresCertification.value,
    accessType: accessType.value,
    credentialsProvided:
      accessType.value === 'company_credentials' ? credentialsProvided.value : false,
    meetingLink: accessType.value === 'meeting_link' ? meetingLink.value.trim() || null : null,
    companyPriceCents: parsedPriceCents.value ?? 0,
    sessions: normalizedSessions,
  }

  if (isAdmin.value) {
    payload.lecturerPayoutMode = lecturerPayoutMode.value
    payload.lecturerPayoutValue =
      lecturerPayoutMode.value === 'auto' ? null : parsedPayoutValue.value
    payload.internalNotes = internalNotes.value.trim()
  }

  if (!isEditing.value) {
    payload.templateId =
      selectedTemplateId.value === SENTINEL_NONE ? null : selectedTemplateId.value
    payload.saveAsTemplate = saveAsTemplate.value
  }

  try {
    const saved =
      isEditing.value && props.editingCourse
        ? await $fetch<CourseItem>(`/api/courses/${props.editingCourse.id}`, {
            method: 'PUT',
            body: payload,
          })
        : await $fetch<CourseItem>('/api/courses', {
            method: 'POST',
            body: payload,
          })

    toast.add({
      color: 'success',
      title: isEditing.value
        ? locale.value === 'en'
          ? 'Course updated.'
          : 'Kurs aktualisiert.'
        : locale.value === 'en'
          ? 'Course created.'
          : 'Kurs angelegt.',
    })
    emit('saved', saved)
    open.value = false
  } catch (err) {
    const e = err as { data?: { message?: string; statusMessage?: string }; message?: string }
    const msg = e?.data?.message ?? e?.data?.statusMessage ?? e?.message ?? 'Save failed'
    errorMsg.value = msg
    toast.add({ color: 'error', title: msg })
  } finally {
    submitting.value = false
  }
}

const wizardSteps = computed(() => [
  { num: 1 as const, label: t('courses.wizardStep1'), icon: 'i-lucide-file-text' },
  { num: 2 as const, label: t('courses.wizardStep2'), icon: 'i-lucide-calendar-days' },
  { num: 3 as const, label: t('courses.wizardStep3'), icon: 'i-lucide-wallet' },
])
</script>

<template>
  <UModal
    v-model:open="open"
    :title="
      isTemplateMode
        ? editingTemplate
          ? locale === 'en'
            ? `Edit template — ${editingTemplate.title}`
            : `Vorlage bearbeiten — ${editingTemplate.title}`
          : locale === 'en'
            ? 'New template'
            : 'Vorlage anlegen'
        : isEditing
          ? t('common.edit') + ' — ' + editingCourse?.courseCode
          : t('courses.newCourse')
    "
    :description="wizardSteps[step - 1]?.label"
    :ui="{ content: 'sm:max-w-3xl' }"
  >
    <template #body>
      <div class="space-y-5">
        <!-- Stepper -->
        <ol class="grid grid-cols-3 gap-2">
          <li v-for="item in wizardSteps" :key="item.num">
            <button
              type="button"
              class="flex w-full cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-colors"
              :class="
                step === item.num
                  ? 'border-[var(--lum-primary)] bg-[var(--lum-accent)] text-[var(--lum-primary)]'
                  : step > item.num
                    ? 'border-[var(--lum-success)]/40 bg-[var(--lum-surface-muted)] text-[var(--lum-fg)]'
                    : 'border-[var(--lum-hairline)] bg-[var(--lum-surface)] text-[var(--lum-muted)]'
              "
              @click="item.num < step ? (step = item.num) : undefined"
            >
              <span
                class="font-mono-num grid size-5 shrink-0 place-items-center rounded-full text-[11px]"
                :class="
                  step === item.num
                    ? 'bg-[var(--lum-primary)] text-[var(--lum-primary-fg)]'
                    : step > item.num
                      ? 'bg-[var(--lum-success)] text-white'
                      : 'bg-[var(--lum-surface-muted)] text-[var(--lum-muted)]'
                "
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

        <!-- Step 1: Basics & Template -->
        <div v-show="step === 1" class="space-y-4">
          <UFormField
            v-if="!isEditing && !isTemplateMode && templates.length > 0"
            :label="t('courses.createFromTemplate')"
          >
            <USelect
              v-model="selectedTemplateId"
              :items="templateItems"
              value-key="value"
              class="w-full"
            />
          </UFormField>

          <UFormField v-if="isAdmin" :label="t('courses.company')" required>
            <USelect v-model="companyId" :items="companyItems" value-key="value" class="w-full" />
          </UFormField>

          <UFormField :label="t('common.title')" required>
            <UInput
              v-model="title"
              class="w-full"
              :placeholder="
                locale === 'en'
                  ? 'e.g. TypeScript & Nuxt 4 Architecture'
                  : 'z. B. TypeScript & Nuxt 4 Architektur'
              "
            />
          </UFormField>

          <UFormField :label="t('common.description')" required>
            <UTextarea
              v-model="description"
              :rows="4"
              class="w-full"
              :placeholder="
                locale === 'en'
                  ? 'Learning objectives, target group, prerequisites…'
                  : 'Lernziele, Zielgruppe, Voraussetzungen…'
              "
            />
          </UFormField>
        </div>

        <!-- Step 2: Sessions & Access -->
        <div v-show="step === 2" class="space-y-5">
          <div class="space-y-3">
            <div class="flex items-center justify-between gap-2">
              <div>
                <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
                  {{ t('courses.sessions') }}
                </h3>
                <p class="font-mono-num text-xs text-[var(--lum-muted)]">
                  {{ t('courses.daysCount', { count: totalDaysPreview }) }}
                </p>
              </div>
              <UButton
                color="primary"
                variant="soft"
                size="sm"
                icon="i-lucide-plus"
                @click="addSession"
              >
                {{ t('courses.addSession') }}
              </UButton>
            </div>

            <div
              v-for="(session, idx) in sessions"
              :key="idx"
              class="space-y-3 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] p-4"
            >
              <div class="flex items-center justify-between gap-2">
                <span class="font-mono-num text-xs font-semibold text-[var(--lum-muted)]">
                  #{{ idx + 1 }}
                </span>
                <UButton
                  v-if="sessions.length > 1"
                  color="error"
                  variant="ghost"
                  size="xs"
                  icon="i-lucide-trash-2"
                  :aria-label="t('common.delete')"
                  @click="removeSession(idx)"
                />
              </div>

              <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <UFormField :label="t('courses.startDate')" required>
                  <UInput v-model="session.startDate" type="date" class="font-mono-num w-full" />
                </UFormField>
                <UFormField :label="t('courses.endDate')" required>
                  <UInput v-model="session.endDate" type="date" class="font-mono-num w-full" />
                </UFormField>
              </div>

              <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <UFormField :label="t('courses.startTime')">
                  <UInput v-model="session.startTime" type="time" class="font-mono-num w-full" />
                </UFormField>
                <UFormField :label="t('courses.endTime')">
                  <UInput v-model="session.endTime" type="time" class="font-mono-num w-full" />
                </UFormField>
                <UFormField :label="t('courses.sessionLabel')">
                  <UInput v-model="session.label" class="w-full" />
                </UFormField>
              </div>
            </div>
          </div>

          <div
            class="grid grid-cols-1 gap-3 rounded-2xl border border-[var(--lum-hairline)] p-4 sm:grid-cols-2"
          >
            <UCheckbox v-model="requiresExam" :label="t('courses.examRequired')" />
            <UCheckbox v-model="requiresCertification" :label="t('courses.certRequired')" />
          </div>

          <div class="space-y-3 rounded-2xl border border-[var(--lum-hairline)] p-4">
            <UFormField :label="t('courses.accessType')">
              <USelect
                v-model="accessType"
                :items="accessTypeItems"
                value-key="value"
                class="w-full"
              />
            </UFormField>

            <UCheckbox
              v-if="accessType === 'company_credentials'"
              v-model="credentialsProvided"
              :label="t('courses.credentialsProvided')"
            />

            <UFormField v-else :label="t('courses.meetingLink')">
              <UInput
                v-model="meetingLink"
                type="url"
                class="w-full"
                placeholder="https://meet.luminovia.example/..."
              />
            </UFormField>
          </div>
        </div>

        <!-- Step 3: Compensation & Publish -->
        <div v-show="step === 3" class="space-y-4">
          <UFormField :label="`${t('courses.companyPrice')} (€)`" required>
            <UInput
              v-model="companyPriceEuro"
              class="font-mono-num w-full"
              placeholder="2.500,00"
            />
          </UFormField>

          <div
            v-if="isAdmin"
            class="space-y-3 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] p-4"
          >
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <UFormField :label="t('courses.payoutRule')">
                <USelect
                  v-model="lecturerPayoutMode"
                  :items="payoutModeItems"
                  value-key="value"
                  class="w-full"
                />
              </UFormField>

              <UFormField
                v-if="lecturerPayoutMode !== 'auto'"
                :label="
                  lecturerPayoutMode === 'percent'
                    ? t('courses.payoutPercent')
                    : lecturerPayoutMode === 'daily'
                      ? t('courses.payoutDaily')
                      : t('courses.payoutFixed')
                "
              >
                <UInput
                  v-model="lecturerPayoutRaw"
                  class="font-mono-num w-full"
                  :placeholder="lecturerPayoutMode === 'percent' ? '50' : '1200,00'"
                />
              </UFormField>
            </div>

            <div
              v-if="parsedPriceCents !== null && feePreviewCents !== null"
              class="flex flex-wrap items-center gap-4 border-t border-[var(--lum-hairline)] pt-3 text-xs"
            >
              <div>
                <span class="text-[var(--lum-muted)]">{{ t('courses.lecturerFee') }}: </span>
                <span class="font-mono-num font-semibold text-[var(--lum-fg)]">
                  {{ formatEuroCents(feePreviewCents, locale) }}
                </span>
              </div>
              <div>
                <span class="text-[var(--lum-muted)]">{{ t('courses.margin') }}: </span>
                <span class="font-mono-num font-semibold text-[var(--lum-success)]">
                  {{ formatEuroCents(parsedPriceCents - feePreviewCents, locale) }}
                </span>
              </div>
            </div>
          </div>

          <UFormField v-if="!isTemplateMode" :label="t('common.status')">
            <USelect
              v-model="targetStatus"
              :items="statusOptions"
              value-key="value"
              class="w-full"
            />
          </UFormField>

          <UFormField v-if="!isTemplateMode" :label="t('courses.forceAssignLecturer')">
            <USelect v-model="lecturerId" :items="lecturerItems" value-key="value" class="w-full" />
          </UFormField>

          <UFormField v-if="isAdmin" :label="t('common.internalNotes')">
            <UTextarea v-model="internalNotes" :rows="2" class="w-full" />
          </UFormField>

          <UCheckbox
            v-if="!isEditing && !isTemplateMode"
            v-model="saveAsTemplate"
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
          <UButton v-if="step < 3" color="primary" icon="i-lucide-chevron-right" @click="goNext">
            {{ t('common.next') }}
          </UButton>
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
