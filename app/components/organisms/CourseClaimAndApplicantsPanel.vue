<script setup lang="ts">
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'
import { extractApiErrorCode, formatApiError } from '~/utils/error'

const props = defineProps<{
  course: CourseItem
  isOpenJobForLecturer: boolean
  canBookCourses: boolean
  isManagement: boolean
}>()

const emit = defineEmits<{
  updated: [course: CourseItem]
  claimed: []
  error: [message: string]
}>()

const { locale, t, tr } = useLocale()
const toast = useToast()

const confirmTerms = ref(false)
const applyNote = ref('')
const busy = ref(false)
const resolvingLecturerId = ref<string | null>(null)

watch(
  () => props.course.id,
  () => {
    confirmTerms.value = false
    applyNote.value = ''
  },
)

const isApplyMode = computed(() => props.course.claimMode === 'apply')
const applicants = computed(() => props.course.applicants ?? [])

async function handleClaim() {
  if (!confirmTerms.value || !props.canBookCourses) return
  busy.value = true
  try {
    const updated = await $fetch<CourseItem>(`/api/courses/${props.course.id}/claim`, {
      method: 'POST',
      body: { confirmTerms: true },
    })
    toast.add({ color: 'success', title: t('courses.claimSuccess') })
    emit('updated', updated)
    emit('claimed')
  } catch (err) {
    const code = extractApiErrorCode(err)
    const isOverlap = code === 'CALENDAR_OVERLAP'
    const isBlackout = code === 'BLACKOUT_CONFLICT'
    const msg = formatApiError(err, locale.value)
    emit('error', msg)
    toast.add({
      color: 'error',
      title: isBlackout
        ? tr('Abwesenheit / Sperrtermin', 'Blackout date conflict')
        : isOverlap
          ? tr('Terminüberschneidung', 'Calendar overlap')
          : tr('Kurs konnte nicht übernommen werden', 'Could not claim course'),
      description: msg,
    })
  } finally {
    busy.value = false
  }
}

async function handleApply() {
  if (!props.canBookCourses) return
  busy.value = true
  try {
    const updated = await $fetch<CourseItem>(`/api/courses/${props.course.id}/apply`, {
      method: 'POST',
      body: { note: applyNote.value.trim() },
    })
    toast.add({
      color: 'success',
      title: tr('Bewerbung eingereicht!', 'Application submitted!'),
    })
    applyNote.value = ''
    emit('updated', updated)
  } catch (err) {
    const msg = formatApiError(err, locale.value)
    emit('error', msg)
    toast.add({ color: 'error', title: msg })
  } finally {
    busy.value = false
  }
}

async function handleWithdraw() {
  busy.value = true
  try {
    const updated = await $fetch<CourseItem>(`/api/courses/${props.course.id}/apply`, {
      method: 'POST',
      body: { withdraw: true },
    })
    toast.add({
      color: 'success',
      title: tr('Bewerbung zurückgezogen.', 'Application withdrawn.'),
    })
    emit('updated', updated)
  } catch (err) {
    const msg = formatApiError(err, locale.value)
    emit('error', msg)
    toast.add({ color: 'error', title: msg })
  } finally {
    busy.value = false
  }
}

async function resolveApplicant(lecturerId: string, decision: 'approve' | 'reject') {
  resolvingLecturerId.value = lecturerId
  try {
    const updated = await $fetch<CourseItem>(`/api/courses/${props.course.id}/applicants`, {
      method: 'POST',
      body: { lecturerId, decision },
    })
    toast.add({
      color: 'success',
      title:
        decision === 'approve'
          ? tr('Bewerber bestätigt & Kurs zugewiesen.', 'Applicant approved & assigned.')
          : tr('Bewerbung abgelehnt.', 'Application rejected.'),
    })
    emit('updated', updated)
  } catch (err) {
    const msg = formatApiError(err, locale.value)
    emit('error', msg)
    toast.add({ color: 'error', title: msg })
  } finally {
    resolvingLecturerId.value = null
  }
}
</script>

