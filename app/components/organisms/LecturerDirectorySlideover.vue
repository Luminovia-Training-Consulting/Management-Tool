<script setup lang="ts">
import { euroToCentsSchema, type LuminoviaTone, type PayoutModeType } from '#shared/schemas/common'
import { formatPayoutRule } from '#shared/utils/money'

export interface DirectoryCompanyOption {
  id: string
  code: string
  name: string
  labelTone: LuminoviaTone
}

interface LecturerRating {
  id: string
  companyId: string | null
  courseId: string | null
  authorName: string
  stars: number
  comment: string
  createdAt: string
}

interface LecturerFile {
  id: string
  category: 'cv' | 'qualification' | 'invoice' | 'material' | 'avatar'
  label: string
  originalName: string
  mimeType: string
  sizeBytes: number
  courseId: string | null
  canDelete?: boolean
  createdAt: string
}

interface LecturerBlock {
  id: string
  companyId: string
  companyName: string
  lecturerId: string
  reason: string
  createdAt: string
}

interface LecturerDetail {
  id: string
  email: string
  name: string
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
  ratings: LecturerRating[]
  files: LecturerFile[]
  blocks?: LecturerBlock[]
}

const open = defineModel<boolean>('open', { default: false })

const props = defineProps<{
  lecturerId: string | null
  companies: DirectoryCompanyOption[]
}>()

const emit = defineEmits<{
  updated: []
}>()

const { locale, t } = useLocale()
const { user, isAdmin, isCompany } = useAuthSession()
const toast = useToast()

const detail = ref<LecturerDetail | null>(null)
const loading = ref(false)
const errorMsg = ref<string | null>(null)
const previewOpen = ref(false)
const previewFile = ref<LecturerFile | null>(null)
const togglingStatus = ref(false)
const deleteConfirmOpen = ref(false)
const deletingAccount = ref(false)

// Admin payout editor
const payoutMode = ref<PayoutModeType>('percent')
const payoutRaw = ref('50')
const savingPayout = ref(false)

// Admin profile editor
const profileEditOpen = ref(false)
const savingProfile = ref(false)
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

// Rating form
const ratingStars = ref(5)
const ratingComment = ref('')
const savingRating = ref(false)

// Block form
const blockCompanyId = ref<string>('')
const blockReason = ref('')
const savingBlock = ref(false)

async function toggleAccountStatus() {
  if (!detail.value || !isAdmin.value) return
  togglingStatus.value = true
  try {
    await $fetch(`/api/users/${detail.value.id}/status`, {
      method: 'PATCH',
      body: { isActive: !detail.value.isActive },
    })
    toast.add({
      color: 'success',
      title: detail.value.isActive
        ? locale.value === 'en'
          ? 'Account locked.'
          : 'Konto gesperrt.'
        : locale.value === 'en'
          ? 'Account unlocked.'
          : 'Konto entsperrt.',
    })
    await fetchDetail()
    emit('updated')
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Update failed' })
  } finally {
    togglingStatus.value = false
  }
}

async function confirmDeleteAccount() {
  if (!detail.value || !isAdmin.value) return
  deletingAccount.value = true
  try {
    await $fetch(`/api/users/${detail.value.id}`, { method: 'DELETE' })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Account deleted.' : 'Konto gelöscht.',
    })
    deleteConfirmOpen.value = false
    open.value = false
    emit('updated')
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Delete failed' })
  } finally {
    deletingAccount.value = false
  }
}

function openFilePreview(file: LecturerFile) {
  previewFile.value = file
  previewOpen.value = true
}

const safeWebsite = computed<string | null>(() => {
  const raw = detail.value?.website?.trim()
  if (!raw) return null
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null
  } catch {
    return null
  }
})

const payoutModeItems = computed(() => [
  { label: t('courses.payoutPercent'), value: 'percent' },
  { label: t('courses.payoutFixed'), value: 'fixed' },
  { label: t('courses.payoutDaily'), value: 'daily' },
])

