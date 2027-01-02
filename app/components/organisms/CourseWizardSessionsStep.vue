<script setup lang="ts">
import type { AccessType } from '#shared/schemas/common'
import { addBerlinDays, formatBerlinDate, generateWorkdaySessions } from '#shared/utils/dates'
import type { DraftSession } from '~/components/organisms/CourseWizardQuickCompany.vue'

const sessions = defineModel<DraftSession[]>('sessions', { required: true })
const requiresExam = defineModel<boolean>('requiresExam', { default: false })
const requiresCertification = defineModel<boolean>('requiresCertification', { default: false })
const accessType = defineModel<AccessType>('accessType', { default: 'company_credentials' })
const credentialsProvided = defineModel<boolean>('credentialsProvided', { default: false })
const meetingLink = defineModel<string>('meetingLink', { default: '' })

const props = defineProps<{
  totalDaysPreview: number
  allowEmpty?: boolean
}>()

const { t, tr } = useLocale()
const toast = useToast()

const rangeFrom = ref(addBerlinDays(formatBerlinDate(), 21))
const rangeTo = ref(addBerlinDays(formatBerlinDate(), 25))
const rangeStartTime = ref('09:00')
const rangeEndTime = ref('17:00')
const skipWeekends = ref(true)
const skipHolidays = ref(true)

const accessTypeItems = computed(() => [
  { label: t('courses.accessCredentials'), value: 'company_credentials' },
  { label: t('courses.accessMeetingLink'), value: 'meeting_link' },
])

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
    label: tr(`Modul ${sessions.value.length + 1}`, `Module ${sessions.value.length + 1}`),
  })
}

function removeSession(index: number) {
  if (sessions.value.length > 1 || props.allowEmpty) sessions.value.splice(index, 1)
}

function applyWorkdayGenerator() {
  if (!rangeFrom.value || !rangeTo.value || rangeTo.value < rangeFrom.value) {
    toast.add({
      color: 'error',
      title: tr('Bitte einen gültigen Zeitraum angeben.', 'Please enter a valid date range.'),
    })
    return
  }
  const sTime = rangeStartTime.value || '09:00'
  const eTime = rangeEndTime.value || '17:00'
  if (eTime <= sTime) {
    toast.add({
      color: 'error',
      title: tr(
        'Die Endzeit muss nach der Startzeit liegen.',
        'End time must be after start time.',
      ),
    })
    return
  }
  const generated = generateWorkdaySessions(rangeFrom.value, rangeTo.value, sTime, eTime, {
    skipWeekends: skipWeekends.value,
    skipHolidays: skipHolidays.value,
    mode: 'daily',
    labelPrefix: tr('Tag', 'Day'),
  })
  if (generated.length === 0) {
    toast.add({
      color: 'warning',
      title: tr(
        'Keine freien Werktage in diesem Zeitraum gefunden.',
        'No available workdays found in this range.',
      ),
    })
    return
  }
  sessions.value = generated
  toast.add({
    color: 'success',
    title: tr(
      `${generated.length} Termin(e) automatisch erzeugt.`,
      `Generated ${generated.length} session(s).`,
    ),
  })
}
</script>

<template>
  <div class="space-y-5">
    <!-- Workday Date-Range Session Generator (labels intentionally "Zeitraum von/bis"!) -->
    <div
      class="tone-sky surface-bento space-y-3 rounded-2xl border border-[var(--lum-hairline)] p-4"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2 text-xs font-bold text-[var(--lum-fg)]">
          <UIcon name="i-lucide-calendar-range" class="size-4 text-[var(--tone)]" />
          <span>{{ tr('Termin-Generator (Werktage)', 'Workday session generator') }}</span>
        </div>
        <span class="text-xs text-[var(--lum-muted)]">
          {{ tr('Überspringt optional Wochenenden & Feiertage', 'Skips weekends & DE holidays') }}
        </span>
      </div>
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <UFormField :label="tr('Zeitraum von', 'Range from')">
          <UInput v-model="rangeFrom" type="date" class="font-mono-num w-full" />
        </UFormField>
        <UFormField :label="tr('Zeitraum bis', 'Range to')">
          <UInput v-model="rangeTo" type="date" class="font-mono-num w-full" />
        </UFormField>
        <UFormField :label="tr('Von Uhrzeit', 'From time')">
          <UInput v-model="rangeStartTime" type="time" class="font-mono-num w-full" />
        </UFormField>
        <UFormField :label="tr('Bis Uhrzeit', 'To time')">
          <UInput v-model="rangeEndTime" type="time" class="font-mono-num w-full" />
        </UFormField>
      </div>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-wrap items-center gap-4">
          <UCheckbox
            v-model="skipWeekends"
            :label="tr('Wochenenden überspringen', 'Skip weekends')"
          />
          <UCheckbox
            v-model="skipHolidays"
            :label="tr('DE-Feiertage überspringen', 'Skip DE public holidays')"
          />
        </div>
        <UButton
          color="primary"
          variant="soft"
          size="sm"
          icon="i-lucide-wand-sparkles"
          @click="applyWorkdayGenerator"
        >
          {{ tr('Termine erzeugen', 'Generate sessions') }}
        </UButton>
      </div>
    </div>

    <div class="space-y-3">
      <div class="flex items-center justify-between gap-2">
        <div>
          <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
            {{ t('courses.sessions') }}
          </h3>
          <p class="font-mono-num text-xs text-[var(--lum-muted)]">
            {{ t('courses.daysCount', { count: props.totalDaysPreview }) }}
          </p>
        </div>
        <UButton color="primary" variant="soft" size="sm" icon="i-lucide-plus" @click="addSession">
          {{ t('courses.addSession') }}
        </UButton>
      </div>

      <div
        v-for="(session, idx) in sessions"
        :key="idx"
        class="space-y-3 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] p-4"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="font-mono-num text-xs font-semibold text-[var(--lum-muted)]"
            >#{{ idx + 1 }}</span
          >
          <UButton
            v-if="sessions.length > 1 || props.allowEmpty"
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
        <USelect v-model="accessType" :items="accessTypeItems" value-key="value" class="w-full" />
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
</template>
