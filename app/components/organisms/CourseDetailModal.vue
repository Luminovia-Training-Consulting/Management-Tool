<script setup lang="ts">
import {
  COMPANY_DELETE_MIN_DAYS_BEFORE,
  LECTURER_CANCEL_MIN_DAYS_BEFORE,
  daysBetweenBerlinDates,
  formatBerlinDate,
} from '#shared/utils/dates'
import { formatPayoutRule } from '#shared/utils/money'
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'
import type { PreviewableFile } from '~/components/molecules/FilePreviewModal.vue'

const open = defineModel<boolean>('open', { default: false })

const props = defineProps<{
  course: CourseItem | null
}>()

const emit = defineEmits<{
  updated: [course: CourseItem]
  deleted: [id: string]
  edit: [course: CourseItem]
  templateSaved: []
}>()

const { locale, t } = useLocale()
const { user, isAdmin, isCompany, isLecturer } = useAuthSession()
const toast = useToast()

const confirmTerms = ref(false)
const actionError = ref<string | null>(null)
const claiming = ref(false)
const savingTemplate = ref(false)
const deleting = ref(false)
const deleteConfirmOpen = ref(false)

const cancelOpen = ref(false)
const cancelReason = ref('')
const cancelling = ref(false)

const rejectOpen = ref(false)
const rejectReason = ref('')
const rejectBlockLecturer = ref(false)
const rejecting = ref(false)

const completing = ref(false)

interface CourseMaterialFile {
  id: string
  ownerUserId: string
  ownerName: string
  courseId: string | null
  courseCode: string | null
  courseTitle: string | null
  category: string
  label: string
  originalName: string
  mimeType: string
  sizeBytes: number
  canDelete: boolean
  createdAt: string
}

const ratingOpen = ref(false)
const ratingStars = ref(5)
const ratingComment = ref('')
const savingRating = ref(false)

const courseMaterials = ref<CourseMaterialFile[]>([])
const loadingMaterials = ref(false)
const materialLabel = ref('')
const materialFileObj = ref<File | null>(null)
const materialInputRef = ref<HTMLInputElement | null>(null)
const uploadingMaterial = ref(false)
const previewOpen = ref(false)
const previewFile = ref<PreviewableFile | null>(null)

async function loadCourseMaterials() {
  if (!props.course || !open.value) {
    courseMaterials.value = []
    return
  }
  loadingMaterials.value = true
  try {
    const res = await $fetch<CourseMaterialFile[]>('/api/files', {
      query: { category: 'material', sameCourseForId: props.course.id },
    })
    courseMaterials.value = Array.isArray(res) ? res : []
  } catch {
    courseMaterials.value = []
  } finally {
    loadingMaterials.value = false
  }
}

function onMaterialFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  materialFileObj.value = input.files?.[0] ?? null
}

async function uploadCourseMaterial() {
  if (!props.course || !materialFileObj.value) return
  uploadingMaterial.value = true
  try {
    const fd = new FormData()
    fd.append('file', materialFileObj.value)
    fd.append('category', 'material')
    fd.append('courseId', props.course.id)
    if (materialLabel.value.trim()) fd.append('label', materialLabel.value.trim())
    await $fetch('/api/files/upload', { method: 'POST', body: fd })
    materialLabel.value = ''
    materialFileObj.value = null
    if (materialInputRef.value) materialInputRef.value.value = ''
    toast.add({ color: 'success', title: t('materials.uploaded') })
    await loadCourseMaterials()
  } catch (err) {
    const parsed = extractErrorMessage(err)
    toast.add({ color: 'error', title: parsed.message })
  } finally {
    uploadingMaterial.value = false
  }
}

async function deleteCourseMaterial(fileId: string) {
  try {
    await $fetch(`/api/files/${fileId}`, { method: 'DELETE' })
    toast.add({ color: 'success', title: t('materials.deleted') })
    await loadCourseMaterials()
  } catch (err) {
    const parsed = extractErrorMessage(err)
    toast.add({ color: 'error', title: parsed.message })
  }
}