const unblockedCompanies = computed(() => {
  const blockedIds = new Set(detail.value?.blockedByCompanyIds ?? [])
  return props.companies
    .filter((c) => !blockedIds.has(c.id))
    .map((c) => ({ label: `${c.code} · ${c.name}`, value: c.id }))
})

function syncPayoutFromDetail(data: LecturerDetail) {
  payoutMode.value = data.payoutMode ?? 'percent'
  if (payoutMode.value === 'percent') {
    payoutRaw.value = String((data.payoutValue ?? 5000) / 100)
  } else {
    payoutRaw.value = ((data.payoutValue ?? 0) / 100)
      .toFixed(2)
      .replace('.', locale.value === 'de' ? ',' : '.')
  }
}

function syncProfileFromDetail(data: LecturerDetail) {
  profileForm.name = data.name
  profileForm.headline = data.headline ?? ''
  profileForm.bio = data.bio ?? ''
  profileForm.qualificationsText = data.qualificationsText ?? ''
  profileForm.skillsRaw = (data.skills ?? []).join(', ')
  profileForm.phone = data.phone ?? ''
  profileForm.city = data.city ?? ''
  profileForm.website = data.website ?? ''
}

async function saveLecturerProfile() {
  if (!detail.value || !isAdmin.value) return
  savingProfile.value = true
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
    profileEditOpen.value = false
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Lecturer profile updated.' : 'Dozentenprofil aktualisiert.',
    })
    emit('updated')
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Save failed' })
  } finally {
    savingProfile.value = false
  }
}

async function fetchDetail() {
  if (!props.lecturerId) {
    detail.value = null
    return
  }
  loading.value = true
  errorMsg.value = null
  profileEditOpen.value = false
  try {
    const res = await $fetch<LecturerDetail>(`/api/lecturers/${props.lecturerId}`)
    detail.value = res
    syncPayoutFromDetail(res)
    syncProfileFromDetail(res)
    const firstUnblocked = props.companies.find(
      (c) => !(res.blockedByCompanyIds ?? []).includes(c.id),
    )
    blockCompanyId.value = firstUnblocked?.id ?? ''
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    errorMsg.value = e?.data?.message ?? e?.message ?? 'Failed to load lecturer'
  } finally {
    loading.value = false
  }
}

watch(
  () => [open.value, props.lecturerId],
  ([isOpen]) => {
    if (isOpen && props.lecturerId) {
      fetchDetail()
    }
  },
)

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

async function savePayoutRule() {
  if (!detail.value || !isAdmin.value) return
  let valueInt: number | null = null
  if (payoutMode.value === 'percent') {
    const num = Number(payoutRaw.value.replace(',', '.').trim())
    if (Number.isFinite(num) && num >= 0 && num <= 100) {
      valueInt = Math.round(num * 100)
    }
  } else {
    const parsed = euroToCentsSchema.safeParse(payoutRaw.value)
    if (parsed.success) valueInt = parsed.data
  }
  if (valueInt === null) {
    toast.add({
      color: 'error',
      title: locale.value === 'en' ? 'Invalid payout value' : 'Ungültiger Vergütungswert',
    })
    return
  }

  savingPayout.value = true
  try {
    const updated = await $fetch<LecturerDetail>(`/api/lecturers/${detail.value.id}/payout`, {
      method: 'PUT',
      body: { payoutMode: payoutMode.value, payoutValue: valueInt },
    })
    detail.value = updated
    syncPayoutFromDetail(updated)
    toast.add({ color: 'success', title: t('directory.payoutUpdated') })
    emit('updated')
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Save failed' })
  } finally {
    savingPayout.value = false
  }
}

async function submitRating() {
  if (!detail.value || !ratingComment.value.trim()) return
  savingRating.value = true
  try {
    await $fetch('/api/ratings', {
      method: 'POST',
      body: {
        lecturerId: detail.value.id,
        stars: ratingStars.value,
        comment: ratingComment.value.trim(),
      },
    })
    ratingComment.value = ''
    ratingStars.value = 5
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Rating saved.' : 'Bewertung gespeichert.',
    })
    await fetchDetail()
    emit('updated')
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Failed to save rating' })
  } finally {
    savingRating.value = false
  }
}

