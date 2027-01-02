<script setup lang="ts">
import type { PayoutModeType, UserRole } from '#shared/schemas/common'
import { formatPayoutRule } from '#shared/utils/money'

export interface DirectoryLecturerCardItem {
  id: string
  name: string
  email: string
  role?: UserRole
  avatarFileId?: string | null
  headline: string
  city: string
  isActive: boolean
  canBookCourses?: boolean
  payoutMode?: PayoutModeType
  payoutValue?: number
  avgRating: number | null
  ratingCount: number
  assignedCoursesCount: number
  isBlockedByCompany?: boolean
  blockedByCompanyIds?: string[]
}

defineProps<{
  lecturers: DirectoryLecturerCardItem[]
  loading: boolean
  isManagement: boolean
}>()

const emit = defineEmits<{
  open: [lecturerId: string]
}>()

const { locale, t, tr } = useLocale()
</script>

<template>
  <div v-if="loading" class="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3">
    <div v-for="n in 6" :key="n" class="lum-card space-y-4 rounded-3xl p-5">
      <div class="shimmer-bar h-24 rounded-2xl" />
    </div>
  </div>

  <EmptyStateCard
    v-else-if="lecturers.length === 0"
    icon="i-lucide-users"
    :title="t('common.noResults')"
    tone="mint"
  />

  <div
    v-else
    role="region"
    :aria-label="t('directory.tabLecturers')"
    class="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3"
  >
    <button
      v-for="lec in lecturers"
      :key="lec.id"
      type="button"
      :class="
        lec.role === 'senior_lecturer'
          ? 'tone-yellow'
          : lec.role && lec.role !== 'lecturer'
            ? 'tone-blue'
            : lec.canBookCourses
              ? 'tone-mint'
              : 'tone-yellow'
      "
      class="surface-bento surface-bento-interactive group relative flex h-full w-full cursor-pointer flex-col justify-between gap-4 overflow-hidden rounded-3xl p-5 text-left"
      @click="emit('open', lec.id)"
    >
      <div class="relative space-y-3">
        <div class="flex items-start justify-between gap-3">
          <div class="flex min-w-0 items-center gap-3">
            <ToneAvatarOrb
              :name="lec.name"
              :avatar-file-id="lec.avatarFileId ?? null"
              :tone="lec.role === 'senior_lecturer' ? 'yellow' : 'blue'"
              size="lg"
            />
            <div class="min-w-0">
              <div
                class="font-display truncate text-base font-bold text-[var(--lum-fg)] transition-colors group-hover:text-[var(--lum-primary)]"
              >
                {{ lec.name }}
              </div>
              <div class="font-mono-num truncate text-xs text-[var(--lum-muted)]">
                {{ lec.email }}
              </div>
            </div>
          </div>
          <UBadge
            v-if="!lec.isActive"
            color="error"
            variant="subtle"
            size="sm"
            icon="i-lucide-lock"
            class="shrink-0 rounded-full"
            >{{ tr('Gesperrt', 'Locked') }}</UBadge
          >
          <UBadge
            v-else-if="lec.isBlockedByCompany || (lec.blockedByCompanyIds?.length ?? 0) > 0"
            color="error"
            variant="subtle"
            size="sm"
            icon="i-lucide-ban"
            class="shrink-0 rounded-full"
          >
            {{ t('directory.blockedBadge') }}
            <span v-if="isManagement && lec.blockedByCompanyIds"
              >({{ lec.blockedByCompanyIds.length }})</span
            >
          </UBadge>
          <UBadge v-else color="success" variant="subtle" size="sm" class="shrink-0 rounded-full">{{
            tr('Aktiv', 'Active')
          }}</UBadge>
        </div>

        <div class="flex flex-wrap items-center gap-1.5">
          <UBadge
            v-if="lec.role === 'senior_lecturer'"
            color="warning"
            variant="subtle"
            size="xs"
            icon="i-lucide-award"
            class="rounded-full"
          >
            {{ t('roles.senior_lecturer') }}
          </UBadge>
          <UBadge
            v-else-if="lec.role && lec.role !== 'lecturer'"
            color="primary"
            variant="subtle"
            size="xs"
            icon="i-lucide-graduation-cap"
            class="rounded-full"
          >
            {{ tr('Dual-Account (Dozent)', 'Dual Role (Lecturer)') }}
          </UBadge>
          <UBadge
            :color="lec.canBookCourses ? 'success' : 'warning'"
            variant="subtle"
            size="xs"
            :icon="lec.canBookCourses ? 'i-lucide-calendar-check' : 'i-lucide-clock'"
            class="rounded-full"
          >
            {{ lec.canBookCourses ? t('directory.bookingActive') : t('directory.bookingLocked') }}
          </UBadge>
        </div>

        <p class="line-clamp-2 text-xs leading-relaxed text-[var(--lum-fg)]/90">
          {{ lec.headline || '—' }}
        </p>
        <div
          v-if="lec.city"
          class="inline-flex items-center gap-1 text-xs font-medium text-[var(--lum-muted)]"
        >
          <UIcon name="i-lucide-map-pin" class="size-3.5 shrink-0" aria-hidden="true" />
          <span>{{ lec.city }}</span>
        </div>
      </div>

      <div class="relative space-y-2">
        <div
          class="lum-subtile flex flex-wrap items-center justify-between gap-2 rounded-2xl p-2.5"
        >
          <div class="text-xs font-semibold tracking-wide text-[var(--lum-muted)] uppercase">
            {{ t('directory.ratingsHeading') }}
            <span v-if="lec.ratingCount > 0" class="font-mono-num ml-1 opacity-80"
              >({{ lec.ratingCount }})</span
            >
          </div>
          <StarRatingInput :model-value="lec.avgRating ?? 0" readonly size="sm" />
        </div>

        <div class="grid gap-2" :class="isManagement ? 'grid-cols-2' : 'grid-cols-1'">
          <div class="lum-subtile rounded-2xl p-2.5">
            <div class="text-xs font-semibold tracking-wide text-[var(--lum-muted)] uppercase">
              {{ t('finance.coursesCount') }}
            </div>
            <div class="font-mono-num mt-0.5 text-sm font-bold text-[var(--lum-fg)]">
              {{ lec.assignedCoursesCount }}
            </div>
          </div>
          <div v-if="isManagement" class="lum-subtile rounded-2xl p-2.5">
            <div class="text-xs font-semibold tracking-wide text-[var(--lum-muted)] uppercase">
              {{ t('courses.payoutRule') }}
            </div>
            <div class="font-mono-num mt-0.5 truncate text-xs font-bold text-[var(--lum-fg)]">
              {{
                lec.payoutMode && typeof lec.payoutValue === 'number'
                  ? formatPayoutRule(lec.payoutMode, lec.payoutValue, locale)
                  : '—'
              }}
            </div>
          </div>
        </div>
      </div>
    </button>
  </div>
</template>
