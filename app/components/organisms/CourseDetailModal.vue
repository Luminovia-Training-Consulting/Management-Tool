<script setup lang="ts">
import {
  resolveLabelTone as sharedResolveLabelTone,
  sanitizeHttpUrl,
  type LuminoviaTone,
} from '#shared/schemas/common'
import {
  COMPANY_DELETE_MIN_DAYS_BEFORE,
  daysBetweenBerlinDates,
  formatBerlinDate,
} from '#shared/utils/dates'
import {
  formatPayoutRule,
  resolveExpectedLecturerCourseFeeCents,
  resolvePlatformSharePercent as sharedResolvePlatformSharePercent,
} from '#shared/utils/money'
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'
import { formatApiError } from '~/utils/error'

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
  cloned: [course: CourseItem]
  requestChange: [
    payload: {
      courseId: string
      lecturerId: string | null
      requestType: 'remove_lecturer' | 'cancel_course' | 'update_course'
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
  actionError: null as string | null,
  savingTemplate: false,
  deleting: false,
  deleteConfirmOpen: false,
  cancelOpen: false,
  rejectOpen: false,
  completing: false,
  deliveryNote: '',
  togglingCredentials: false,
  meetingLinkDraft: '',
  savingMeetingLink: false,
  ratingOpen: false,
})

watch(
  () => [open.value, props.course?.id, props.course?.meetingLink],
  () => {
    Object.assign(ui, {
      actionError: null,
      cancelOpen: false,
      rejectOpen: false,
      completing: false,
      deliveryNote: props.course?.deliveryNote ?? '',
      meetingLinkDraft: props.course?.meetingLink ?? '',
      ratingOpen: false,
    })
  },
)

const isOwnCompanyCourse = computed(
  () => isCompany.value && Boolean(props.course?.companyId === user.value?.companyId),
)
const isTerminalStatus = computed(
  () => props.course?.status === 'completed' || props.course?.status === 'cancelled',
)
const canManageCourse = computed(() => isManagement.value || isOwnCompanyCourse.value)
const isPostPublishLockedForCompany = computed(
  () =>
    isOwnCompanyCourse.value &&
    Boolean(props.course && props.course.status !== 'draft' && !isTerminalStatus.value),
)
const daysUntilStart = computed(() =>
  props.course ? daysBetweenBerlinDates(formatBerlinDate(), props.course.firstStartDate) : 0,
)
const isUnder7DaysForCompany = computed(
  () =>
    isPostPublishLockedForCompany.value && daysUntilStart.value < COMPANY_DELETE_MIN_DAYS_BEFORE,
)
const canCompanyRejectLecturer = computed(
  () =>
    isOwnCompanyCourse.value &&
    props.course?.status === 'assigned' &&
    Boolean(props.course.lecturerId) &&
    !props.course.archivedAt &&
    daysUntilStart.value >= COMPANY_DELETE_MIN_DAYS_BEFORE,
)
const canDeleteCourse = computed(() => {
  if (!props.course) return false
  if (isAdmin.value) return true
  if (isManager.value) return props.course.status === 'draft'
  return isOwnCompanyCourse.value && props.course.status === 'draft'
})
const canActAsLecturer = computed(() => isLecturer.value || isDualLecturer.value)
const isOpenJobForLecturer = computed(
  () =>
    canActAsLecturer.value &&
    props.course?.status === 'published' &&
    !props.course.lecturerId &&
    !props.course.archivedAt,
)
const isOwnAssignedCourseForLecturer = computed(
  () =>
    canActAsLecturer.value &&
    props.course?.lecturerId === user.value?.id &&
    props.course?.status === 'assigned' &&
    !props.course.archivedAt,
)
const isOwnLecturerCourseWithMaterials = computed(
  () =>
    canActAsLecturer.value &&
    (props.course?.lecturerId === user.value?.id ||
      Boolean(props.course?.sessions.some((s) => s.lecturerId === user.value?.id))) &&
    (props.course?.status === 'assigned' || props.course?.status === 'completed'),
)
const canMarkCompleted = computed(
  () =>
    props.course?.status === 'assigned' &&
    !props.course.archivedAt &&
    (isOwnAssignedCourseForLecturer.value || canManageCourse.value),
)
const canCreateCourseInvoice = computed(() => {
  if (!isOwnLecturerCourseWithMaterials.value || !props.course || !user.value?.id) return false
  return (resolveExpectedLecturerCourseFeeCents(props.course, user.value.id) ?? 0) > 0
})
const canRateCourseLecturer = computed(
  () =>
    canManageCourse.value &&
    !props.course?.archivedAt &&
    Boolean(props.course?.lecturerId) &&
    props.course?.lecturerId !== user.value?.id &&
    (props.course?.status === 'assigned' || props.course?.status === 'completed'),
)
const canEditAccessInline = computed(
  () =>
    !isTerminalStatus.value &&
    !props.course?.archivedAt &&
    (isManagement.value || isOwnCompanyCourse.value),
)

