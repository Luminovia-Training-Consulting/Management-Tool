<script setup lang="ts">
import type {
  AccessType,
  CoursePayoutMode,
  CourseStatus,
  LuminoviaTone,
} from '#shared/schemas/common'

export interface CourseSessionItem {
  id: string
  courseId: string
  startDate: string
  endDate: string
  startTime: string
  endTime: string
  label: string
  sortOrder: number
}

export interface CourseItem {
  id: string
  courseCode: string
  companyId: string
  companyName: string
  companyCode: string
  companyTone: LuminoviaTone
  lecturerId: string | null
  lecturerName: string | null
  templateId: string | null
  title: string
  description: string
  status: CourseStatus
  requiresExam: boolean
  requiresCertification: boolean
  accessType: AccessType
  credentialsProvided: boolean
  meetingLink: string | null
  firstStartDate: string
  lastEndDate: string
  totalDays: number
  termsConfirmedAt: string | null
  reminderSentAt: string | null
  timeline: 'current' | 'upcoming' | 'past'
  sessions: CourseSessionItem[]
  createdAt: string
  updatedAt: string
  companyPriceCents?: number
  lecturerPayoutMode?: CoursePayoutMode
  lecturerPayoutValue?: number | null
  lecturerFeeCents?: number
  marginCents?: number
  internalNotes?: string
  isOpenJob?: boolean
  hasConflict?: boolean
}

const props = withDefaults(
  defineProps<{
    courses: CourseItem[]
    loading?: boolean
    emptyTitle?: string
    emptyDescription?: string
    showClaimHint?: boolean
  }>(),
  {
    loading: false,
    emptyTitle: undefined,
    emptyDescription: undefined,
    showClaimHint: false,
  },
)

const emit = defineEmits<{
  select: [course: CourseItem]
}>()

const { locale, t } = useLocale()
const { isAdmin, isCompany, isLecturer } = useAuthSession()

function formatDateRange(start: string, end: string): string {
  if (!start) return ''
  return start === end ? start : `${start} – ${end}`
}
</script>

