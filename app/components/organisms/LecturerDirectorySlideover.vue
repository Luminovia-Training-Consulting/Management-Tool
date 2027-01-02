<script setup lang="ts">
import { sanitizeHttpUrl } from '#shared/schemas/common'
import type { PayoutModeType, UserRole } from '#shared/schemas/common'
import { formatBytes as formatSize } from '#shared/utils/money'
import type { LecturerRatingItem } from '~/components/organisms/LecturerRatingsSection.vue'
import { formatApiError } from '~/utils/error'

export interface DirectoryCompanyOption {
  id: string
  code: string
  name: string
}
interface LecturerFile {
  id: string
  category: 'cv' | 'qualification' | 'invoice' | 'material' | 'avatar'
  label: string
  originalName: string
  mimeType: string
  sizeBytes: number
  canDelete?: boolean
}
interface LecturerBlock {
  id: string
  companyId: string
  companyName: string
  reason: string
}
interface LecturerDetail {
  id: string
  email: string
  name: string
  role?: UserRole
  isLecturer?: boolean
  canBookCourses?: boolean
  avatarFileId?: string | null
  isActive: boolean
  headline: string
  bio: string
  qualificationsText: string
  skills: string[]
  phone: string
  city: string
  website: string
  payoutMode?: PayoutModeType
  payoutValue?: number
  avgRating: number | null
  ratingCount: number
  assignedCoursesCount: number
  isBlockedByCompany?: boolean
  blockReason?: string | null
  blockedByCompanyIds?: string[]
  ratings: LecturerRatingItem[]
  files: LecturerFile[]
  blocks?: LecturerBlock[]
}

const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ lecturerId: string | null; companies: DirectoryCompanyOption[] }>()
const emit = defineEmits<{ updated: [] }>()

const { locale, t, tr } = useLocale()
const { user, isAdmin, isManagement, refreshSession } = useAuthSession()
const toast = useToast()

const detail = ref<LecturerDetail | null>(null)
const ui = reactive({
  loading: false,
  errorMsg: null as string | null,
  previewOpen: false,
  previewFile: null as LecturerFile | null,
  togglingStatus: false,
  deleteConfirmOpen: false,
  deletingAccount: false,
  deleteFileTarget: null as LecturerFile | null,
  deleteFileOpen: false,
  deletingFile: false,
  profileEditOpen: false,
  savingProfile: false,
})

const profileForm = reactive({
  name: '',
  headline: '',
  bio: '',
  qualificationsText: '',
  skillsRaw: '',
  phone: '',
  city: '',
  website: '',
})

const canToggleLockOnTarget = computed(() => {
  if (!detail.value || !isManagement.value || detail.value.id === user.value?.id) return false
  return isAdmin.value || (detail.value.role !== 'admin' && detail.value.role !== 'manager')
})
const canEditLecturerTarget = computed(() => {
  if (!detail.value || !isManagement.value) return false
  if (isAdmin.value || detail.value.id === user.value?.id) return true
  return detail.value.role !== 'admin' && detail.value.role !== 'manager'
})
const canEditPayoutAndBooking = computed(() => {
  if (!detail.value || !isManagement.value) return false
  return isAdmin.value || (detail.value.role !== 'admin' && detail.value.role !== 'manager')
})

const visibleFiles = computed(() =>
  (detail.value?.files ?? []).filter((f) => f.category !== 'avatar'),
)

