<script setup lang="ts">
import {
  resolveLabelTone as sharedResolveLabelTone,
  type LuminoviaTone,
} from '#shared/schemas/common'
import {
  COMPANY_DELETE_MIN_DAYS_BEFORE,
  LECTURER_CANCEL_MIN_DAYS_BEFORE,
  daysBetweenBerlinDates,
  formatBerlinDate,
} from '#shared/utils/dates'
import {
  formatPayoutRule,
  resolvePlatformSharePercent as sharedResolvePlatformSharePercent,
} from '#shared/utils/money'
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'
import type { PreviewableFile } from '~/components/molecules/FilePreviewModal.vue'
import { extractApiErrorCode, formatApiError } from '~/utils/error'

const open = defineModel<boolean>('open', { default: false })
const props = withDefaults(
  defineProps<{ course: CourseItem | null; labelTones?: Record<string, LuminoviaTone> }>(),
  { labelTones: () => ({}) },
)
const emit = defineEmits<{
  updated: [course: CourseItem]
  deleted: [id: string]
  edit: [course: CourseItem]
  templateSaved: []
  requestChange: [
    payload: {
      courseId: string
      lecturerId: string | null
      requestType: 'remove_lecturer' | 'cancel_course'
    },
  ]
}>()

const { locale, t, tr } = useLocale()
const {
  user,
  isAdmin,
  isManager,
  isManagement,
  isCompany,
  isLecturer,
  isDualLecturer,
  canBookCourses,
} = useAuthSession()
const toast = useToast()

const ui = reactive({
  confirmTerms: false,
  actionError: null as string | null,
  claiming: false,
  savingTemplate: false,
  deleting: false,
  deleteConfirmOpen: false,
  cancelOpen: false,
  cancelReason: '',
  cancelling: false,
  rejectOpen: false,
  rejectReason: '',
  rejectBlockLecturer: false,
  rejecting: false,
  completing: false,
  togglingCredentials: false,
  ratingOpen: false,
  ratingStars: 5,
  ratingComment: '',
  savingRating: false,
  previewOpen: false,
  previewFile: null as PreviewableFile | null,
})

function openMaterialPreview(file: PreviewableFile) {
  ui.previewFile = file
  ui.previewOpen = true
}

watch(
  () => [open.value, props.course?.id],
  () => {
    Object.assign(ui, {
      confirmTerms: false,
      actionError: null,
      cancelOpen: false,
      cancelReason: '',
      rejectOpen: false,
      rejectReason: '',
      rejectBlockLecturer: false,
      completing: false,
      ratingOpen: false,
      ratingStars: 5,
      ratingComment: '',
    })
  },
)

const isOwnCompanyCourse = computed(
  () =>
    isCompany.value && Boolean(props.course && props.course.companyId === user.value?.companyId),
)
const canManageCourse = computed(() => isManagement.value || isOwnCompanyCourse.value)
const isUnder7DaysForCompany = computed(() => {
  if (!isOwnCompanyCourse.value || !props.course || props.course.status === 'draft') return false
  return (
    daysBetweenBerlinDates(formatBerlinDate(), props.course.firstStartDate) <
    COMPANY_DELETE_MIN_DAYS_BEFORE
  )
})
const canDeleteCourse = computed(() => {
  if (!props.course) return false
  if (isAdmin.value) return true
  if (isManager.value) return props.course.status === 'draft'
  return isOwnCompanyCourse.value && !isUnder7DaysForCompany.value
})

const canActAsLecturer = computed(() => isLecturer.value || isDualLecturer.value)
const isOpenJobForLecturer = computed(
  () =>
    canActAsLecturer.value &&
    Boolean(props.course && props.course.status === 'published' && !props.course.lecturerId),
)
const isOwnAssignedCourseForLecturer = computed(
  () =>
    canActAsLecturer.value &&
    Boolean(
      props.course &&
      props.course.lecturerId === user.value?.id &&
      props.course.status === 'assigned',
    ),
)
const canMarkCompleted = computed(() =>
  Boolean(
    props.course &&
    props.course.status === 'assigned' &&
    (isOwnAssignedCourseForLecturer.value || canManageCourse.value),
  ),
)
const canCreateCourseInvoice = computed(
  () =>
    canActAsLecturer.value &&
    Boolean(
      props.course &&
      props.course.lecturerId === user.value?.id &&
      (props.course.status === 'assigned' || props.course.status === 'completed'),
    ),
)
const canRateCourseLecturer = computed(
  () =>
    canManageCourse.value &&
    Boolean(
      props.course &&
      props.course.lecturerId &&
      (props.course.status === 'assigned' || props.course.status === 'completed'),
    ),
)