function openMaterialPreview(file: CourseMaterialFile) {
  previewFile.value = file
  previewOpen.value = true
}

function formatMaterialSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

watch(
  () => [open.value, props.course?.id],
  () => {
    confirmTerms.value = false
    actionError.value = null
    cancelOpen.value = false
    cancelReason.value = ''
    rejectOpen.value = false
    rejectReason.value = ''
    rejectBlockLecturer.value = false
    completing.value = false
    ratingOpen.value = false
    ratingStars.value = 5
    ratingComment.value = ''
    materialLabel.value = ''
    materialFileObj.value = null
    if (open.value && props.course?.id) {
      loadCourseMaterials()
    } else {
      courseMaterials.value = []
    }
  },
)

const isOwnCompanyCourse = computed(
  () =>
    isCompany.value && Boolean(props.course && props.course.companyId === user.value?.companyId),
)

const canManageCourse = computed(() => isAdmin.value || isOwnCompanyCourse.value)

const isOpenJobForLecturer = computed(
  () =>
    isLecturer.value &&
    Boolean(props.course && props.course.status === 'published' && !props.course.lecturerId),
)

const isOwnAssignedCourseForLecturer = computed(
  () =>
    isLecturer.value &&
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
    isLecturer.value &&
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

const daysUntilStart = computed(() => {
  if (!props.course) return 0
  return daysBetweenBerlinDates(formatBerlinDate(), props.course.firstStartDate)
})

const safeMeetingUrl = computed<string | null>(() => {
  const raw = props.course?.meetingLink?.trim()
  if (!raw) return null
  try {
    const parsed = new URL(raw)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString()
    }
    return null
  } catch {
    return null
  }
})

function extractErrorMessage(err: unknown): { status?: number; code?: string; message: string } {
  const e = err as {
    statusCode?: number
    data?: {
      statusCode?: number
      code?: string
      statusMessage?: string
      message?: string
      data?: { code?: string }
    }
    statusMessage?: string
    message?: string
  }
  const status = e?.statusCode ?? e?.data?.statusCode
  const code = e?.data?.code ?? e?.data?.data?.code
  const message =
    e?.data?.message ?? e?.data?.statusMessage ?? e?.statusMessage ?? e?.message ?? 'Request failed'
  return { status, code, message }
}

async function handleClaim() {
  if (!props.course || !confirmTerms.value) return
  actionError.value = null
  claiming.value = true
  try {
    const updated = await $fetch<CourseItem>(`/api/courses/${props.course.id}/claim`, {
      method: 'POST',
      body: { confirmTerms: true },
    })
    toast.add({
      color: 'success',
      title: t('courses.claimSuccess'),
    })
    emit('updated', updated)
    open.value = false
  } catch (err) {
    const parsed = extractErrorMessage(err)
    const isOverlap = parsed.status === 409 && parsed.code === 'CALENDAR_OVERLAP'
    actionError.value = isOverlap
      ? locale.value === 'en'
        ? `Calendar overlap detected: ${parsed.message}`
        : `Terminüberschneidung erkannt: ${parsed.message}`
      : parsed.message
    toast.add({
      color: 'error',
      title: isOverlap
        ? locale.value === 'en'
          ? 'Calendar overlap'
          : 'Terminüberschneidung'
        : locale.value === 'en'
          ? 'Could not claim course'
          : 'Kurs konnte nicht übernommen werden',
      description: actionError.value,
    })
  } finally {
    claiming.value = false
  }
}

async function handleCancelByLecturer() {
  if (!props.course) return
  actionError.value = null
  cancelling.value = true
  try {
    const updated = await $fetch<CourseItem>(`/api/courses/${props.course.id}/cancel`, {
      method: 'POST',
      body: { reason: cancelReason.value.trim() },
    })
    toast.add({
      color: 'success',
      title:
        locale.value === 'en'
          ? 'Course cancelled and returned to the Job Board.'
          : 'Kurs wurde abgesagt und wieder in der Stellenbörse veröffentlicht.',
    })
    emit('updated', updated)
    open.value = false
  } catch (err) {
    const parsed = extractErrorMessage(err)
    actionError.value = parsed.message
    toast.add({ color: 'error', title: parsed.message })
  } finally {
    cancelling.value = false
  }
}