const headerBadges = computed(() => {
  const d = detail.value
  if (!d) return []
  type BadgeColor = 'primary' | 'success' | 'warning' | 'error' | 'neutral'
  const items: Array<{ label: string; color: BadgeColor; icon?: string } | false> = [
    d.role === 'senior_lecturer' && {
      label: t('roles.senior_lecturer'),
      color: 'warning',
      icon: 'i-lucide-award',
    },
    Boolean(d.role && d.role !== 'lecturer' && d.role !== 'senior_lecturer') && {
      label: tr('Dual-Account (Dozent)', 'Dual Role (Lecturer)'),
      color: 'primary',
      icon: 'i-lucide-graduation-cap',
    },
    {
      label: d.canBookCourses ? t('directory.bookingActive') : t('directory.bookingLocked'),
      color: d.canBookCourses ? 'success' : 'warning',
      icon: d.canBookCourses ? 'i-lucide-calendar-check' : 'i-lucide-clock',
    },
    !d.isActive && {
      label: tr('Konto gesperrt', 'Account locked'),
      color: 'error',
      icon: 'i-lucide-lock',
    },
    d.isBlockedByCompany
      ? { label: t('directory.blockedBadge'), color: 'error', icon: 'i-lucide-ban' }
      : { label: `${d.assignedCoursesCount} ${t('finance.coursesCount')}`, color: 'neutral' },
  ]
  return items.filter((x): x is Exclude<typeof x, false> => Boolean(x))
})

const safeWebsite = computed<string | null>(() => sanitizeHttpUrl(detail.value?.website))

const contactRows = computed(() => {
  const d = detail.value
  if (!d) return []
  return [
    d.email ? { icon: 'i-lucide-mail', text: d.email, mono: false } : null,
    d.phone ? { icon: 'i-lucide-phone', text: d.phone, mono: true } : null,
    d.city ? { icon: 'i-lucide-map-pin', text: d.city, mono: false } : null,
  ].filter((r): r is { icon: string; text: string; mono: boolean } => Boolean(r))
})

const contactEditFields = computed(() => [
  { key: 'phone' as const, label: t('common.phone') },
  { key: 'city' as const, label: tr('Stadt', 'City') },
  { key: 'website' as const, label: tr('Webseite', 'Website') },
])

function syncProfileFromDetail(data: LecturerDetail) {
  Object.assign(profileForm, {
    name: data.name,
    headline: data.headline ?? '',
    bio: data.bio ?? '',
    qualificationsText: data.qualificationsText ?? '',
    skillsRaw: (data.skills ?? []).join(', '),
    phone: data.phone ?? '',
    city: data.city ?? '',
    website: data.website ?? '',
  })
}

async function fetchDetail() {
  const targetId = props.lecturerId
  if (!targetId) {
    detail.value = null
    return
  }
  ui.loading = true
  ui.errorMsg = null
  ui.profileEditOpen = false
  try {
    const res = await $fetch<LecturerDetail>(`/api/lecturers/${targetId}`)
    if (props.lecturerId !== targetId) return
    detail.value = res
    syncProfileFromDetail(res)
  } catch (err) {
    if (props.lecturerId === targetId) {
      detail.value = null
      ui.errorMsg = formatApiError(err, locale.value)
    }
  } finally {
    if (props.lecturerId === targetId) ui.loading = false
  }
}

watch(
  () => [open.value, props.lecturerId],
  ([isOpen]) => {
    if (!isOpen || detail.value?.id !== props.lecturerId) {
      detail.value = null
      ui.errorMsg = null
      ui.deleteConfirmOpen = false
      ui.deleteFileOpen = false
      ui.deleteFileTarget = null
      ui.previewOpen = false
      ui.profileEditOpen = false
    }
    if (isOpen && props.lecturerId) fetchDetail()
  },
)

async function toggleAccountStatus() {
  if (!detail.value || !canToggleLockOnTarget.value) return
  ui.togglingStatus = true
  try {
    await $fetch(`/api/users/${detail.value.id}/status`, {
      method: 'PATCH',
      body: { isActive: !detail.value.isActive },
    })
    clearGlobalSearchCache()
    toast.add({
      color: 'success',
      title: detail.value.isActive
        ? tr('Konto gesperrt.', 'Account locked.')
        : tr('Konto entsperrt.', 'Account unlocked.'),
    })
    await fetchDetail()
    emit('updated')
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    ui.togglingStatus = false
  }
}

