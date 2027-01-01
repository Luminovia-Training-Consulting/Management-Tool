<script setup lang="ts">
import {
  resolveLabelTone as sharedResolveLabelTone,
  type AccessType,
  type CancellationBillingMode,
  type ClaimMode,
  type ClientBillingStatus,
  type CoursePayoutMode,
  type CourseStatus,
  type CurrencyCode,
  type LuminoviaTone,
} from '#shared/schemas/common'
import { resolvePlatformSharePercent as sharedResolvePlatformSharePercent } from '#shared/utils/money'

export interface CourseSessionItem {
  id: string
  courseId: string
  lecturerId?: string | null
  lecturerName?: string | null
  startDate: string
  endDate: string
  startTime: string
  endTime: string
  label: string
  sortOrder: number
}

export interface CourseApplicantItem {
  lecturerId: string
  lecturerName: string
  lecturerEmail: string
  lecturerAvatarFileId: string | null
  appliedAt: string
  note: string
  status: 'pending' | 'rejected'
  skills: string[]
}

export interface CoursePayoutSplitItem {
  lecturerId: string
  lecturerName: string
  amountCents: number
  days?: number
  note?: string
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
  currency?: CurrencyCode
  claimMode?: ClaimMode
  status: CourseStatus
  requiresExam: boolean
  requiresCertification: boolean
  accessType: AccessType
  credentialsProvided: boolean
  meetingLink: string | null
  firstStartDate: string
  lastEndDate: string
  totalDays: number
  freeCancellationUntil?: string | null
  termsConfirmedAt: string | null
  reminderSentAt: string | null
  completedAt?: string | null
  archivedAt?: string | null
  timeline: 'current' | 'upcoming' | 'past'
  sessions: CourseSessionItem[]
  substituteCount?: number
  createdAt: string
  updatedAt: string
  companyPriceCents?: number
  lecturerPayoutMode?: CoursePayoutMode
  lecturerPayoutValue?: number | null
  lecturerFeeCents?: number
  marginCents?: number
  platformSharePercent?: number
  internalNotes?: string
  clientBillingStatus?: ClientBillingStatus
  clientInvoicedAt?: string | null
  clientPaidAt?: string | null
  cancellationBilling?: CancellationBillingMode
  deliveryNote?: string
  applicants?: CourseApplicantItem[]
  applicationCount?: number
  myApplicationStatus?: 'pending' | 'rejected' | null
  payoutSplits?: CoursePayoutSplitItem[]
  myPayoutSplit?: CoursePayoutSplitItem | null
  matchedSkills?: string[]
  isOpenJob?: boolean
  hasConflict?: boolean
  hasBlackoutConflict?: boolean
}

const props = withDefaults(
  defineProps<{
    courses: CourseItem[]
    loading?: boolean
    emptyTitle?: string
    emptyDescription?: string
    showClaimHint?: boolean
    selectable?: boolean
    selectedIds?: string[]
    labelTones?: Record<string, LuminoviaTone>
  }>(),
  {
    loading: false,
    emptyTitle: undefined,
    emptyDescription: undefined,
    showClaimHint: false,
    selectable: false,
    selectedIds: () => [],
    labelTones: () => ({}),
  },
)

const emit = defineEmits<{
  select: [course: CourseItem]
  'update:selectedIds': [ids: string[]]
}>()

const isSelected = (id: string) => props.selectedIds.includes(id)
function toggleSelection(id: string) {
  const next = isSelected(id)
    ? props.selectedIds.filter((item) => item !== id)
    : [...props.selectedIds, id]
  emit('update:selectedIds', next)
}

const { locale, t } = useLocale()
const { isManagement, isCompany, isLecturer, isDualLecturer } = useAuthSession()

function formatDateRange(start: string, end: string): string {
  if (!start) return ''
  return start === end ? start : `${start} – ${end}`
}

const resolveLabelTone = (label: string): LuminoviaTone =>
  sharedResolveLabelTone(label, props.labelTones)

const cardTone = (course: CourseItem): LuminoviaTone =>
  course.labels && course.labels.length > 0
    ? resolveLabelTone(course.labels[0]!)
    : resolveLabelTone(course.templateId || course.title || course.courseCode)

const formatSessionDates = (start: string, end: string): string =>
  start === end ? start : `${start}–${end}`

const sessionTooltip = (course: CourseItem): string => {
  if (!course.sessions.length) return course.title
  const lines = course.sessions.map((s) => {
    const label = s.label?.trim() ? ` · ${s.label.trim()}` : ''
    return `${formatSessionDates(s.startDate, s.endDate)} ${s.startTime}–${s.endTime}${label}`
  })
  return `${course.title}\n${lines.join('\n')}`
}

const resolvePlatformSharePercent = (course: CourseItem): number | null => {
  const pct = sharedResolvePlatformSharePercent(course)
  return pct === null ? null : Math.round(pct)
}
</script>