async function handleRejectLecturer() {
  if (!props.course) return
  actionError.value = null
  rejecting.value = true
  try {
    const updated = await $fetch<CourseItem>(`/api/courses/${props.course.id}/reject-lecturer`, {
      method: 'POST',
      body: {
        reason: rejectReason.value.trim(),
        blockLecturer: rejectBlockLecturer.value,
      },
    })
    toast.add({
      color: 'success',
      title: rejectBlockLecturer.value
        ? locale.value === 'en'
          ? 'Lecturer rejected and blocked for this company.'
          : 'Dozent abgelehnt und für dieses Unternehmen gesperrt.'
        : locale.value === 'en'
          ? 'Lecturer removed from course.'
          : 'Dozent wurde vom Kurs entfernt.',
    })
    emit('updated', updated)
    rejectOpen.value = false
  } catch (err) {
    const parsed = extractErrorMessage(err)
    actionError.value = parsed.message
    toast.add({ color: 'error', title: parsed.message })
  } finally {
    rejecting.value = false
  }
}

async function handleSaveTemplate() {
  if (!props.course) return
  actionError.value = null
  savingTemplate.value = true
  try {
    await $fetch(`/api/courses/${props.course.id}/save-template`, {
      method: 'POST',
    })
    toast.add({
      color: 'success',
      title: t('courses.savedAsTemplate'),
    })
    emit('templateSaved')
  } catch (err) {
    const parsed = extractErrorMessage(err)
    actionError.value = parsed.message
    toast.add({ color: 'error', title: parsed.message })
  } finally {
    savingTemplate.value = false
  }
}

async function handleDelete() {
  if (!props.course) return
  actionError.value = null
  deleting.value = true
  try {
    await $fetch(`/api/courses/${props.course.id}`, {
      method: 'DELETE',
    })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Course deleted.' : 'Kurs gelöscht.',
    })
    deleteConfirmOpen.value = false
    open.value = false
    emit('deleted', props.course.id)
  } catch (err) {
    const parsed = extractErrorMessage(err)
    deleteConfirmOpen.value = false
    actionError.value = parsed.message
    toast.add({ color: 'error', title: parsed.message })
  } finally {
    deleting.value = false
  }
}

async function handleMarkCompleted() {
  if (!props.course) return
  actionError.value = null
  completing.value = true
  try {
    const updated = await $fetch<CourseItem>(`/api/courses/${props.course.id}/complete`, {
      method: 'POST',
    })
    toast.add({
      color: 'success',
      title: t('courses.completedSuccess'),
    })
    emit('updated', updated)
    open.value = false
  } catch (err) {
    const parsed = extractErrorMessage(err)
    actionError.value = parsed.message
    toast.add({ color: 'error', title: parsed.message })
  } finally {
    completing.value = false
  }
}