const daysUntilStart = computed(() =>
  props.course ? daysBetweenBerlinDates(formatBerlinDate(), props.course.firstStartDate) : 0,
)
const deleteConfirmDesc = computed(() =>
  isCompany.value && props.course && props.course.status !== 'draft'
    ? `${t('courses.companyDeleteHint')} (${daysUntilStart.value} / ${COMPANY_DELETE_MIN_DAYS_BEFORE} ${tr('Tage', 'days')})`
    : t('common.confirmDeleteDesc'),
)

const safeMeetingUrl = computed<string | null>(() => {
  const raw = props.course?.meetingLink?.trim()
  if (!raw) return null
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null
  } catch {
    return null
  }
})

const resolveLabelTone = (label: string): LuminoviaTone =>
  sharedResolveLabelTone(label, props.labelTones)

const resolvedPlatformSharePercent = computed<number | null>(() => {
  if (!props.course) return null
  const pct = sharedResolvePlatformSharePercent(props.course)
  return pct === null ? null : Math.round(pct)
})

function reportError(err: unknown) {
  const msg = formatApiError(err, locale.value)
  ui.actionError = msg
  toast.add({ color: 'error', title: msg })
}

async function handleClaim() {
  if (!props.course || !ui.confirmTerms || !canBookCourses.value) return
  ui.actionError = null
  ui.claiming = true
  try {
    const updated = await $fetch<CourseItem>(`/api/courses/${props.course.id}/claim`, {
      method: 'POST',
      body: { confirmTerms: true },
    })
    toast.add({ color: 'success', title: t('courses.claimSuccess') })
    emit('updated', updated)
    open.value = false
  } catch (err) {
    const isOverlap = extractApiErrorCode(err) === 'CALENDAR_OVERLAP'
    const msg = formatApiError(err, locale.value)
    ui.actionError = msg
    toast.add({
      color: 'error',
      title: isOverlap
        ? tr('Terminüberschneidung', 'Calendar overlap')
        : tr('Kurs konnte nicht übernommen werden', 'Could not claim course'),
      description: msg,
    })
  } finally {
    ui.claiming = false
  }
}

async function handleCancelByLecturer() {
  if (!props.course) return
  ui.actionError = null
  ui.cancelling = true
  try {
    const updated = await $fetch<CourseItem>(`/api/courses/${props.course.id}/cancel`, {
      method: 'POST',
      body: { reason: ui.cancelReason.trim() },
    })
    toast.add({
      color: 'success',
      title: tr(
        'Kurs wurde abgesagt und wieder in der Stellenbörse veröffentlicht.',
        'Course cancelled and returned to the Job Board.',
      ),
    })
    emit('updated', updated)
    open.value = false
  } catch (err) {
    reportError(err)
  } finally {
    ui.cancelling = false
  }
}

async function handleRejectLecturer() {
  if (!props.course) return
  ui.actionError = null
  ui.rejecting = true
  try {
    const updated = await $fetch<CourseItem>(`/api/courses/${props.course.id}/reject-lecturer`, {
      method: 'POST',
      body: { reason: ui.rejectReason.trim(), blockLecturer: ui.rejectBlockLecturer },
    })
    toast.add({
      color: 'success',
      title: ui.rejectBlockLecturer
        ? tr(
            'Dozent abgelehnt und für dieses Unternehmen gesperrt.',
            'Lecturer rejected and blocked for this company.',
          )
        : tr('Dozent wurde vom Kurs entfernt.', 'Lecturer removed from course.'),
    })
    emit('updated', updated)
    ui.rejectOpen = false
  } catch (err) {
    reportError(err)
  } finally {
    ui.rejecting = false
  }
}

async function handleSaveTemplate() {
  if (!props.course) return
  ui.actionError = null
  ui.savingTemplate = true
  try {
    await $fetch(`/api/courses/${props.course.id}/save-template`, { method: 'POST' })
    toast.add({ color: 'success', title: t('courses.savedAsTemplate') })
    emit('templateSaved')
  } catch (err) {
    reportError(err)
  } finally {
    ui.savingTemplate = false
  }
}