<template>
  <div v-if="loading" class="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3">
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

  <div v-else class="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3">
    <article
      v-for="course in props.courses"
      :key="course.id"
      :title="sessionTooltip(course)"
      :class="[
        `tone-${cardTone(course)}`,
        selectable && isSelected(course.id)
          ? 'ring-2 ring-[var(--lum-primary)] ring-offset-2 ring-offset-[var(--lum-canvas)]'
          : '',
      ]"
      class="surface-bento surface-bento-interactive group relative flex h-full w-full flex-col justify-between gap-4 overflow-hidden rounded-3xl p-5 text-left"
    >
      <div class="relative w-full space-y-3.5">
        <!-- Header row: orb + code pill + status badges (+ optional checkbox) -->
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex min-w-0 items-center gap-2">
            <ToneAvatarOrb
              :code="course.companyCode"
              :avatar-file-id="course.companyLogoFileId ?? null"
              :tone="course.companyTone"
              size="sm"
            />
            <span
              class="lum-subtile font-mono-num rounded-full px-2.5 py-0.5 text-xs font-semibold text-[var(--lum-muted)]"
            >
              {{ course.courseCode }}
            </span>
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            <CourseStatusBadge :status="course.timeline" />
            <CourseStatusBadge :status="course.status" />
            <button
              v-if="selectable"
              type="button"
              role="checkbox"
              :aria-checked="isSelected(course.id)"
              :aria-label="`${locale === 'en' ? 'Select' : 'Auswählen'}: ${course.courseCode}`"
              class="relative z-10 grid size-7 cursor-pointer place-items-center rounded-full border transition-colors focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none"
              :class="
                isSelected(course.id)
                  ? 'border-[var(--lum-primary)] bg-[var(--lum-primary)] text-[var(--lum-primary-fg)]'
                  : 'border-[var(--lum-hairline)] bg-[var(--lum-surface)] text-[var(--lum-muted)] hover:border-[var(--lum-primary)] hover:text-[var(--lum-primary)]'
              "
              @click.stop="toggleSelection(course.id)"
            >
              <UIcon
                :name="isSelected(course.id) ? 'i-lucide-check' : 'i-lucide-square'"
                class="size-3.5"
                aria-hidden="true"
              />
            </button>
          </div>
        </div>

        <!-- Title & description (stretched button preserves whole-card click + E2E button role) -->
        <div class="space-y-1.5">
          <h3
            class="font-display line-clamp-2 text-base leading-snug font-bold text-[var(--lum-fg)] transition-colors group-hover:text-[var(--lum-primary)] sm:text-lg"
          >
            <button
              type="button"
              :aria-label="`${course.courseCode} — ${course.title}`"
              class="cursor-pointer text-left after:absolute after:inset-0 focus-visible:outline-none"
              @click="emit('select', course)"
            >
              {{ course.title }}
            </button>
          </h3>
          <p class="line-clamp-2 text-sm leading-relaxed text-[var(--lum-muted)]">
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
            class="lum-glass-pill font-mono-num inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold text-[var(--lum-fg)]"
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
          <UBadge
            v-if="course.hasBlackoutConflict"
            color="warning"
            variant="subtle"
            size="sm"
            icon="i-lucide-ban"
            class="rounded-full"
          >
            {{ locale === 'en' ? 'Blackout' : 'Sperrzeit' }}
          </UBadge>
          <span
            v-if="course.claimMode === 'apply' && course.isOpenJob"
            class="lum-pill-tone tone-lilac inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold"
          >
            <UIcon name="i-lucide-send" class="size-3 shrink-0" aria-hidden="true" />
            <span>{{ locale === 'en' ? '1-Click Apply' : '1-Klick-Bewerbung' }}</span>
          </span>
          <span
            v-if="course.matchedSkills && course.matchedSkills.length > 0"
            class="lum-pill-tone tone-mint inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold"
          >
            <UIcon name="i-lucide-sparkles" class="size-3 shrink-0" aria-hidden="true" />
            <span
              >{{ course.matchedSkills.length }} Skill{{
                course.matchedSkills.length === 1 ? '' : 's'
              }}</span
            >
          </span>
          <CourseStatusBadge
            v-if="
              (isManagement || isCompany) &&
              course.status === 'cancelled' &&
              course.cancellationBilling &&
              course.cancellationBilling !== 'none'
            "
            :status="
              course.cancellationBilling === 'billable' ? 'cancelled_billable' : 'cancelled_free'
            "
          />
          <CourseStatusBadge
            v-if="
              (isManagement || isCompany) &&
              course.clientBillingStatus &&
              course.clientBillingStatus !== 'unbilled' &&
              course.status !== 'draft'
            "
            :status="course.clientBillingStatus"
          />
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
            class="lum-pill-tone inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold"
          >
            <UIcon name="i-lucide-tag" class="size-3 shrink-0" aria-hidden="true" />
            <span class="max-w-36 truncate">{{ lbl }}</span>
          </span>
        </div>

        <!-- Dual meta sub-tiles -->
        <div class="grid w-full grid-cols-1 gap-2.5 text-xs min-[400px]:grid-cols-2">
          <div class="lum-subtile flex min-w-0 flex-col justify-between gap-2 rounded-2xl p-3">
            <div class="flex items-start gap-1.5 text-[var(--lum-muted)]">
              <UIcon
                name="i-lucide-calendar-days"
                class="mt-0.5 size-3.5 shrink-0"
                aria-hidden="true"
              />
              <span
                class="font-mono-num text-xs leading-snug font-medium text-[var(--lum-fg)] sm:text-sm"
              >
                {{ formatDateRange(course.firstStartDate, course.lastEndDate) }}
              </span>
            </div>
            <span
              class="lum-pill-tone font-mono-num inline-flex w-fit items-center rounded-full px-2.5 py-0.5 text-xs font-semibold"
            >
              {{ t('courses.daysCount', { count: course.totalDays }) }}
            </span>
          </div>

          <div class="lum-subtile flex min-w-0 flex-col justify-between gap-2 rounded-2xl p-3">
            <div class="flex min-w-0 items-center gap-1.5 text-[var(--lum-muted)]">
              <UIcon name="i-lucide-user" class="size-3.5 shrink-0" aria-hidden="true" />
              <span class="truncate text-xs font-medium text-[var(--lum-fg)] sm:text-sm">
                {{ course.lecturerName ?? t('courses.unassigned') }}
              </span>
            </div>
            <div class="flex flex-wrap items-center gap-1.5">
              <span
                v-if="isManagement"
                class="inline-flex w-fit items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold"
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
                class="font-mono-num inline-flex w-fit items-center rounded-full bg-[var(--lum-surface-muted)] px-2.5 py-0.5 text-xs font-semibold text-[var(--lum-muted)]"
              >
                {{ course.sessions.length }}
                {{ course.sessions.length === 1 ? 'Block' : locale === 'en' ? 'Blocks' : 'Blöcke' }}
              </span>
            </div>
          </div>
        </div>

        <!-- Compact inline session chips (dates, times, module label) -->
        <div v-if="course.sessions.length > 0" class="flex flex-wrap items-center gap-1.5">
          <span
            v-for="s in course.sessions.slice(0, 2)"
            :key="s.id"
            class="lum-subtile font-mono-num inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium text-[var(--lum-fg)]"
          >
            <UIcon
              name="i-lucide-clock"
              class="size-3 shrink-0 text-[var(--tone)]"
              aria-hidden="true"
            />
            <span class="truncate">
              {{ formatSessionDates(s.startDate, s.endDate) }} · {{ s.startTime }}–{{ s.endTime
              }}{{ s.label?.trim() ? ` · ${s.label.trim()}` : '' }}
            </span>
          </span>
          <span
            v-if="course.sessions.length > 2"
            class="lum-pill-tone font-mono-num inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold"
          >
            +{{ course.sessions.length - 2 }}
          </span>
        </div>

        <!-- Exam / Certification / Access tags -->
        <div class="flex flex-wrap items-center gap-1.5">
          <UBadge
            v-if="course.requiresExam"
            color="warning"
            variant="subtle"
            size="sm"
            icon="i-lucide-clipboard-check"
            class="rounded-full"
          >
            {{ locale === 'en' ? 'Exam' : 'Klausur' }}
          </UBadge>
          <UBadge
            v-if="course.requiresCertification"
            color="primary"
            variant="subtle"
            size="sm"
            icon="i-lucide-award"
            class="rounded-full"
          >
            {{ locale === 'en' ? 'Certificate' : 'Zertifikat' }}
          </UBadge>
          <UBadge
            color="neutral"
            variant="subtle"
            size="sm"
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
        class="lum-subtile relative flex w-full flex-wrap items-end justify-between gap-3 rounded-2xl px-4 py-3"
      >
        <div class="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          <div
            v-if="(isManagement || isCompany) && typeof course.companyPriceCents === 'number'"
            class="space-y-0.5"
          >
            <div class="text-xs font-semibold tracking-wide text-[var(--lum-muted)] uppercase">
              {{ t('courses.companyPrice') }}
            </div>
            <MoneyText
              :cents="course.companyPriceCents"
              :currency="course.currency ?? 'EUR'"
              class="text-base font-bold"
            />
          </div>

          <div
            v-if="(isManagement || isLecturer) && typeof course.lecturerFeeCents === 'number'"
            class="space-y-0.5"
          >
            <div class="text-xs font-semibold tracking-wide text-[var(--lum-muted)] uppercase">
              {{ t('courses.lecturerFee') }}
            </div>
            <MoneyText
              :cents="course.lecturerFeeCents"
              :currency="course.currency ?? 'EUR'"
              class="text-base font-bold"
            />
          </div>

          <div v-if="isManagement && typeof course.marginCents === 'number'" class="space-y-0.5">
            <div class="text-xs font-semibold tracking-wide text-[var(--lum-muted)] uppercase">
              {{ t('courses.platformShare') }}
            </div>
            <div class="flex items-center gap-1.5">
              <MoneyText
                :cents="course.marginCents"
                :currency="course.currency ?? 'EUR'"
                class="text-base font-bold text-[var(--lum-success)]"
              />
              <span
                v-if="resolvePlatformSharePercent(course) !== null"
                class="font-mono-num rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-bold text-[var(--lum-success)]"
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
    </article>
  </div>
</template>