async function confirmDeleteAccount() {
  if (!detail.value || !isAdmin.value) return
  ui.deletingAccount = true
  try {
    await $fetch(`/api/users/${detail.value.id}`, { method: 'DELETE' })
    clearGlobalSearchCache()
    toast.add({ color: 'success', title: tr('Konto gelöscht.', 'Account deleted.') })
    ui.deleteConfirmOpen = false
    open.value = false
    emit('updated')
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    ui.deletingAccount = false
  }
}

async function saveLecturerProfile() {
  if (!detail.value || !isManagement.value) return
  ui.savingProfile = true
  try {
    const skills = profileForm.skillsRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    const updated = await $fetch<LecturerDetail>(`/api/lecturers/${detail.value.id}`, {
      method: 'PUT',
      body: {
        name: profileForm.name.trim(),
        headline: profileForm.headline.trim(),
        bio: profileForm.bio.trim(),
        qualificationsText: profileForm.qualificationsText.trim(),
        skills,
        phone: profileForm.phone.trim(),
        city: profileForm.city.trim(),
        website: profileForm.website.trim(),
      },
    })
    detail.value = updated
    syncProfileFromDetail(updated)
    if (updated.id === user.value?.id) {
      await refreshSession()
    }
    clearGlobalSearchCache()
    ui.profileEditOpen = false
    toast.add({
      color: 'success',
      title: tr('Dozentenprofil aktualisiert.', 'Lecturer profile updated.'),
    })
    emit('updated')
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    ui.savingProfile = false
  }
}

function requestDeleteFile(file: LecturerFile) {
  ui.deleteFileTarget = file
  ui.deleteFileOpen = true
}

async function confirmDeleteFile() {
  if (!ui.deleteFileTarget) return
  ui.deletingFile = true
  try {
    await $fetch(`/api/files/${ui.deleteFileTarget.id}`, { method: 'DELETE' })
    clearGlobalSearchCache()
    toast.add({ color: 'success', title: t('profile.fileDeleted') })
    ui.deleteFileOpen = false
    ui.deleteFileTarget = null
    await fetchDetail()
    emit('updated')
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    ui.deletingFile = false
  }
}

function openFilePreview(file: LecturerFile) {
  ui.previewFile = file
  ui.previewOpen = true
}

async function onRatingsUpdated() {
  await fetchDetail()
  emit('updated')
}
</script>