async function handleDelete() {
  if (!props.course) return
  ui.actionError = null
  ui.deleting = true
  try {
    await $fetch(`/api/courses/${props.course.id}`, { method: 'DELETE' })
    toast.add({ color: 'success', title: tr('Kurs gelöscht.', 'Course deleted.') })
    ui.deleteConfirmOpen = false
    open.value = false
    emit('deleted', props.course.id)
  } catch (err) {
    ui.deleteConfirmOpen = false
    reportError(err)
  } finally {
    ui.deleting = false
  }
}

async function handleMarkCompleted() {
  if (!props.course) return
  ui.actionError = null
  ui.completing = true
  try {
    const updated = await $fetch<CourseItem>(`/api/courses/${props.course.id}/complete`, {
      method: 'POST',
    })
    toast.add({ color: 'success', title: t('courses.completedSuccess') })
    emit('updated', updated)
    open.value = false
  } catch (err) {
    reportError(err)
  } finally {
    ui.completing = false
  }
}

async function handleToggleCredentials() {
  if (!props.course) return
  ui.actionError = null
  ui.togglingCredentials = true
  try {
    const next = !props.course.credentialsProvided
    const updated = await $fetch<CourseItem>(`/api/courses/${props.course.id}`, {
      method: 'PUT',
      body: { credentialsProvided: next },
    })
    toast.add({
      color: 'success',
      title: next
        ? tr('Zugangsdaten als bereitgestellt markiert.', 'Credentials marked as provided.')
        : tr('Zugangsdaten wieder auf offen gesetzt.', 'Credentials reset to pending.'),
    })
    emit('updated', updated)
  } catch (err) {
    reportError(err)
  } finally {
    ui.togglingCredentials = false
  }
}

