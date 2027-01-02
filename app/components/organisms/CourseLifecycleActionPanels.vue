<script setup lang="ts">
import {
  LECTURER_CANCEL_MIN_DAYS_BEFORE,
  formatBerlinDate,
  isWithinFreeCancellationWindow,
} from '#shared/utils/dates'
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'
import { formatApiError } from '~/utils/error'

const cancelOpen = defineModel<boolean>('cancelOpen', { default: false })
const rejectOpen = defineModel<boolean>('rejectOpen', { default: false })
const ratingOpen = defineModel<boolean>('ratingOpen', { default: false })

const props = defineProps<{
  course: CourseItem
  daysUntilStart: number
  isOwnAssignedCourseForLecturer: boolean
  canManageCourse: boolean
  canRateCourseLecturer: boolean
}>()

const emit = defineEmits<{
  updated: [course: CourseItem]
  closeModal: []
  error: [message: string]
}>()

const { locale, t, tr } = useLocale()
const toast = useToast()

const cancelReason = ref('')
const cancelling = ref(false)
const rejectReason = ref('')
const rejectBlockLecturer = ref(false)
const rejecting = ref(false)
const ratingStars = ref(5)
const ratingComment = ref('')
const savingRating = ref(false)

const canCancelByDeadline = computed(() =>
  isWithinFreeCancellationWindow(
    props.course.firstStartDate,
    props.course.freeCancellationUntil,
    formatBerlinDate(),
    LECTURER_CANCEL_MIN_DAYS_BEFORE,
  ),
)

watch(
  () => props.course.id,
  () => {
    cancelReason.value = ''
    rejectReason.value = ''
    rejectBlockLecturer.value = false
    ratingStars.value = 5
    ratingComment.value = ''
  },
)

function reportError(err: unknown) {
  const msg = formatApiError(err, locale.value)
  emit('error', msg)
  toast.add({ color: 'error', title: msg })
}

async function handleCancelByLecturer() {
  cancelling.value = true
  try {
    const updated = await $fetch<CourseItem>(`/api/courses/${props.course.id}/cancel`, {
      method: 'POST',
      body: { reason: cancelReason.value.trim() },
    })
    clearGlobalSearchCache()
    toast.add({
      color: 'success',
      title: tr(
        'Kurs wurde abgesagt und wieder in der Stellenbörse veröffentlicht.',
        'Course cancelled and returned to the Job Board.',
      ),
    })
    emit('updated', updated)
    emit('closeModal')
  } catch (err) {
    reportError(err)
  } finally {
    cancelling.value = false
  }
}

async function handleRejectLecturer() {
  rejecting.value = true
  try {
    const updated = await $fetch<CourseItem>(`/api/courses/${props.course.id}/reject-lecturer`, {
      method: 'POST',
      body: { reason: rejectReason.value.trim(), blockLecturer: rejectBlockLecturer.value },
    })
    clearGlobalSearchCache()
    toast.add({
      color: 'success',
      title: rejectBlockLecturer.value
        ? tr(
            'Dozent abgelehnt und für dieses Unternehmen gesperrt.',
            'Lecturer rejected and blocked for this company.',
          )
        : tr('Dozent wurde vom Kurs entfernt.', 'Lecturer removed from course.'),
    })
    emit('updated', updated)
    rejectOpen.value = false
  } catch (err) {
    reportError(err)
  } finally {
    rejecting.value = false
  }
}

async function handleSubmitCourseRating() {
  if (!props.course.lecturerId || !ratingComment.value.trim()) return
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
    toast.add({ color: 'success', title: tr('Bewertung gespeichert.', 'Rating saved.') })
    ratingStars.value = 5
    ratingComment.value = ''
    ratingOpen.value = false
  } catch (err) {
    reportError(err)
  } finally {
    savingRating.value = false
  }
}
</script>

<template>
  <div class="space-y-4">
    <!-- Lecturer Cancel Panel -->
    <div
      v-if="props.isOwnAssignedCourseForLecturer"
      class="space-y-3 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] p-4"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="space-y-0.5 text-xs text-[var(--lum-muted)]">
          <p class="font-semibold text-[var(--lum-fg)]">{{ t('courses.cancelRuleHint') }}</p>
          <p class="font-mono-num">
            {{
              tr(
                `${props.daysUntilStart} Tag(e) bis Start (min. ${LECTURER_CANCEL_MIN_DAYS_BEFORE})`,
                `${props.daysUntilStart} day(s) until start (min. ${LECTURER_CANCEL_MIN_DAYS_BEFORE})`,
              )
            }}
          </p>
        </div>
        <UButton
          color="error"
          variant="soft"
          size="sm"
          icon="i-lucide-x-circle"
          :disabled="!canCancelByDeadline"
          @click="cancelOpen = !cancelOpen"
        >
          {{ t('courses.cancelByLecturer') }}
        </UButton>
      </div>

      <div v-if="cancelOpen" class="space-y-2.5 border-t border-[var(--lum-hairline)] pt-3">
        <UFormField :label="t('courses.rejectReason')">
          <UTextarea v-model="cancelReason" :rows="2" class="w-full" />
        </UFormField>
        <div class="flex justify-end gap-2">
          <UButton color="neutral" variant="outline" size="sm" @click="cancelOpen = false">
            {{ t('common.cancel') }}
          </UButton>
          <UButton color="error" size="sm" :loading="cancelling" @click="handleCancelByLecturer">
            {{ t('common.confirm') }}
          </UButton>
        </div>
      </div>
    </div>

    <!-- Management / Company Reject Lecturer Panel -->
    <div
      v-if="
        props.canManageCourse &&
        props.course.status === 'assigned' &&
        props.course.lecturerId &&
        rejectOpen
      "
      class="space-y-3 rounded-2xl border border-rose-500/30 bg-rose-500/6 p-4"
    >
      <h4 class="font-display text-sm font-bold text-[var(--lum-danger)]">
        {{ t('courses.rejectLecturer') }} — {{ props.course.lecturerName }}
      </h4>
      <UFormField :label="t('courses.rejectReason')">
        <UTextarea v-model="rejectReason" :rows="2" class="w-full" />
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

    <!-- Management / Company Inline Lecturer Rating Panel -->
    <div
      v-if="props.canRateCourseLecturer"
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
          <UTextarea v-model="ratingComment" :rows="2" class="w-full" />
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