<template>
  <USlideover
    v-model:open="open"
    :title="detail?.name ?? t('directory.tabLecturers')"
    :description="detail?.headline || detail?.email || ''"
    :ui="{ content: 'sm:max-w-xl' }"
  >
    <template #body>
      <div v-if="ui.loading" class="space-y-4">
        <div class="shimmer-bar h-20 rounded-2xl" />
        <div class="shimmer-bar h-32 rounded-2xl" />
      </div>

      <UAlert
        v-else-if="ui.errorMsg"
        color="error"
        variant="subtle"
        icon="i-lucide-alert-triangle"
        :title="ui.errorMsg"
      />

      <div v-else-if="detail" class="space-y-5">
        <div
          class="space-y-3 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] p-4"
        >
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex min-w-0 items-center gap-3">
              <ToneAvatarOrb
                :name="detail.name"
                :avatar-file-id="detail.avatarFileId ?? null"
                tone="mint"
                size="lg"
              />
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <StarRatingInput :model-value="detail.avgRating ?? 0" readonly size="sm" />
                  <span class="font-mono-num text-xs text-[var(--lum-muted)]"
                    >({{ detail.ratingCount }})</span
                  >
                </div>
                <div class="mt-1 flex flex-wrap items-center gap-1.5">
                  <UBadge
                    v-for="b in headerBadges"
                    :key="b.label"
                    :color="b.color"
                    variant="subtle"
                    size="xs"
                    :icon="b.icon"
                  >
                    {{ b.label }}
                  </UBadge>
                </div>
              </div>
            </div>

            <div v-if="isManagement" class="flex flex-wrap items-center gap-1.5">
              <UButton
                v-if="canToggleLockOnTarget"
                :color="detail.isActive ? 'warning' : 'success'"
                variant="soft"
                size="xs"
                :icon="detail.isActive ? 'i-lucide-lock' : 'i-lucide-lock-open'"
                class="rounded-full"
                :loading="ui.togglingStatus"
                @click="toggleAccountStatus"
              >
                {{ detail.isActive ? tr('Sperren', 'Lock') : tr('Entsperren', 'Unlock') }}
              </UButton>
              <UButton
                v-if="isAdmin && detail.id !== user?.id"
                color="error"
                variant="soft"
                size="xs"
                icon="i-lucide-trash-2"
                class="rounded-full"
                :aria-label="t('common.delete')"
                @click="ui.deleteConfirmOpen = true"
              />
            </div>
          </div>

          <div
            v-if="contactRows.length > 0 || safeWebsite"
            class="space-y-1.5 text-sm text-[var(--lum-fg)]"
          >
            <div v-for="row in contactRows" :key="row.icon" class="flex items-center gap-2">
              <UIcon :name="row.icon" class="size-4 text-[var(--lum-muted)]" />
              <span class="truncate" :class="row.mono ? 'font-mono-num' : ''">{{ row.text }}</span>
            </div>
            <div v-if="safeWebsite" class="flex items-center gap-2">
              <UIcon name="i-lucide-globe" class="size-4 text-[var(--lum-muted)]" />
              <a
                :href="safeWebsite"
                target="_blank"
                rel="noopener noreferrer"
                class="truncate font-medium text-[var(--lum-primary)] underline underline-offset-2"
                >{{ safeWebsite }}</a
              >
            </div>
          </div>

          <p
            v-if="detail.bio"
            class="whitespace-pre-line text-xs leading-relaxed text-[var(--lum-muted)]"
          >
            {{ detail.bio }}
          </p>

          <div
            v-if="detail.qualificationsText"
            class="border-t border-[var(--lum-hairline)] pt-2.5 text-xs"
          >
            <div class="mb-1 font-semibold text-[var(--lum-fg)]">
              {{ t('directory.qualifications') }}
            </div>
            <p class="whitespace-pre-line text-[var(--lum-muted)]">
              {{ detail.qualificationsText }}
            </p>
          </div>

          <div v-if="detail.skills.length > 0" class="flex flex-wrap gap-1.5 pt-1">
            <UBadge
              v-for="skill in detail.skills"
              :key="skill"
              color="neutral"
              variant="subtle"
              size="xs"
              >{{ skill }}</UBadge
            >
          </div>
        </div>

        <!-- Management Edit Lecturer Profile -->
        <div
          v-if="canEditLecturerTarget"
          class="space-y-3 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] p-4"
        >
          <div class="flex items-center justify-between gap-2">
            <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
              {{ tr('Dozentenprofil bearbeiten', 'Edit lecturer profile') }}
            </h3>
            <UButton
              color="primary"
              variant="soft"
              size="xs"
              :icon="ui.profileEditOpen ? 'i-lucide-chevron-up' : 'i-lucide-pencil'"
              class="rounded-full"
              @click="ui.profileEditOpen = !ui.profileEditOpen"
            >
              {{ ui.profileEditOpen ? t('common.close') : t('common.edit') }}
            </UButton>
          </div>

          <div
            v-if="ui.profileEditOpen"
            class="space-y-3 border-t border-[var(--lum-hairline)] pt-3"
          >
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <UFormField :label="t('common.name')" required>
                <UInput v-model="profileForm.name" class="w-full" />
              </UFormField>
              <UFormField :label="tr('Profiltitel', 'Headline')">
                <UInput v-model="profileForm.headline" class="w-full" />
              </UFormField>
            </div>
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <UFormField v-for="f in contactEditFields" :key="f.key" :label="f.label">
                <UInput v-model="profileForm[f.key]" class="w-full" />
              </UFormField>
            </div>
            <UFormField :label="tr('Skills (Komma-getrennt)', 'Skills (comma-separated)')">
              <UInput v-model="profileForm.skillsRaw" class="w-full" />
            </UFormField>
            <UFormField :label="tr('Qualifikationen', 'Qualifications')">
              <UTextarea v-model="profileForm.qualificationsText" :rows="2" class="w-full" />
            </UFormField>
            <UFormField :label="tr('Kurzprofil', 'Short bio')">
              <UTextarea v-model="profileForm.bio" :rows="2" class="w-full" />
            </UFormField>
            <div class="flex justify-end">
              <UButton
                color="primary"
                size="sm"
                icon="i-lucide-save"
                class="rounded-full"
                :loading="ui.savingProfile"
                :disabled="!profileForm.name.trim()"
                @click="saveLecturerProfile"
              >
                {{ t('common.save') }}
              </UButton>
            </div>
          </div>
        </div>

        <LecturerGovernancePanels
          :detail="detail"
          :companies="props.companies"
          :can-edit-payout-and-booking="canEditPayoutAndBooking"
          @refresh="fetchDetail"
          @updated="emit('updated')"
        />

        <!-- Files (excluding avatar image) -->
        <div class="space-y-2.5">
          <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
            {{ t('directory.filesHeading') }}
          </h3>
          <p v-if="visibleFiles.length === 0" class="text-xs text-[var(--lum-muted)]">
            {{ t('directory.noFiles') }}
          </p>
          <div v-else class="space-y-2">
            <div
              v-for="file in visibleFiles"
              :key="file.id"
              class="flex items-center justify-between gap-2 rounded-xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-3 py-2.5"
            >
              <div class="flex min-w-0 items-center gap-2.5">
                <UIcon
                  name="i-lucide-file-text"
                  class="size-4 shrink-0 text-[var(--lum-primary)]"
                />
                <div class="min-w-0">
                  <div class="truncate text-xs font-semibold text-[var(--lum-fg)]">
                    {{ file.label || file.originalName }}
                  </div>
                  <div class="font-mono-num text-xs text-[var(--lum-muted)]">
                    {{ file.category.toUpperCase() }} · {{ formatSize(file.sizeBytes) }}
                  </div>
                </div>
              </div>
              <div class="flex shrink-0 items-center gap-1">
                <UButton
                  color="primary"
                  variant="ghost"
                  size="xs"
                  icon="i-lucide-eye"
                  :aria-label="t('materials.preview')"
                  @click="openFilePreview(file)"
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
                  v-if="isManagement && file.canDelete !== false"
                  color="error"
                  variant="ghost"
                  size="xs"
                  icon="i-lucide-trash-2"
                  :aria-label="t('common.delete')"
                  @click="requestDeleteFile(file)"
                />
              </div>
            </div>
          </div>
        </div>

        <LecturerRatingsSection
          :lecturer-id="detail.id"
          :ratings="detail.ratings"
          @updated="onRatingsUpdated"
        />
      </div>
    </template>

    <template #footer>
      <div class="flex w-full justify-end">
        <UButton color="neutral" variant="outline" @click="open = false">{{
          t('common.close')
        }}</UButton>
      </div>
    </template>
  </USlideover>

  <FilePreviewModal v-model:open="ui.previewOpen" :file="ui.previewFile" />
  <ConfirmActionModal
    v-model:open="ui.deleteFileOpen"
    :title="t('common.confirmDeleteTitle')"
    :description="ui.deleteFileTarget?.label || ui.deleteFileTarget?.originalName || ''"
    danger
    :loading="ui.deletingFile"
    @confirm="confirmDeleteFile"
  />
  <ConfirmActionModal
    v-model:open="ui.deleteConfirmOpen"
    :title="t('common.confirmDeleteTitle')"
    :description="
      detail
        ? `${detail.name} (${detail.email}) — ${t('common.confirmDeleteDesc')}`
        : t('common.confirmDeleteDesc')
    "
    danger
    :loading="ui.deletingAccount"
    @confirm="confirmDeleteAccount"
  />
</template>