async function handleSubmitCourseRating() {
  if (!props.course?.lecturerId || !ui.ratingComment.trim()) return
  ui.actionError = null
  ui.savingRating = true
  try {
    await $fetch('/api/ratings', {
      method: 'POST',
      body: {
        lecturerId: props.course.lecturerId,
        courseId: props.course.id,
        stars: ui.ratingStars,
        comment: ui.ratingComment.trim(),
      },
    })
    toast.add({ color: 'success', title: tr('Bewertung gespeichert.', 'Rating saved.') })
    ui.ratingStars = 5
    ui.ratingComment = ''
    ui.ratingOpen = false
  } catch (err) {
    reportError(err)
  } finally {
    ui.savingRating = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="course?.title ?? t('courses.title')"
    :description="course?.courseCode ?? ''"
    :ui="{ content: 'sm:max-w-3xl' }"
  >
    <template #body>
      <div v-if="course" class="space-y-5">
        <UAlert
          v-if="ui.actionError"
          color="error"
          variant="subtle"
          icon="i-lucide-alert-triangle"
          :title="ui.actionError"
        />

        <UAlert
          v-if="isOpenJobForLecturer && course.hasConflict"
          color="warning"
          variant="subtle"
          icon="i-lucide-alert-triangle"
          :title="tr('Mögliche Terminüberschneidung erkannt', 'Potential calendar overlap')"
          :description="
            tr(
              'Dieser Kurs überschneidet sich mit einem deiner zugewiesenen Kurse. Eine Übernahme wird serverseitig geprüft.',
              'This course overlaps with one of your assigned courses. Claiming will be blocked server-side.',
            )
          "
        />

        <!-- Metadata Pills -->
        <div class="flex flex-wrap items-center gap-2">
          <ToneAvatarOrb
            :code="course.companyCode"
            :avatar-file-id="course.companyLogoFileId ?? null"
            :tone="course.companyTone"
            size="sm"
          />
          <CompanyToneBadge
            :name="course.companyName"
            :code="course.companyCode"
            :tone="course.companyTone"
          />
          <span
            v-if="course.className?.trim()"
            class="lum-glass-pill font-mono-num inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold text-[var(--lum-fg)]"
          >
            <UIcon
              name="i-lucide-users"
              class="size-3.5 text-[var(--lum-primary)]"
              aria-hidden="true"
            />
            <span>{{ t('courses.className') }}: {{ course.className.trim() }}</span>
          </span>
          <CourseStatusBadge :status="course.status" />
          <CourseStatusBadge :status="course.timeline" />
          <UBadge
            v-if="course.requiresExam"
            color="warning"
            variant="subtle"
            size="sm"
            icon="i-lucide-clipboard-check"
            >{{ t('courses.examRequired') }}</UBadge
          >
          <UBadge
            v-if="course.requiresCertification"
            color="primary"
            variant="subtle"
            size="sm"
            icon="i-lucide-award"
            >{{ t('courses.certRequired') }}</UBadge
          >
          <UBadge
            v-if="course.reminderSentAt"
            color="info"
            variant="subtle"
            size="sm"
            icon="i-lucide-mail"
            >{{ t('courses.reminderSent') }}</UBadge
          >
        </div>

        <div
          v-if="course.labels && course.labels.length > 0"
          class="flex flex-wrap items-center gap-1.5"
        >
          <span
            v-for="lbl in course.labels"
            :key="lbl"
            :class="`tone-${resolveLabelTone(lbl)}`"
            class="lum-pill-tone inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold"
          >
            <UIcon name="i-lucide-tag" class="size-3 shrink-0" aria-hidden="true" />
            <span>{{ lbl }}</span>
          </span>
        </div>

        <!-- 1. Individual Sessions (Einzelne Termine) -->
        <div class="space-y-2">
          <div class="flex items-center justify-between">
            <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
              {{ t('courses.sessions') }}
            </h3>
            <span class="font-mono-num text-xs font-semibold text-[var(--lum-muted)]">{{
              t('courses.daysCount', { count: course.totalDays })
            }}</span>
          </div>
          <div
            class="divide-y divide-[var(--lum-hairline)] overflow-hidden rounded-2xl border border-[var(--lum-hairline)]"
          >
            <div
              v-for="session in course.sessions"
              :key="session.id"
              class="flex flex-wrap items-center justify-between gap-2 bg-[var(--lum-surface)] px-4 py-3 text-sm"
            >
              <div class="flex items-center gap-2.5">
                <UIcon name="i-lucide-calendar" class="size-4 text-[var(--lum-primary)]" />
                <span class="font-mono-num font-semibold text-[var(--lum-fg)]">
                  {{
                    session.startDate === session.endDate
                      ? session.startDate
                      : `${session.startDate} – ${session.endDate}`
                  }}
                </span>
                <span
                  v-if="session.label"
                  class="rounded-full bg-[var(--lum-surface-muted)] px-2.5 py-0.5 text-xs font-medium text-[var(--lum-muted)]"
                  >{{ session.label }}</span
                >
              </div>
              <span class="font-mono-num text-xs text-[var(--lum-muted)]"
                >{{ session.startTime }} – {{ session.endTime }}</span
              >
            </div>
          </div>
        </div>

        <!-- 2. Content Description (Inhaltsbeschreibung) -->
        <div
          class="rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] p-4"
        >
          <p class="whitespace-pre-line text-sm leading-relaxed text-[var(--lum-fg)]">
            {{ course.description }}
          </p>
        </div>

        <!-- 3. Role-safe financial cards & internal notes -->
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div
            v-if="(isManagement || isCompany) && typeof course.companyPriceCents === 'number'"
            class="surface-tile tone-blue rounded-2xl p-4"
          >
            <div class="text-xs font-semibold text-[var(--lum-muted)]">
              {{ t('courses.companyPrice') }}
            </div>
            <div class="mt-1"><MoneyText :cents="course.companyPriceCents" class="text-xl" /></div>
          </div>

          <div
            v-if="(isManagement || isLecturer) && typeof course.lecturerFeeCents === 'number'"
            class="surface-tile tone-mint rounded-2xl p-4"
          >
            <div class="text-xs font-semibold text-[var(--lum-muted)]">
              {{ t('courses.lecturerFee') }}
            </div>
            <div class="mt-1"><MoneyText :cents="course.lecturerFeeCents" class="text-xl" /></div>
            <div
              v-if="
                isManagement &&
                course.lecturerPayoutMode &&
                course.lecturerPayoutMode !== 'auto' &&
                typeof course.lecturerPayoutValue === 'number'
              "
              class="mt-1 text-xs text-[var(--lum-muted)]"
            >
              {{ formatPayoutRule(course.lecturerPayoutMode, course.lecturerPayoutValue, locale) }}
            </div>
          </div>

          <div
            v-if="isManagement && typeof course.marginCents === 'number'"
            class="surface-tile tone-lilac rounded-2xl p-4"
          >
            <div
              class="flex items-center justify-between gap-2 text-xs font-semibold text-[var(--lum-muted)]"
            >
              <span>{{ t('courses.platformShare') }}</span>
              <span
                v-if="resolvedPlatformSharePercent !== null"
                class="font-mono-num rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-bold text-[var(--lum-success)]"
              >
                {{ resolvedPlatformSharePercent }}%
              </span>
            </div>
            <div class="mt-1"><MoneyText :cents="course.marginCents" class="text-xl" /></div>
          </div>
        </div>

        <div
          v-if="
            isManagement && typeof course.internalNotes === 'string' && course.internalNotes.trim()
          "
          class="rounded-2xl border border-amber-500/25 bg-amber-500/8 p-4 text-sm"
        >
          <div
            class="mb-1 flex items-center gap-1.5 text-xs font-semibold text-[var(--lum-warning)]"
          >
            <UIcon name="i-lucide-lock" class="size-3.5" />
            {{ t('common.internalNotes') }}
          </div>
          <p class="whitespace-pre-line text-[var(--lum-fg)]">{{ course.internalNotes }}</p>
        </div>

        <!-- 4. Lecturer & Access -->
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div class="rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] p-4">
            <div class="text-xs font-semibold text-[var(--lum-muted)]">
              {{ t('courses.lecturer') }}
            </div>
            <div
              class="mt-1.5 flex items-center gap-2.5 text-sm font-semibold text-[var(--lum-fg)]"
            >
              <ToneAvatarOrb
                v-if="course.lecturerName"
                :name="course.lecturerName"
                :avatar-file-id="course.lecturerAvatarFileId ?? null"
                tone="mint"
                size="sm"
              />
              <UIcon
                v-else
                name="i-lucide-graduation-cap"
                class="size-4 text-[var(--lum-primary)]"
              />
              <span>{{ course.lecturerName ?? t('courses.unassigned') }}</span>
            </div>
          </div>

          <div class="rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] p-4">
            <div class="text-xs font-semibold text-[var(--lum-muted)]">
              {{ t('courses.accessType') }}
            </div>
            <div class="mt-1.5 text-sm text-[var(--lum-fg)]">
              <div v-if="course.accessType === 'meeting_link'" class="flex items-center gap-2">
                <UIcon name="i-lucide-link" class="size-4 shrink-0 text-[var(--lum-primary)]" />
                <a
                  v-if="safeMeetingUrl"
                  :href="safeMeetingUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="truncate font-semibold text-[var(--lum-primary)] underline underline-offset-2"
                  >{{ safeMeetingUrl }}</a
                >
                <span v-else class="text-[var(--lum-muted)]">{{
                  tr('Meeting-Link noch offen', 'Meeting link pending')
                }}</span>
              </div>
              <div v-else class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <UIcon
                    :name="course.credentialsProvided ? 'i-lucide-check-circle' : 'i-lucide-clock'"
                    class="size-4 shrink-0"
                    :class="
                      course.credentialsProvided
                        ? 'text-[var(--lum-success)]'
                        : 'text-[var(--lum-warning)]'
                    "
                  />
                  <span class="font-medium">
                    {{
                      course.credentialsProvided
                        ? t('courses.credentialsProvided')
                        : tr(
                            'Zugangsdaten vom Unternehmen noch offen',
                            'Company credentials not yet confirmed',
                          )
                    }}
                  </span>
                </div>
                <UButton
                  v-if="isManagement || (isOwnCompanyCourse && !isUnder7DaysForCompany)"
                  size="xs"
                  variant="soft"
                  :color="course.credentialsProvided ? 'neutral' : 'success'"
                  :icon="course.credentialsProvided ? 'i-lucide-rotate-ccw' : 'i-lucide-check'"
                  class="rounded-full"
                  :loading="ui.togglingCredentials"
                  @click="handleToggleCredentials"
                >
                  {{
                    course.credentialsProvided
                      ? tr('Als offen markieren', 'Mark pending')
                      : tr('Als bereit bestätigen', 'Confirm ready')
                  }}
                </UButton>
              </div>
            </div>
          </div>
        </div>

        <!-- 5. Course Materials -->
        <CourseMaterialsSection
          :course-id="course.id"
          :active="open"
          :can-upload="isManagement || isOwnCompanyCourse || isOwnAssignedCourseForLecturer"
          @preview="openMaterialPreview"
          @navigate-overview="open = false"
        />

        <!-- Lecturer Open Job Claim Box -->
        <div
          v-if="isOpenJobForLecturer"
          class="space-y-3 rounded-2xl border border-[var(--lum-primary)]/30 bg-[var(--lum-accent)]/40 p-4"
        >
          <div
            v-if="!canBookCourses"
            class="lum-glass-panel tone-yellow flex items-start gap-2.5 rounded-xl p-3 text-xs text-[var(--lum-fg)]"
          >
            <UIcon
              name="i-lucide-shield-alert"
              class="mt-0.5 size-4 shrink-0 text-[var(--lum-warning)]"
              aria-hidden="true"
            />
            <span>{{ t('courses.bookingPendingBanner') }}</span>
          </div>

          <UCheckbox
            v-model="ui.confirmTerms"
            :disabled="!canBookCourses"
            :label="t('courses.confirmTermsCheckbox')"
          />
          <div class="flex flex-wrap items-center justify-end gap-2">
            <UButton
              class="btn-brand-gradient"
              icon="i-lucide-check-circle"
              :disabled="!canBookCourses || !ui.confirmTerms || ui.claiming"
              :loading="ui.claiming"
              @click="handleClaim"
            >
              {{ t('courses.claimButton') }}
            </UButton>
          </div>
        </div>

        <!-- Lecturer Cancel Panel -->
        <div
          v-if="isOwnAssignedCourseForLecturer"
          class="space-y-3 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] p-4"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="space-y-0.5 text-xs text-[var(--lum-muted)]">
              <p class="font-semibold text-[var(--lum-fg)]">{{ t('courses.cancelRuleHint') }}</p>
              <p class="font-mono-num">
                {{
                  tr(
                    `${daysUntilStart} Tag(e) bis Start (min. ${LECTURER_CANCEL_MIN_DAYS_BEFORE})`,
                    `${daysUntilStart} day(s) until start (min. ${LECTURER_CANCEL_MIN_DAYS_BEFORE})`,
                  )
                }}
              </p>
            </div>
            <UButton
              color="error"
              variant="soft"
              size="sm"
              icon="i-lucide-x-circle"
              :disabled="daysUntilStart < LECTURER_CANCEL_MIN_DAYS_BEFORE"
              @click="ui.cancelOpen = !ui.cancelOpen"
            >
              {{ t('courses.cancelByLecturer') }}
            </UButton>
          </div>

          <div v-if="ui.cancelOpen" class="space-y-2.5 border-t border-[var(--lum-hairline)] pt-3">
            <UFormField :label="t('courses.rejectReason')"
              ><UTextarea v-model="ui.cancelReason" :rows="2" class="w-full"
            /></UFormField>
            <div class="flex justify-end gap-2">
              <UButton color="neutral" variant="outline" size="sm" @click="ui.cancelOpen = false">{{
                t('common.cancel')
              }}</UButton>
              <UButton
                color="error"
                size="sm"
                :loading="ui.cancelling"
                @click="handleCancelByLecturer"
                >{{ t('common.confirm') }}</UButton
              >
            </div>
          </div>
        </div>

        <!-- Management / Company Reject Lecturer Panel -->
        <div
          v-if="canManageCourse && course.lecturerId && ui.rejectOpen"
          class="space-y-3 rounded-2xl border border-rose-500/30 bg-rose-500/6 p-4"
        >
          <h4 class="font-display text-sm font-bold text-[var(--lum-danger)]">
            {{ t('courses.rejectLecturer') }} — {{ course.lecturerName }}
          </h4>
          <UFormField :label="t('courses.rejectReason')"
            ><UTextarea v-model="ui.rejectReason" :rows="2" class="w-full"
          /></UFormField>
          <UCheckbox v-model="ui.rejectBlockLecturer" :label="t('courses.rejectAndBlock')" />
          <div class="flex justify-end gap-2">
            <UButton color="neutral" variant="outline" size="sm" @click="ui.rejectOpen = false">{{
              t('common.cancel')
            }}</UButton>
            <UButton color="error" size="sm" :loading="ui.rejecting" @click="handleRejectLecturer">
              {{
                ui.rejectBlockLecturer ? t('courses.rejectAndBlock') : t('courses.rejectLecturer')
              }}
            </UButton>
          </div>
        </div>

        <!-- Management / Company Inline Lecturer Rating Panel -->
        <div
          v-if="canRateCourseLecturer"
          class="space-y-3 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] p-4"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2 text-xs font-semibold text-[var(--lum-fg)]">
              <UIcon name="i-lucide-star" class="size-4 text-amber-500" />
              <span>{{ t('courses.rateCourseLecturer') }}</span>
            </div>
            <UButton
              color="primary"
              variant="soft"
              size="xs"
              :icon="ui.ratingOpen ? 'i-lucide-chevron-up' : 'i-lucide-star'"
              @click="ui.ratingOpen = !ui.ratingOpen"
            >
              {{ ui.ratingOpen ? t('common.close') : t('directory.addRating') }}
            </UButton>
          </div>

          <div v-if="ui.ratingOpen" class="space-y-3 border-t border-[var(--lum-hairline)] pt-3">
            <UFormField :label="t('directory.starsLabel')"
              ><StarRatingInput v-model="ui.ratingStars"
            /></UFormField>
            <UFormField :label="t('directory.commentLabel')" required
              ><UTextarea v-model="ui.ratingComment" :rows="2" class="w-full"
            /></UFormField>
            <div class="flex justify-end gap-2">
              <UButton color="neutral" variant="outline" size="sm" @click="ui.ratingOpen = false">{{
                t('common.cancel')
              }}</UButton>
              <UButton
                color="primary"
                size="sm"
                icon="i-lucide-star"
                :disabled="!ui.ratingComment.trim()"
                :loading="ui.savingRating"
                @click="handleSubmitCourseRating"
              >
                {{ t('directory.addRating') }}
              </UButton>
            </div>
          </div>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex w-full flex-wrap items-center justify-between gap-2">
        <div
          v-if="course && (canManageCourse || canMarkCompleted || canCreateCourseInvoice)"
          class="flex flex-wrap items-center gap-2"
        >
          <UButton
            v-if="canMarkCompleted"
            color="success"
            variant="soft"
            size="sm"
            icon="i-lucide-check-check"
            :loading="ui.completing"
            @click="handleMarkCompleted"
          >
            {{ t('courses.markCompleted') }}
          </UButton>
          <UButton
            v-if="canCreateCourseInvoice"
            :to="`/finance?invoiceCourseId=${course.id}`"
            color="primary"
            variant="soft"
            size="sm"
            icon="i-lucide-file-up"
            @click="open = false"
          >
            {{ t('courses.createCourseInvoice') }}
          </UButton>
          <template v-if="canManageCourse">
            <UButton
              v-if="!isUnder7DaysForCompany"
              color="primary"
              variant="soft"
              size="sm"
              icon="i-lucide-pencil"
              @click="emit('edit', course)"
              >{{ t('common.edit') }}</UButton
            >
            <UButton
              color="neutral"
              variant="outline"
              size="sm"
              icon="i-lucide-bookmark-plus"
              :loading="ui.savingTemplate"
              @click="handleSaveTemplate"
            >
              {{ t('courses.saveAsTemplate') }}
            </UButton>
            <UButton
              v-if="isUnder7DaysForCompany"
              color="warning"
              variant="soft"
              size="sm"
              icon="i-lucide-git-pull-request"
              @click="
                emit('requestChange', {
                  courseId: course.id,
                  lecturerId: course.lecturerId,
                  requestType: course.lecturerId ? 'remove_lecturer' : 'cancel_course',
                })
              "
            >
              {{ tr('Änderungsantrag stellen', 'Request change') }}
            </UButton>
            <UButton
              v-else-if="course.lecturerId"
              color="warning"
              variant="soft"
              size="sm"
              icon="i-lucide-ban"
              @click="ui.rejectOpen = !ui.rejectOpen"
            >
              {{ t('courses.rejectLecturer') }}
            </UButton>
            <UButton
              v-if="canDeleteCourse"
              color="error"
              variant="soft"
              size="sm"
              icon="i-lucide-trash-2"
              @click="ui.deleteConfirmOpen = true"
            >
              {{ t('common.delete') }}
            </UButton>
          </template>
        </div>
        <div v-else />
        <UButton color="neutral" variant="outline" @click="open = false">{{
          t('common.close')
        }}</UButton>
      </div>
    </template>
  </UModal>

  <ConfirmActionModal
    v-model:open="ui.deleteConfirmOpen"
    :title="t('common.confirmDeleteTitle')"
    :description="deleteConfirmDesc"
    danger
    :loading="ui.deleting"
    @confirm="handleDelete"
  />
  <FilePreviewModal v-model:open="ui.previewOpen" :file="ui.previewFile" />
</template>
