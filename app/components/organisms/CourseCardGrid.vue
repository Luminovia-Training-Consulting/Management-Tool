<script setup lang="ts">
import {
  LUMINOVIA_TONES,
  type AccessType,
  type CoursePayoutMode,
  type CourseStatus,
  type LuminoviaTone,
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
  companyLogoFileId?: string | null
  lecturerId: string | null
  lecturerName: string | null
  lecturerAvatarFileId?: string | null
  templateId: string | null
  title: string
  description: string
  className?: string
  labels?: string[]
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
  platformSharePercent?: number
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
    labelTones?: Record<string, LuminoviaTone>
  }>(),
  {
    loading: false,
    emptyTitle: undefined,
    emptyDescription: undefined,
    showClaimHint: false,
    labelTones: () => ({}),
  },
)

const emit = defineEmits<{
  select: [course: CourseItem]
}>()

const { locale, t } = useLocale()
const { isManagement, isCompany, isLecturer, isDualLecturer } = useAuthSession()

function formatDateRange(start: string, end: string): string {
  if (!start) return ''
  return start === end ? start : `${start} – ${end}`
}

function resolveLabelTone(label: string): LuminoviaTone {
  const mapped = props.labelTones[label] ?? props.labelTones[label.toLowerCase()]
  if (mapped && LUMINOVIA_TONES.includes(mapped)) return mapped
  let hash = 0
  for (let i = 0; i < label.length; i += 1) {
    hash = (hash * 31 + label.charCodeAt(i)) >>> 0
  }
  return LUMINOVIA_TONES[hash % LUMINOVIA_TONES.length] ?? 'blue'
}

function resolvePlatformSharePercent(course: CourseItem): number | null {
  if (
    typeof course.platformSharePercent === 'number' &&
    Number.isFinite(course.platformSharePercent)
  ) {
    return Math.round(course.platformSharePercent)
  }
  if (
    typeof course.companyPriceCents === 'number' &&
    course.companyPriceCents > 0 &&
    typeof course.marginCents === 'number'
  ) {
    return Math.round((course.marginCents / course.companyPriceCents) * 100)
  }
  return null
}
</script>