<template>
  <div class="space-y-3">
    <!-- Lecturer Instant Claim vs 1-Click Apply -->
    <div
      v-if="props.isOpenJobForLecturer"
      class="space-y-3 rounded-2xl border border-[var(--lum-primary)]/30 bg-[var(--lum-accent)]/40 p-4"
    >
      <div
        v-if="!props.canBookCourses"
        class="lum-glass-panel tone-yellow flex items-start gap-2.5 rounded-xl p-3 text-xs text-[var(--lum-fg)]"
      >
        <UIcon
          name="i-lucide-shield-alert"
          class="mt-0.5 size-4 shrink-0 text-[var(--lum-warning)]"
          aria-hidden="true"
        />
        <span>{{ t('courses.bookingPendingBanner') }}</span>
      </div>

      <div
        v-if="props.course.myApplicationStatus === 'pending'"
        class="lum-pill-tone tone-sky flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-semibold"
      >
        <div class="flex items-center gap-2">
          <UIcon name="i-lucide-clock" class="size-4 shrink-0" />
          <span>{{
            tr(
              'Deine Bewerbung liegt beim Management zur Prüfung vor.',
              'Your application is pending management approval.',
            )
          }}</span>
        </div>
        <UButton
          size="xs"
          color="neutral"
          variant="soft"
          icon="i-lucide-undo-2"
          :loading="busy"
          @click="handleWithdraw"
        >
          {{ tr('Zurückziehen', 'Withdraw') }}
        </UButton>
      </div>
      <div
        v-else-if="props.course.myApplicationStatus === 'rejected'"
        class="lum-pill-tone tone-pink flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold"
      >
        <UIcon name="i-lucide-x-circle" class="size-4 shrink-0" />
        <span>{{
          tr('Deine Bewerbung wurde leider abgelehnt.', 'Your application was declined.')
        }}</span>
      </div>

      <template v-else>
        <div
          v-if="isApplyMode"
          class="flex items-center gap-2 text-xs font-semibold text-[var(--lum-fg)]"
        >
          <span class="lum-pill-tone tone-lilac rounded-full px-2.5 py-0.5">
            {{ tr('1-Klick-Bewerbung (Admin bestätigt)', '1-Click Apply (Admin confirms)') }}
          </span>
        </div>

        <UCheckbox
          v-if="!isApplyMode"
          v-model="confirmTerms"
          :disabled="!props.canBookCourses"
          :label="t('courses.confirmTermsCheckbox')"
        />

        <UFormField
          v-if="isApplyMode"
          :label="
            tr('Kurze Nachricht an das Management (optional)', 'Optional note for management')
          "
        >
          <UInput
            v-model="applyNote"
            class="w-full"
            :disabled="!props.canBookCourses"
            :placeholder="
              tr('z. B. Passende Erfahrung & Zertifizierung…', 'e.g. Relevant experience…')
            "
          />
        </UFormField>

        <div class="flex flex-wrap items-center justify-end gap-2">
          <UButton
            v-if="isApplyMode"
            class="btn-brand-gradient"
            icon="i-lucide-send"
            :disabled="!props.canBookCourses || busy"
            :loading="busy"
            @click="handleApply"
          >
            {{ tr('1-Klick bewerben', 'Apply with 1 click') }}
          </UButton>
          <UButton
            v-else
            class="btn-brand-gradient"
            icon="i-lucide-check-circle"
            :disabled="!props.canBookCourses || !confirmTerms || busy"
            :loading="busy"
            @click="handleClaim"
          >
            {{ t('courses.claimButton') }}
          </UButton>
        </div>
      </template>
    </div>

    <!-- Management Applicants Review Panel -->
    <div
      v-if="props.isManagement && applicants.length > 0"
      class="tone-lilac surface-bento space-y-3 rounded-2xl p-4"
    >
      <div class="flex items-center justify-between gap-2">
        <h4 class="font-display text-sm font-bold text-[var(--lum-fg)]">
          {{ tr('Bewerbungen', 'Applicants') }} ({{ applicants.length }})
        </h4>
      </div>
      <div class="space-y-2">
        <div
          v-for="app in applicants"
          :key="app.lecturerId"
          class="lum-subtile flex flex-wrap items-center justify-between gap-3 rounded-xl p-3 text-xs"
        >
          <div class="flex min-w-0 items-center gap-2.5">
            <ToneAvatarOrb
              :name="app.lecturerName"
              :avatar-file-id="app.lecturerAvatarFileId"
              tone="lilac"
              size="sm"
            />
            <div class="min-w-0">
              <div class="truncate font-semibold text-[var(--lum-fg)]">{{ app.lecturerName }}</div>
              <div v-if="app.note" class="truncate text-xs text-[var(--lum-muted)]">
                {{ app.note }}
              </div>
              <div v-if="app.skills.length > 0" class="mt-1 flex flex-wrap gap-1">
                <span
                  v-for="sk in app.skills.slice(0, 4)"
                  :key="sk"
                  class="lum-pill-tone tone-mint rounded-full px-1.5 py-0.5 text-xs font-semibold"
                >
                  {{ sk }}
                </span>
              </div>
            </div>
          </div>
          <div class="flex shrink-0 items-center gap-1.5">
            <template
              v-if="
                app.status === 'pending' &&
                props.course.status === 'published' &&
                !props.course.archivedAt
              "
            >
              <UButton
                size="xs"
                color="success"
                variant="soft"
                icon="i-lucide-check"
                :loading="resolvingLecturerId === app.lecturerId"
                @click="resolveApplicant(app.lecturerId, 'approve')"
              >
                {{ tr('Bestätigen', 'Approve') }}
              </UButton>
              <UButton
                size="xs"
                color="error"
                variant="soft"
                icon="i-lucide-x"
                :loading="resolvingLecturerId === app.lecturerId"
                @click="resolveApplicant(app.lecturerId, 'reject')"
              >
                {{ tr('Ablehnen', 'Reject') }}
              </UButton>
            </template>
            <CourseStatusBadge v-else :status="app.status" />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