const deleteConfirmDesc = computed(() =>
  isCompany.value && props.course && props.course.status !== 'draft'
    ? `${t('courses.companyDeleteHint')} (${daysUntilStart.value} / ${COMPANY_DELETE_MIN_DAYS_BEFORE} ${tr('Tage', 'days')})`
    : t('common.confirmDeleteDesc'),
)

const safeMeetingUrl = computed<string | null>(() => sanitizeHttpUrl(props.course?.meetingLink))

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
    clearGlobalSearchCache()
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
      body: { deliveryNote: ui.deliveryNote.trim() },
    })
    clearGlobalSearchCache()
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

async function handleSaveMeetingLink() {
  if (!props.course) return
  ui.actionError = null
  const trimmed = ui.meetingLinkDraft.trim()
  if (trimmed && !sanitizeHttpUrl(trimmed)) {
    reportError(
      new Error(tr('Bitte eine gültige http(s)-URL eingeben.', 'Enter a valid http(s) URL.')),
    )
    return
  }
  ui.savingMeetingLink = true
  try {
    const updated = await $fetch<CourseItem>(`/api/courses/${props.course.id}`, {
      method: 'PUT',
      body: { meetingLink: trimmed || null },
    })
    toast.add({
      color: 'success',
      title: tr('Meeting-Link gespeichert.', 'Meeting link saved.'),
    })
    emit('updated', updated)
  } catch (err) {
    reportError(err)
  } finally {
    ui.savingMeetingLink = false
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
          v-if="isOpenJobForLecturer && (course.hasConflict || course.hasBlackoutConflict)"
          color="warning"
          variant="subtle"
          icon="i-lucide-alert-triangle"
          :title="
            course.hasBlackoutConflict
              ? tr('Abwesenheit / Sperrtermin erkannt', 'Blackout date conflict')
              : tr('Mögliche Terminüberschneidung erkannt', 'Potential calendar overlap')
          "
          :description="
            course.hasBlackoutConflict
              ? tr(
                  'Dieser Kurs kollidiert mit einem deiner eingetragenen Sperrtermine. Eine Übernahme wird serverseitig geprüft.',
                  'This course collides with one of your marked unavailable dates. Claiming will be blocked server-side.',
                )
              : tr(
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

        <!-- 1. Individual Sessions & Substitution -->
        <CourseSessionsAndSubstitutionPanel
          :course="course"
          :is-management="isManagement"
          :is-lecturer="canActAsLecturer"
          @updated="emit('updated', $event)"
          @error="(msg) => (ui.actionError = msg)"
        />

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
            class="surface-bento tone-blue rounded-2xl p-4"
          >
            <div class="text-xs font-semibold text-[var(--lum-muted)]">
              {{ t('courses.companyPrice') }}
            </div>
            <div class="mt-1">
              <MoneyText
                :cents="course.companyPriceCents"
                :currency="course.currency ?? 'EUR'"
                class="text-xl"
              />
            </div>
          </div>

          <div
            v-if="(isManagement || isLecturer) && typeof course.lecturerFeeCents === 'number'"
            class="surface-bento tone-mint rounded-2xl p-4"
          >
            <div class="text-xs font-semibold text-[var(--lum-muted)]">
              {{ t('courses.lecturerFee') }}
            </div>
            <div class="mt-1">
              <MoneyText
                :cents="course.lecturerFeeCents"
                :currency="course.currency ?? 'EUR'"
                class="text-xl"
              />
            </div>
            <div
              v-if="
                isManagement &&
                course.lecturerPayoutMode &&
                course.lecturerPayoutMode !== 'auto' &&
                typeof course.lecturerPayoutValue === 'number'
              "
              class="mt-1 text-xs text-[var(--lum-muted)]"
            >
              {{
                formatPayoutRule(
                  course.lecturerPayoutMode,
                  course.lecturerPayoutValue,
                  locale,
                  course.currency ?? 'EUR',
                )
              }}
            </div>
          </div>

          <div
            v-if="isManagement && typeof course.marginCents === 'number'"
            class="surface-bento tone-lilac rounded-2xl p-4"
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
            <div class="mt-1">
              <MoneyText
                :cents="course.marginCents"
                :currency="course.currency ?? 'EUR'"
                class="text-xl"
              />
            </div>
          </div>
        </div>

        <!-- Client Billing Switch, Clone, Storno & Archive (Strictly hidden from lecturers) -->
        <CourseBillingAndCompletionBar
          :course="course"
          :is-management="isManagement"
          :is-company="isOwnCompanyCourse"
          @updated="emit('updated', $event)"
          @cloned="emit('cloned', $event)"
          @error="(msg) => (ui.actionError = msg)"
        />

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
            <div class="mt-1.5 space-y-2 text-sm text-[var(--lum-fg)]">
              <template v-if="course.accessType === 'meeting_link'">
                <div class="flex items-center gap-2">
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
                <div v-if="canEditAccessInline" class="flex items-center gap-2 pt-1">
                  <UInput
                    v-model="ui.meetingLinkDraft"
                    type="url"
                    size="xs"
                    class="min-w-0 flex-1"
                    :placeholder="
                      tr('https://meet.example.com/...', 'https://meet.example.com/...')
                    "
                  />
                  <UButton
                    size="xs"
                    variant="soft"
                    color="primary"
                    icon="i-lucide-save"
                    class="shrink-0 rounded-full"
                    :loading="ui.savingMeetingLink"
                    @click="handleSaveMeetingLink"
                  >
                    {{ t('common.save') }}
                  </UButton>
                </div>
              </template>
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
                  v-if="canEditAccessInline"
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
          :can-upload="isManagement || isOwnCompanyCourse || isOwnLecturerCourseWithMaterials"
          @navigate-overview="open = false"
        />

        <!-- Lecturer Claim / 1-Click Apply + Management Applicants -->
        <CourseClaimAndApplicantsPanel
          :course="course"
          :is-open-job-for-lecturer="isOpenJobForLecturer"
          :can-book-courses="canBookCourses"
          :is-management="isManagement"
          @updated="emit('updated', $event)"
          @claimed="open = false"
          @error="(msg) => (ui.actionError = msg)"
        />

        <!-- Optional inline delivery sign-off note for 1-click completion -->
        <div
          v-if="canMarkCompleted"
          class="tone-mint surface-bento flex flex-wrap items-center gap-2 rounded-2xl p-3"
        >
          <UInput
            v-model="ui.deliveryNote"
            size="sm"
            class="min-w-48 flex-1"
            :placeholder="
              tr(
                'Optionaler Durchführungsvermerk / Übergabenotiz…',
                'Optional delivery sign-off note…',
              )
            "
          />
        </div>
        <div
          v-else-if="course.deliveryNote?.trim()"
          class="lum-subtile rounded-2xl p-3 text-xs text-[var(--lum-fg)]"
        >
          <span class="font-semibold text-[var(--lum-muted)]">
            {{ tr('Durchführungsvermerk:', 'Delivery note:') }}
          </span>
          {{ course.deliveryNote }}
        </div>

        <CourseLifecycleActionPanels
          v-model:cancel-open="ui.cancelOpen"
          v-model:reject-open="ui.rejectOpen"
          v-model:rating-open="ui.ratingOpen"
          :course="course"
          :days-until-start="daysUntilStart"
          :is-own-assigned-course-for-lecturer="isOwnAssignedCourseForLecturer"
          :can-manage-course="canManageCourse"
          :can-rate-course-lecturer="canRateCourseLecturer"
          @updated="emit('updated', $event)"
          @close-modal="open = false"
          @error="(msg) => (ui.actionError = msg)"
        />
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
              v-if="isManagement || (isOwnCompanyCourse && course.status === 'draft')"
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
              v-if="isPostPublishLockedForCompany"
              color="warning"
              variant="soft"
              size="sm"
              icon="i-lucide-git-pull-request"
              @click="
                emit('requestChange', {
                  courseId: course.id,
                  lecturerId: course.lecturerId,
                  requestType: isUnder7DaysForCompany
                    ? course.lecturerId
                      ? 'remove_lecturer'
                      : 'cancel_course'
                    : 'update_course',
                })
              "
            >
              {{ tr('Änderungsantrag stellen', 'Request change') }}
            </UButton>
            <UButton
              v-if="
                (isManagement &&
                  course.status === 'assigned' &&
                  course.lecturerId &&
                  !course.archivedAt) ||
                canCompanyRejectLecturer
              "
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
</template>