<template>
  <div v-if="loading" class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
    <div v-for="i in 6" :key="i" class="lum-card space-y-4 p-5">
      <div class="flex items-center justify-between gap-2">
        <div class="shimmer-bar h-5 w-24 rounded-full" />
        <div class="shimmer-bar h-5 w-20 rounded-full" />
      </div>
      <div class="space-y-2">
        <div class="shimmer-bar h-6 w-3/4 rounded-lg" />
        <div class="shimmer-bar h-4 w-full rounded-lg" />
        <div class="shimmer-bar h-4 w-2/3 rounded-lg" />
      </div>
      <div class="shimmer-bar h-10 w-full rounded-xl" />
    </div>
  </div>

  <EmptyStateCard
    v-else-if="props.courses.length === 0"
    icon="i-lucide-book-open"
    :title="emptyTitle ?? t('courses.noCourses')"
    :description="emptyDescription ?? t('courses.noCoursesDesc')"
    tone="slate"
  >
    <template v-if="$slots.emptyAction" #action>
      <slot name="emptyAction" />
    </template>
  </EmptyStateCard>

  <div v-else class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
    <button
      v-for="course in props.courses"
      :key="course.id"
      type="button"
      :class="`tone-${course.companyTone}`"
      class="lum-card lum-card-interactive group flex h-full w-full cursor-pointer flex-col justify-between gap-4 border-t-[3px] border-t-[var(--tone)] p-5 text-left focus-visible:ring-3 focus-visible:ring-[var(--lum-primary)]/35 focus-visible:outline-none"
      @click="emit('select', course)"
    >
      <div class="w-full space-y-3">
        <!-- Header row: code + status badges -->
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="font-mono-num text-xs font-semibold text-[var(--lum-muted)]">
            {{ course.courseCode }}
          </span>
          <div class="flex flex-wrap items-center gap-1.5">
            <CourseStatusBadge :status="course.timeline" />
            <CourseStatusBadge :status="course.status" />
          </div>
        </div>

        <!-- Title & description -->
        <div class="space-y-1.5">
          <h3
            class="font-display line-clamp-2 text-base leading-snug font-bold text-[var(--lum-fg)] transition-colors group-hover:text-[var(--lum-primary)]"
          >
            {{ course.title }}
          </h3>
          <p class="line-clamp-2 text-xs leading-relaxed text-[var(--lum-muted)]">
            {{ course.description }}
          </p>
        </div>

        <!-- Company pill + conflict indicator -->
        <div class="flex flex-wrap items-center gap-2">
          <CompanyToneBadge
            :name="course.companyName"
            :code="course.companyCode"
            :tone="course.companyTone"
          />
          <UBadge
            v-if="course.hasConflict"
            color="error"
            variant="subtle"
            size="sm"
            icon="i-lucide-alert-triangle"
          >
            {{ locale === 'en' ? 'Conflict' : 'Konflikt' }}
          </UBadge>
        </div>

        <!-- Dates & meta -->
        <div
          class="space-y-1.5 rounded-xl bg-[var(--lum-surface-muted)] p-3 text-xs text-[var(--lum-fg)]"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="flex items-center gap-1.5 text-[var(--lum-muted)]">
              <UIcon name="i-lucide-calendar-days" class="size-3.5 shrink-0" aria-hidden="true" />
              <span class="font-mono-num font-medium text-[var(--lum-fg)]">
                {{ formatDateRange(course.firstStartDate, course.lastEndDate) }}
              </span>
            </span>
            <span class="font-mono-num shrink-0 font-semibold text-[var(--lum-muted)]">
              {{ t('courses.daysCount', { count: course.totalDays }) }}
            </span>
          </div>

          <div class="flex items-center justify-between gap-2">
            <span class="flex min-w-0 items-center gap-1.5 text-[var(--lum-muted)]">
              <UIcon name="i-lucide-user" class="size-3.5 shrink-0" aria-hidden="true" />
              <span class="truncate font-medium text-[var(--lum-fg)]">
                {{ course.lecturerName ?? t('courses.unassigned') }}
              </span>
            </span>
            <span class="font-mono-num shrink-0 text-[var(--lum-muted)]">
              {{ course.sessions.length }}
              {{ course.sessions.length === 1 ? 'Block' : 'Blöcke' }}
            </span>
          </div>
        </div>

        <!-- Exam / Certification / Access tags -->
        <div class="flex flex-wrap items-center gap-1.5">
          <UBadge
            v-if="course.requiresExam"
            color="warning"
            variant="subtle"
            size="xs"
            icon="i-lucide-clipboard-check"
          >
            {{ locale === 'en' ? 'Exam' : 'Klausur' }}
          </UBadge>
          <UBadge
            v-if="course.requiresCertification"
            color="primary"
            variant="subtle"
            size="xs"
            icon="i-lucide-award"
          >
            {{ locale === 'en' ? 'Certificate' : 'Zertifikat' }}
          </UBadge>
          <UBadge
            color="neutral"
            variant="subtle"
            size="xs"
            :icon="course.accessType === 'meeting_link' ? 'i-lucide-link' : 'i-lucide-key-round'"
          >
            {{
              course.accessType === 'meeting_link'
                ? t('courses.accessMeetingLink')
                : course.credentialsProvided
                  ? locale === 'en'
                    ? 'Credentials ready'
                    : 'Zugangsdaten bereit'
                  : locale === 'en'
                    ? 'Credentials pending'
                    : 'Zugangsdaten offen'
            }}
          </UBadge>
        </div>
      </div>

      <!-- Role-safe financial footer -->
      <div
        class="flex w-full flex-wrap items-end justify-between gap-3 border-t border-[var(--lum-hairline)] pt-3"
      >
        <div class="flex flex-wrap items-center gap-4">
          <div
            v-if="(isAdmin || isCompany) && typeof course.companyPriceCents === 'number'"
            class="space-y-0.5"
          >
            <div class="text-[10px] font-semibold tracking-wider text-[var(--lum-muted)] uppercase">
              {{ t('courses.companyPrice') }}
            </div>
            <MoneyText :cents="course.companyPriceCents" class="text-sm" />
          </div>

          <div
            v-if="(isAdmin || isLecturer) && typeof course.lecturerFeeCents === 'number'"
            class="space-y-0.5"
          >
            <div class="text-[10px] font-semibold tracking-wider text-[var(--lum-muted)] uppercase">
              {{ t('courses.lecturerFee') }}
            </div>
            <MoneyText :cents="course.lecturerFeeCents" class="text-sm" />
          </div>

          <div v-if="isAdmin && typeof course.marginCents === 'number'" class="space-y-0.5">
            <div class="text-[10px] font-semibold tracking-wider text-[var(--lum-muted)] uppercase">
              {{ t('courses.margin') }}
            </div>
            <MoneyText :cents="course.marginCents" class="text-sm text-[var(--lum-success)]" />
          </div>
        </div>

        <span
          class="inline-flex items-center gap-1 text-xs font-semibold text-[var(--lum-primary)]"
        >
          {{
            showClaimHint && isLecturer && course.isOpenJob
              ? locale === 'en'
                ? 'Inspect & Claim'
                : 'Prüfen & übernehmen'
              : t('common.details')
          }}
          <UIcon
            name="i-lucide-chevron-right"
            class="size-3.5 transition-transform group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </span>
      </div>
    </button>
  </div>
</template>