async function handleSubmitCourseRating() {
  if (!props.course?.lecturerId || !ratingComment.value.trim()) return
  actionError.value = null
  savingRating.value = true
  try {
    await $fetch('/api/ratings', {
      method: 'POST',
      body: {
        lecturerId: props.course.lecturerId,
        courseId: props.course.id,
        stars: ratingStars.value,
        comment: ratingComment.value.trim(),
      },
    })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Rating saved.' : 'Bewertung gespeichert.',
    })
    ratingStars.value = 5
    ratingComment.value = ''
    ratingOpen.value = false
  } catch (err) {
    const parsed = extractErrorMessage(err)
    actionError.value = parsed.message
    toast.add({ color: 'error', title: parsed.message })
  } finally {
    savingRating.value = false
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
          v-if="actionError"
          color="error"
          variant="subtle"
          icon="i-lucide-alert-triangle"
          :title="actionError"
        />

        <UAlert
          v-if="isOpenJobForLecturer && course.hasConflict"
          color="warning"
          variant="subtle"
          icon="i-lucide-alert-triangle"
          :title="
            locale === 'en' ? 'Potential calendar overlap' : 'Mögliche Terminüberschneidung erkannt'
          "
          :description="
            locale === 'en'
              ? 'This course overlaps with one of your assigned courses. Claiming will be blocked server-side.'
              : 'Dieser Kurs überschneidet sich mit einem deiner zugewiesenen Kurse. Eine Übernahme wird serverseitig geprüft.'
          "
        />

        <!-- Metadata Pills -->
        <div class="flex flex-wrap items-center gap-2">
          <CompanyToneBadge
            :name="course.companyName"
            :code="course.companyCode"
            :tone="course.companyTone"
          />
          <CourseStatusBadge :status="course.status" />
          <CourseStatusBadge :status="course.timeline" />
          <UBadge
            v-if="course.requiresExam"
            color="warning"
            variant="subtle"
            size="sm"
            icon="i-lucide-clipboard-check"
          >
            {{ t('courses.examRequired') }}
          </UBadge>
          <UBadge
            v-if="course.requiresCertification"
            color="primary"
            variant="subtle"
            size="sm"
            icon="i-lucide-award"
          >
            {{ t('courses.certRequired') }}
          </UBadge>
          <UBadge
            v-if="course.reminderSentAt"
            color="info"
            variant="subtle"
            size="sm"
            icon="i-lucide-mail"
          >
            {{ t('courses.reminderSent') }}
          </UBadge>
        </div>

        <!-- Description -->
        <div
          class="rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] p-4"
        >
          <p class="whitespace-pre-line text-sm leading-relaxed text-[var(--lum-fg)]">
            {{ course.description }}
          </p>
        </div>

        <!-- Assigned Lecturer & Access -->
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div class="rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] p-4">
            <div class="text-xs font-semibold text-[var(--lum-muted)]">
              {{ t('courses.lecturer') }}
            </div>
            <div class="mt-1 flex items-center gap-2 text-sm font-semibold text-[var(--lum-fg)]">
              <UIcon name="i-lucide-graduation-cap" class="size-4 text-[var(--lum-primary)]" />
              <span>{{ course.lecturerName ?? t('courses.unassigned') }}</span>
            </div>
          </div>

          <div class="rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] p-4">
            <div class="text-xs font-semibold text-[var(--lum-muted)]">
              {{ t('courses.accessType') }}
            </div>
            <div class="mt-1 text-sm text-[var(--lum-fg)]">
              <div v-if="course.accessType === 'meeting_link'" class="flex items-center gap-2">
                <UIcon name="i-lucide-link" class="size-4 shrink-0 text-[var(--lum-primary)]" />
                <a
                  v-if="safeMeetingUrl"
                  :href="safeMeetingUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="truncate font-semibold text-[var(--lum-primary)] underline underline-offset-2"
                >
                  {{ safeMeetingUrl }}
                </a>
                <span v-else class="text-[var(--lum-muted)]">
                  {{ locale === 'en' ? 'Meeting link pending' : 'Meeting-Link noch offen' }}
                </span>
              </div>
              <div v-else class="flex items-center gap-2">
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
                      : locale === 'en'
                        ? 'Company credentials not yet confirmed'
                        : 'Zugangsdaten vom Unternehmen noch offen'
                  }}
                </span>
              </div>
            </div>
          </div>
        </div>

        <!-- Individual Sessions -->
        <div class="space-y-2">
          <div class="flex items-center justify-between">
            <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
              {{ t('courses.sessions') }}
            </h3>
            <span class="font-mono-num text-xs font-semibold text-[var(--lum-muted)]">
              {{ t('courses.daysCount', { count: course.totalDays }) }}
            </span>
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
                >
                  {{ session.label }}
                </span>
              </div>
              <span class="font-mono-num text-xs text-[var(--lum-muted)]">
                {{ session.startTime }} – {{ session.endTime }}
              </span>
            </div>
          </div>
        </div>

        <!-- Shared Course Scripts & Materials -->
        <div
          class="space-y-3 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] p-4"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2 text-xs font-bold text-[var(--lum-fg)]">
              <UIcon name="i-lucide-folder-open" class="size-4 text-[var(--lum-primary)]" />
              <span>{{ t('materials.title') }}</span>
              <span class="font-mono-num text-[var(--lum-muted)]">
                ({{ courseMaterials.length }})
              </span>
            </div>
            <NuxtLink
              to="/materials"
              class="text-[11px] font-semibold text-[var(--lum-primary)] hover:underline"
              @click="open = false"
            >
              {{ locale === 'en' ? 'Open overview' : 'Zur Übersicht' }}
            </NuxtLink>
          </div>

          <div
            v-if="isAdmin || isOwnCompanyCourse || isOwnAssignedCourseForLecturer"
            class="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto]"
          >
            <UInput
              v-model="materialLabel"
              size="sm"
              :placeholder="t('materials.labelLabel')"
              class="w-full"
            />
            <input
              ref="materialInputRef"
              type="file"
              accept=".pdf,.doc,.docx,.pptx,.xlsx,.md,.txt,.csv,.zip,.png,.jpg,.jpeg,.webp"
              :aria-label="t('common.upload')"
              class="block w-full rounded-xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-2 py-1.5 text-xs text-[var(--lum-fg)]"
              @change="onMaterialFileChange"
            />
            <UButton
              color="primary"
              variant="soft"
              size="sm"
              icon="i-lucide-upload"
              :disabled="!materialFileObj"
              :loading="uploadingMaterial"
              @click="uploadCourseMaterial"
            >
              {{ t('common.upload') }}
            </UButton>
          </div>

          <div v-if="loadingMaterials" class="shimmer-bar h-10 rounded-xl" />
          <p v-else-if="courseMaterials.length === 0" class="text-xs text-[var(--lum-muted)]">
            {{ t('materials.noMaterials') }}
          </p>
          <div v-else class="space-y-2">
            <div
              v-for="file in courseMaterials"
              :key="file.id"
              class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-3 py-2"
            >
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="truncate text-xs font-semibold text-[var(--lum-fg)]">
                    {{ file.label || file.originalName }}
                  </span>
                  <UBadge
                    v-if="file.courseId && file.courseId !== course.id"
                    color="info"
                    variant="subtle"
                    size="xs"
                    class="rounded-full"
                  >
                    {{ t('materials.sharedFromSameCourse') }}
                  </UBadge>
                </div>
                <div class="font-mono-num text-[11px] text-[var(--lum-muted)]">
                  {{ file.ownerName }} · {{ formatMaterialSize(file.sizeBytes) }}
                </div>
              </div>
              <div class="flex shrink-0 items-center gap-1">
                <UButton
                  color="primary"
                  variant="ghost"
                  size="xs"
                  icon="i-lucide-eye"
                  :aria-label="t('materials.preview')"
                  @click="openMaterialPreview(file)"
                />
                <UButton
                  :to="`/api/files/${file.id}`"
                  external
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  icon="i-lucide-download"
                  :aria-label="t('common.download')"
                />
                <UButton
                  v-if="file.canDelete"
                  color="error"
                  variant="ghost"
                  size="xs"
                  icon="i-lucide-trash-2"
                  :aria-label="t('common.delete')"
                  @click="deleteCourseMaterial(file.id)"
                />
              </div>
            </div>
          </div>
        </div>

        <!-- Role-safe financial cards -->
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div
            v-if="(isAdmin || isCompany) && typeof course.companyPriceCents === 'number'"
            class="surface-tile tone-blue rounded-2xl p-4"
          >
            <div class="text-xs font-semibold text-[var(--lum-muted)]">
              {{ t('courses.companyPrice') }}
            </div>
            <div class="mt-1">
              <MoneyText :cents="course.companyPriceCents" class="text-xl" />
            </div>
          </div>

          <div
            v-if="(isAdmin || isLecturer) && typeof course.lecturerFeeCents === 'number'"
            class="surface-tile tone-mint rounded-2xl p-4"
          >
            <div class="text-xs font-semibold text-[var(--lum-muted)]">
              {{ t('courses.lecturerFee') }}
            </div>
            <div class="mt-1">
              <MoneyText :cents="course.lecturerFeeCents" class="text-xl" />
            </div>
            <div
              v-if="
                isAdmin &&
                course.lecturerPayoutMode &&
                course.lecturerPayoutMode !== 'auto' &&
                typeof course.lecturerPayoutValue === 'number'
              "
              class="mt-1 text-[11px] text-[var(--lum-muted)]"
            >
              {{ formatPayoutRule(course.lecturerPayoutMode, course.lecturerPayoutValue, locale) }}
            </div>
          </div>

          <div
            v-if="isAdmin && typeof course.marginCents === 'number'"
            class="surface-tile tone-lilac rounded-2xl p-4"
          >
            <div class="text-xs font-semibold text-[var(--lum-muted)]">
              {{ t('courses.margin') }}
            </div>
            <div class="mt-1">
              <MoneyText :cents="course.marginCents" class="text-xl" />
            </div>
          </div>
        </div>

        <!-- Admin-only internal notes -->
        <div
          v-if="isAdmin && typeof course.internalNotes === 'string' && course.internalNotes.trim()"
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

        <!-- Lecturer Open Job Claim Box -->
        <div
          v-if="isOpenJobForLecturer"
          class="space-y-3 rounded-2xl border border-[var(--lum-primary)]/30 bg-[var(--lum-accent)]/40 p-4"
        >
          <UCheckbox v-model="confirmTerms" :label="t('courses.confirmTermsCheckbox')" />
          <div class="flex flex-wrap items-center justify-end gap-2">
            <UButton
              class="btn-brand-gradient"
              icon="i-lucide-check-circle"
              :disabled="!confirmTerms || claiming"
              :loading="claiming"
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
                  locale === 'en'
                    ? `${daysUntilStart} day(s) until start (min. ${LECTURER_CANCEL_MIN_DAYS_BEFORE})`
                    : `${daysUntilStart} Tag(e) bis Start (min. ${LECTURER_CANCEL_MIN_DAYS_BEFORE})`
                }}
              </p>
            </div>
            <UButton
              color="error"
              variant="soft"
              size="sm"
              icon="i-lucide-x-circle"
              :disabled="daysUntilStart < LECTURER_CANCEL_MIN_DAYS_BEFORE"
              @click="cancelOpen = !cancelOpen"
            >
              {{ t('courses.cancelByLecturer') }}
            </UButton>
          </div>

          <div v-if="cancelOpen" class="space-y-2.5 border-t border-[var(--lum-hairline)] pt-3">
            <UFormField :label="t('courses.rejectReason')">
              <UTextarea
                v-model="cancelReason"
                :rows="2"
                class="w-full"
                :placeholder="locale === 'en' ? 'Optional reason…' : 'Optionale Begründung…'"
              />
            </UFormField>
            <div class="flex justify-end gap-2">
              <UButton color="neutral" variant="outline" size="sm" @click="cancelOpen = false">
                {{ t('common.cancel') }}
              </UButton>
              <UButton
                color="error"
                size="sm"
                :loading="cancelling"
                @click="handleCancelByLecturer"
              >
                {{ t('common.confirm') }}
              </UButton>
            </div>
          </div>
        </div>

        <!-- Admin / Company Reject Lecturer Panel -->
        <div
          v-if="canManageCourse && course.lecturerId && rejectOpen"
          class="space-y-3 rounded-2xl border border-rose-500/30 bg-rose-500/6 p-4"
        >
          <h4 class="font-display text-sm font-bold text-[var(--lum-danger)]">
            {{ t('courses.rejectLecturer') }} — {{ course.lecturerName }}
          </h4>
          <UFormField :label="t('courses.rejectReason')">
            <UTextarea
              v-model="rejectReason"
              :rows="2"
              class="w-full"
              :placeholder="
                locale === 'en'
                  ? 'Reason for removing the lecturer…'
                  : 'Begründung für die Ablehnung…'
              "
            />
          </UFormField>
          <UCheckbox v-model="rejectBlockLecturer" :label="t('courses.rejectAndBlock')" />
          <div class="flex justify-end gap-2">
            <UButton color="neutral" variant="outline" size="sm" @click="rejectOpen = false">
              {{ t('common.cancel') }}
            </UButton>
            <UButton color="error" size="sm" :loading="rejecting" @click="handleRejectLecturer">
              {{ rejectBlockLecturer ? t('courses.rejectAndBlock') : t('courses.rejectLecturer') }}
            </UButton>
          </div>
        </div>

        <!-- Admin / Company Inline Lecturer Rating Panel -->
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
              :icon="ratingOpen ? 'i-lucide-chevron-up' : 'i-lucide-star'"
              @click="ratingOpen = !ratingOpen"
            >
              {{ ratingOpen ? t('common.close') : t('directory.addRating') }}
            </UButton>
          </div>

          <div v-if="ratingOpen" class="space-y-3 border-t border-[var(--lum-hairline)] pt-3">
            <UFormField :label="t('directory.starsLabel')">
              <StarRatingInput v-model="ratingStars" />
            </UFormField>
            <UFormField :label="t('directory.commentLabel')" required>
              <UTextarea
                v-model="ratingComment"
                :rows="2"
                class="w-full"
                :placeholder="
                  locale === 'en'
                    ? 'Feedback on teaching quality, punctuality, and organization…'
                    : 'Feedback zu Unterrichtsqualität, Zuverlässigkeit und Organisation…'
                "
              />
            </UFormField>
            <div class="flex justify-end gap-2">
              <UButton color="neutral" variant="outline" size="sm" @click="ratingOpen = false">
                {{ t('common.cancel') }}
              </UButton>
              <UButton
                color="primary"
                size="sm"
                icon="i-lucide-star"
                :disabled="!ratingComment.trim()"
                :loading="savingRating"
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
            :loading="completing"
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
              color="primary"
              variant="soft"
              size="sm"
              icon="i-lucide-pencil"
              @click="emit('edit', course)"
            >
              {{ t('common.edit') }}
            </UButton>
            <UButton
              color="neutral"
              variant="outline"
              size="sm"
              icon="i-lucide-bookmark-plus"
              :loading="savingTemplate"
              @click="handleSaveTemplate"
            >
              {{ t('courses.saveAsTemplate') }}
            </UButton>
            <UButton
              v-if="course.lecturerId"
              color="warning"
              variant="soft"
              size="sm"
              icon="i-lucide-ban"
              @click="rejectOpen = !rejectOpen"
            >
              {{ t('courses.rejectLecturer') }}
            </UButton>
            <UButton
              color="error"
              variant="soft"
              size="sm"
              icon="i-lucide-trash-2"
              @click="deleteConfirmOpen = true"
            >
              {{ t('common.delete') }}
            </UButton>
          </template>
        </div>
        <div v-else />

        <UButton color="neutral" variant="outline" @click="open = false">
          {{ t('common.close') }}
        </UButton>
      </div>
    </template>
  </UModal>

  <ConfirmActionModal
    v-model:open="deleteConfirmOpen"
    :title="t('common.confirmDeleteTitle')"
    :description="
      isCompany && course && course.status !== 'draft'
        ? `${t('courses.companyDeleteHint')} (${daysUntilStart} / ${COMPANY_DELETE_MIN_DAYS_BEFORE} ${locale === 'en' ? 'days' : 'Tage'})`
        : t('common.confirmDeleteDesc')
    "
    danger
    :loading="deleting"
    @confirm="handleDelete"
  />

  <FilePreviewModal v-model:open="previewOpen" :file="previewFile" />
</template>