<template>
  <div v-if="loading" class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
    <div v-for="i in 6" :key="i" class="surface-bento tone-slate space-y-4 rounded-3xl p-5">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <div class="shimmer-bar size-8 rounded-full" />
          <div class="shimmer-bar h-5 w-20 rounded-full" />
        </div>
        <div class="shimmer-bar h-5 w-20 rounded-full" />
      </div>
      <div class="space-y-2">
        <div class="shimmer-bar h-6 w-3/4 rounded-full" />
        <div class="shimmer-bar h-4 w-full rounded-full" />
        <div class="shimmer-bar h-4 w-2/3 rounded-full" />
      </div>
      <div class="grid grid-cols-2 gap-2.5">
        <div class="shimmer-bar h-16 rounded-2xl" />
        <div class="shimmer-bar h-16 rounded-2xl" />
      </div>
      <div class="shimmer-bar h-12 w-full rounded-2xl" />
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
      class="surface-bento surface-bento-interactive group relative flex h-full w-full cursor-pointer flex-col justify-between gap-4 overflow-hidden rounded-3xl p-5 text-left focus-visible:ring-3 focus-visible:ring-[var(--lum-primary)]/35 focus-visible:outline-none"
      @click="emit('select', course)"
    >
      <span
        class="pointer-events-none absolute -top-10 -right-10 size-28 rounded-full opacity-18 blur-2xl"
        style="background: var(--tone)"
        aria-hidden="true"
      />

      <div class="relative w-full space-y-3.5">
        <!-- Header row: orb + code pill + status badges -->
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex min-w-0 items-center gap-2">
            <ToneAvatarOrb
              :code="course.companyCode"
              :avatar-file-id="course.companyLogoFileId ?? null"
              :tone="course.companyTone"
              size="sm"
            />
            <span
              class="lum-subtile font-mono-num rounded-full px-2.5 py-0.5 text-[11px] font-semibold text-[var(--lum-muted)]"
            >
              {{ course.courseCode }}
            </span>
          </div>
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

        <!-- Company pill + className badge + conflict indicator -->
        <div class="flex flex-wrap items-center gap-1.5">
          <CompanyToneBadge
            :name="course.companyName"
            :code="course.companyCode"
            :tone="course.companyTone"
          />
          <span
            v-if="course.className?.trim()"
            class="lum-glass-pill font-mono-num inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold text-[var(--lum-fg)]"
          >
            <UIcon
              name="i-lucide-users"
              class="size-3 text-[var(--lum-primary)]"
              aria-hidden="true"
            />
            <span>{{ locale === 'en' ? 'Class' : 'Klasse' }}: {{ course.className.trim() }}</span>
          </span>
          <UBadge
            v-if="course.hasConflict"
            color="error"
            variant="subtle"
            size="sm"
            icon="i-lucide-alert-triangle"
            class="rounded-full"
          >
            {{ locale === 'en' ? 'Conflict' : 'Konflikt' }}
          </UBadge>
        </div>

        <!-- Topic labels micro-pills -->
        <div
          v-if="course.labels && course.labels.length > 0"
          class="flex flex-wrap items-center gap-1.5"
        >
          <span
            v-for="lbl in course.labels"
            :key="lbl"
            :class="`tone-${resolveLabelTone(lbl)}`"
            class="lum-pill-tone inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold"
          >
            <UIcon name="i-lucide-tag" class="size-2.5 shrink-0" aria-hidden="true" />
            <span class="max-w-36 truncate">{{ lbl }}</span>
          </span>
        </div>

        <!-- Dual meta sub-tiles -->
        <div class="grid w-full grid-cols-2 gap-2.5 text-xs">
          <div class="lum-subtile flex min-w-0 flex-col justify-between gap-2 rounded-2xl p-3">
            <div class="flex items-start gap-1.5 text-[var(--lum-muted)]">
              <UIcon
                name="i-lucide-calendar-days"
                class="mt-0.5 size-3.5 shrink-0"
                aria-hidden="true"
              />
              <span class="font-mono-num text-[11px] leading-snug font-medium text-[var(--lum-fg)]">
                {{ formatDateRange(course.firstStartDate, course.lastEndDate) }}
              </span>
            </div>
            <span
              class="lum-pill-tone font-mono-num inline-flex w-fit items-center rounded-full px-2 py-0.5 text-[10px] font-semibold"
            >
              {{ t('courses.daysCount', { count: course.totalDays }) }}
            </span>
          </div>

          <div class="lum-subtile flex min-w-0 flex-col justify-between gap-2 rounded-2xl p-3">
            <div class="flex min-w-0 items-center gap-1.5 text-[var(--lum-muted)]">
              <UIcon name="i-lucide-user" class="size-3.5 shrink-0" aria-hidden="true" />
              <span class="truncate text-[11px] font-medium text-[var(--lum-fg)]">
                {{ course.lecturerName ?? t('courses.unassigned') }}
              </span>
            </div>
            <div class="flex flex-wrap items-center gap-1.5">
              <span
                v-if="isManagement"
                class="inline-flex w-fit items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold"
                :class="
                  course.lecturerId
                    ? 'bg-emerald-500/14 text-[var(--lum-success)]'
                    : 'bg-amber-500/14 text-[var(--lum-warning)]'
                "
              >
                <span
                  class="size-1.5 rounded-full"
                  :class="course.lecturerId ? 'bg-[var(--lum-success)]' : 'bg-[var(--lum-warning)]'"
                  aria-hidden="true"
                />
                {{ course.lecturerId ? t('statuses.assigned') : t('statuses.open') }}
              </span>
              <span
                class="font-mono-num inline-flex w-fit items-center rounded-full bg-[var(--lum-surface-muted)] px-2 py-0.5 text-[10px] font-semibold text-[var(--lum-muted)]"
              >
                {{ course.sessions.length }}
                {{ course.sessions.length === 1 ? 'Block' : locale === 'en' ? 'Blocks' : 'Blöcke' }}
              </span>
            </div>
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
            class="rounded-full"
          >
            {{ locale === 'en' ? 'Exam' : 'Klausur' }}
          </UBadge>
          <UBadge
            v-if="course.requiresCertification"
            color="primary"
            variant="subtle"
            size="xs"
            icon="i-lucide-award"
            class="rounded-full"
          >
            {{ locale === 'en' ? 'Certificate' : 'Zertifikat' }}
          </UBadge>
          <UBadge
            color="neutral"
            variant="subtle"
            size="xs"
            :icon="course.accessType === 'meeting_link' ? 'i-lucide-link' : 'i-lucide-key-round'"
            class="rounded-full"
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

      <!-- Role-safe financial capsule -->
      <div
        class="lum-subtile relative flex w-full items-end justify-between gap-3 rounded-2xl px-3.5 py-3"
      >
        <div class="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          <div
            v-if="(isManagement || isCompany) && typeof course.companyPriceCents === 'number'"
            class="space-y-0.5"
          >
            <div class="text-[10px] font-semibold tracking-wider text-[var(--lum-muted)] uppercase">
              {{ t('courses.companyPrice') }}
            </div>
            <MoneyText :cents="course.companyPriceCents" class="text-sm" />
          </div>

          <div
            v-if="(isManagement || isLecturer) && typeof course.lecturerFeeCents === 'number'"
            class="space-y-0.5"
          >
            <div class="text-[10px] font-semibold tracking-wider text-[var(--lum-muted)] uppercase">
              {{ t('courses.lecturerFee') }}
            </div>
            <MoneyText :cents="course.lecturerFeeCents" class="text-sm" />
          </div>

          <div v-if="isManagement && typeof course.marginCents === 'number'" class="space-y-0.5">
            <div class="text-[10px] font-semibold tracking-wider text-[var(--lum-muted)] uppercase">
              {{ t('courses.platformShare') }}
            </div>
            <div class="flex items-center gap-1.5">
              <MoneyText :cents="course.marginCents" class="text-sm text-[var(--lum-success)]" />
              <span
                v-if="resolvePlatformSharePercent(course) !== null"
                class="font-mono-num rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-[var(--lum-success)]"
              >
                {{ resolvePlatformSharePercent(course) }}%
              </span>
            </div>
          </div>
        </div>

        <span
          class="lum-pill-tone inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold transition-transform group-hover:translate-x-0.5"
        >
          {{
            showClaimHint && (isLecturer || isDualLecturer) && course.isOpenJob
              ? locale === 'en'
                ? 'Inspect & Claim'
                : 'Prüfen & übernehmen'
              : t('common.details')
          }}
          <UIcon name="i-lucide-chevron-right" class="size-3.5" aria-hidden="true" />
        </span>
      </div>
    </button>
  </div>
</template>