async function removeRating(ratingId: string) {
  try {
    await $fetch(`/api/ratings/${ratingId}`, { method: 'DELETE' })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Rating deleted.' : 'Bewertung gelöscht.',
    })
    await fetchDetail()
    emit('updated')
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Delete failed' })
  }
}

async function deleteFile(fileId: string) {
  try {
    await $fetch(`/api/files/${fileId}`, { method: 'DELETE' })
    toast.add({ color: 'success', title: t('profile.fileDeleted') })
    await fetchDetail()
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Delete failed' })
  }
}

async function blockForCompany(companyId: string) {
  if (!detail.value || !companyId) return
  savingBlock.value = true
  try {
    await $fetch(`/api/companies/${companyId}/blocks`, {
      method: 'POST',
      body: { lecturerId: detail.value.id, reason: blockReason.value.trim() },
    })
    blockReason.value = ''
    toast.add({
      color: 'success',
      title:
        locale.value === 'en'
          ? 'Lecturer blocked for company.'
          : 'Dozent für Unternehmen gesperrt.',
    })
    await fetchDetail()
    emit('updated')
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Block failed' })
  } finally {
    savingBlock.value = false
  }
}

async function unblockForCompany(companyId: string) {
  if (!detail.value || !companyId) return
  savingBlock.value = true
  try {
    await $fetch(`/api/companies/${companyId}/blocks/${detail.value.id}`, {
      method: 'DELETE',
    })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Block lifted.' : 'Sperre aufgehoben.',
    })
    await fetchDetail()
    emit('updated')
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Unblock failed' })
  } finally {
    savingBlock.value = false
  }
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
      <div v-if="loading" class="space-y-4">
        <div class="shimmer-bar h-20 rounded-2xl" />
        <div class="shimmer-bar h-32 rounded-2xl" />
        <div class="shimmer-bar h-28 rounded-2xl" />
      </div>

      <UAlert
        v-else-if="errorMsg"
        color="error"
        variant="subtle"
        icon="i-lucide-alert-triangle"
        :title="errorMsg"
      />

      <div v-else-if="detail" class="space-y-5">
        <!-- Profile Header Card -->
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
                  <span class="font-mono-num text-xs text-[var(--lum-muted)]">
                    ({{ detail.ratingCount }})
                  </span>
                </div>
                <div class="mt-1 flex flex-wrap items-center gap-1.5">
                  <UBadge
                    v-if="!detail.isActive"
                    color="error"
                    variant="subtle"
                    size="xs"
                    icon="i-lucide-lock"
                  >
                    {{ locale === 'en' ? 'Account locked' : 'Konto gesperrt' }}
                  </UBadge>
                  <UBadge
                    v-if="detail.isBlockedByCompany"
                    color="error"
                    variant="subtle"
                    size="xs"
                    icon="i-lucide-ban"
                  >
                    {{ t('directory.blockedBadge') }}
                  </UBadge>
                  <UBadge v-else color="success" variant="subtle" size="xs">
                    {{ detail.assignedCoursesCount }} {{ t('finance.coursesCount') }}
                  </UBadge>
                </div>
              </div>
            </div>
            <div v-if="isAdmin" class="flex flex-wrap items-center gap-1.5">
              <UButton
                :color="detail.isActive ? 'warning' : 'success'"
                variant="soft"
                size="xs"
                :icon="detail.isActive ? 'i-lucide-lock' : 'i-lucide-lock-open'"
                class="rounded-full"
                :loading="togglingStatus"
                @click="toggleAccountStatus"
              >
                {{
                  detail.isActive
                    ? locale === 'en'
                      ? 'Lock'
                      : 'Sperren'
                    : locale === 'en'
                      ? 'Unlock'
                      : 'Entsperren'
                }}
              </UButton>
              <UButton
                color="error"
                variant="soft"
                size="xs"
                icon="i-lucide-trash-2"
                class="rounded-full"
                :aria-label="t('common.delete')"
                @click="deleteConfirmOpen = true"
              />
            </div>
          </div>

          <div class="space-y-1.5 text-sm text-[var(--lum-fg)]">
            <div class="flex items-center gap-2">
              <UIcon name="i-lucide-mail" class="size-4 text-[var(--lum-muted)]" />
              <span class="truncate">{{ detail.email }}</span>
            </div>
            <div v-if="detail.phone" class="flex items-center gap-2">
              <UIcon name="i-lucide-phone" class="size-4 text-[var(--lum-muted)]" />
              <span class="font-mono-num">{{ detail.phone }}</span>
            </div>
            <div v-if="detail.city" class="flex items-center gap-2">
              <UIcon name="i-lucide-map-pin" class="size-4 text-[var(--lum-muted)]" />
              <span>{{ detail.city }}</span>
            </div>
            <div v-if="safeWebsite" class="flex items-center gap-2">
              <UIcon name="i-lucide-globe" class="size-4 text-[var(--lum-muted)]" />
              <a
                :href="safeWebsite"
                target="_blank"
                rel="noopener noreferrer"
                class="truncate font-medium text-[var(--lum-primary)] underline underline-offset-2"
              >
                {{ safeWebsite }}
              </a>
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
            >
              {{ skill }}
            </UBadge>
          </div>
        </div>

        <!-- Admin Edit Lecturer Profile -->
        <div
          v-if="isAdmin"
          class="space-y-3 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] p-4"
        >
          <div class="flex items-center justify-between gap-2">
            <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
              {{ locale === 'en' ? 'Edit lecturer profile' : 'Dozentenprofil bearbeiten' }}
            </h3>
            <UButton
              color="primary"
              variant="soft"
              size="xs"
              :icon="profileEditOpen ? 'i-lucide-chevron-up' : 'i-lucide-pencil'"
              class="rounded-full"
              @click="profileEditOpen = !profileEditOpen"
            >
              {{ profileEditOpen ? t('common.close') : t('common.edit') }}
            </UButton>
          </div>

          <div v-if="profileEditOpen" class="space-y-3 border-t border-[var(--lum-hairline)] pt-3">
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <UFormField :label="t('common.name')" required>
                <UInput v-model="profileForm.name" class="w-full" />
              </UFormField>
              <UFormField :label="locale === 'en' ? 'Headline' : 'Profiltitel'">
                <UInput v-model="profileForm.headline" class="w-full" />
              </UFormField>
            </div>
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <UFormField :label="t('common.phone')">
                <UInput v-model="profileForm.phone" class="w-full" />
              </UFormField>
              <UFormField :label="locale === 'en' ? 'City' : 'Stadt'">
                <UInput v-model="profileForm.city" class="w-full" />
              </UFormField>
              <UFormField :label="locale === 'en' ? 'Website' : 'Webseite'">
                <UInput v-model="profileForm.website" class="w-full" />
              </UFormField>
            </div>
            <UFormField
              :label="locale === 'en' ? 'Skills (comma-separated)' : 'Skills (Komma-getrennt)'"
            >
              <UInput v-model="profileForm.skillsRaw" class="w-full" />
            </UFormField>
            <UFormField :label="locale === 'en' ? 'Qualifications' : 'Qualifikationen'">
              <UTextarea v-model="profileForm.qualificationsText" :rows="2" class="w-full" />
            </UFormField>
            <UFormField :label="locale === 'en' ? 'Short bio' : 'Kurzprofil'">
              <UTextarea v-model="profileForm.bio" :rows="2" class="w-full" />
            </UFormField>
            <div class="flex justify-end">
              <UButton
                color="primary"
                size="sm"
                icon="i-lucide-save"
                class="rounded-full"
                :loading="savingProfile"
                :disabled="!profileForm.name.trim()"
                @click="saveLecturerProfile"
              >
                {{ t('common.save') }}
              </UButton>
            </div>
          </div>
        </div>

        <!-- Admin Individual Payout Rule -->
        <div
          v-if="isAdmin"
          class="space-y-3 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] p-4"
        >
          <div class="flex items-center justify-between gap-2">
            <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
              {{ t('directory.payoutSettings') }}
            </h3>
            <span
              v-if="detail.payoutMode && typeof detail.payoutValue === 'number'"
              class="font-mono-num text-xs font-semibold text-[var(--lum-primary)]"
            >
              {{ formatPayoutRule(detail.payoutMode, detail.payoutValue, locale) }}
            </span>
          </div>

          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <UFormField :label="t('courses.payoutRule')">
              <USelect
                v-model="payoutMode"
                :items="payoutModeItems"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <UFormField
              :label="
                payoutMode === 'percent'
                  ? t('courses.payoutPercent')
                  : payoutMode === 'daily'
                    ? t('courses.payoutDaily')
                    : t('courses.payoutFixed')
              "
            >
              <UInput v-model="payoutRaw" class="font-mono-num w-full" />
            </UFormField>
          </div>

          <div class="flex justify-end">
            <UButton
              color="primary"
              variant="soft"
              size="sm"
              icon="i-lucide-save"
              :loading="savingPayout"
              @click="savePayoutRule"
            >
              {{ t('common.save') }}
            </UButton>
          </div>
        </div>

        <!-- Block / Unblock Section -->
        <div
          v-if="isCompany && user?.companyId"
          class="space-y-3 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] p-4"
        >
          <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
            {{
              detail.isBlockedByCompany
                ? t('directory.unblockLecturer')
                : t('directory.blockLecturer')
            }}
          </h3>

          <div v-if="detail.isBlockedByCompany" class="space-y-2">
            <p v-if="detail.blockReason" class="text-xs text-[var(--lum-muted)]">
              {{ detail.blockReason }}
            </p>
            <UButton
              color="success"
              variant="soft"
              size="sm"
              icon="i-lucide-check-circle"
              :loading="savingBlock"
              @click="unblockForCompany(user.companyId!)"
            >
              {{ t('directory.unblockLecturer') }}
            </UButton>
          </div>

          <div v-else class="space-y-2.5">
            <UInput
              v-model="blockReason"
              class="w-full"
              :placeholder="locale === 'en' ? 'Reason (optional)…' : 'Grund (optional)…'"
            />
            <UButton
              color="error"
              variant="soft"
              size="sm"
              icon="i-lucide-ban"
              :loading="savingBlock"
              @click="blockForCompany(user.companyId!)"
            >
              {{ t('directory.blockLecturer') }}
            </UButton>
          </div>
        </div>

        <div
          v-if="isAdmin"
          class="space-y-3 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] p-4"
        >
          <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
            {{ t('directory.blockLecturer') }}
          </h3>

          <div v-if="(detail.blocks ?? []).length > 0" class="space-y-2">
            <div
              v-for="b in detail.blocks"
              :key="b.id"
              class="flex items-center justify-between gap-2 rounded-xl border border-rose-500/25 bg-rose-500/6 px-3 py-2 text-xs"
            >
              <div class="min-w-0">
                <div class="font-semibold text-[var(--lum-danger)]">{{ b.companyName }}</div>
                <div v-if="b.reason" class="truncate text-[var(--lum-muted)]">{{ b.reason }}</div>
              </div>
              <UButton
                color="neutral"
                variant="outline"
                size="xs"
                :loading="savingBlock"
                @click="unblockForCompany(b.companyId)"
              >
                {{ t('directory.unblockLecturer') }}
              </UButton>
            </div>
          </div>

          <div v-if="unblockedCompanies.length > 0" class="space-y-2">
            <USelect
              v-model="blockCompanyId"
              :items="unblockedCompanies"
              value-key="value"
              class="w-full"
            />
            <UInput
              v-model="blockReason"
              class="w-full"
              :placeholder="locale === 'en' ? 'Reason (optional)…' : 'Grund (optional)…'"
            />
            <UButton
              color="error"
              variant="soft"
              size="sm"
              icon="i-lucide-ban"
              :disabled="!blockCompanyId"
              :loading="savingBlock"
              @click="blockForCompany(blockCompanyId)"
            >
              {{ t('directory.blockLecturer') }}
            </UButton>
          </div>
        </div>

        <!-- Files (CV & Qualifications) -->
        <div class="space-y-2.5">
          <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
            {{ t('directory.filesHeading') }}
          </h3>
          <p v-if="detail.files.length === 0" class="text-xs text-[var(--lum-muted)]">
            {{ t('directory.noFiles') }}
          </p>
          <div v-else class="space-y-2">
            <div
              v-for="file in detail.files"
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
                  <div class="font-mono-num text-[11px] text-[var(--lum-muted)]">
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
                  v-if="isAdmin"
                  color="error"
                  variant="ghost"
                  size="xs"
                  icon="i-lucide-trash-2"
                  :aria-label="t('common.delete')"
                  @click="deleteFile(file.id)"
                />
              </div>
            </div>
          </div>
        </div>

        <!-- Ratings List & Add Rating -->
        <div class="space-y-3">
          <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
            {{ t('directory.ratingsHeading') }}
          </h3>

          <div
            v-if="isAdmin || isCompany"
            class="space-y-2.5 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] p-3.5"
          >
            <div class="text-xs font-semibold text-[var(--lum-fg)]">
              {{ t('directory.addRating') }}
            </div>
            <StarRatingInput v-model="ratingStars" />
            <UTextarea
              v-model="ratingComment"
              :rows="2"
              class="w-full"
              :placeholder="t('directory.commentLabel')"
            />
            <div class="flex justify-end">
              <UButton
                color="primary"
                size="sm"
                icon="i-lucide-star"
                :disabled="!ratingComment.trim()"
                :loading="savingRating"
                @click="submitRating"
              >
                {{ t('directory.addRating') }}
              </UButton>
            </div>
          </div>

          <p v-if="detail.ratings.length === 0" class="text-xs text-[var(--lum-muted)]">
            {{ t('directory.noRatings') }}
          </p>
          <div v-else class="space-y-2">
            <div
              v-for="r in detail.ratings"
              :key="r.id"
              class="rounded-xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] p-3"
            >
              <div class="flex items-start justify-between gap-2">
                <div class="space-y-1">
                  <StarRatingInput :model-value="r.stars" readonly size="sm" />
                  <div class="text-[11px] font-medium text-[var(--lum-muted)]">
                    {{ r.authorName }} ·
                    <span class="font-mono-num">{{ r.createdAt.slice(0, 10) }}</span>
                  </div>
                </div>
                <UButton
                  v-if="isAdmin || (isCompany && r.companyId === user?.companyId)"
                  color="error"
                  variant="ghost"
                  size="xs"
                  icon="i-lucide-trash-2"
                  :aria-label="t('common.delete')"
                  @click="removeRating(r.id)"
                />
              </div>
              <p class="mt-2 text-xs leading-relaxed text-[var(--lum-fg)]">{{ r.comment }}</p>
            </div>
          </div>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex w-full justify-end">
        <UButton color="neutral" variant="outline" @click="open = false">
          {{ t('common.close') }}
        </UButton>
      </div>
    </template>
  </USlideover>

  <FilePreviewModal v-model:open="previewOpen" :file="previewFile" />

  <ConfirmActionModal
    v-model:open="deleteConfirmOpen"
    :title="t('common.confirmDeleteTitle')"
    :description="
      detail
        ? `${detail.name} (${detail.email}) — ${t('common.confirmDeleteDesc')}`
        : t('common.confirmDeleteDesc')
    "
    danger
    :loading="deletingAccount"
    @confirm="confirmDeleteAccount"
  />
</template>
