<script setup lang="ts">
import {
  LUMINOVIA_TONES,
  type FileCategory,
  type LuminoviaTone,
  type PayoutModeType,
} from '#shared/schemas/common'
import { formatPayoutRule } from '#shared/utils/money'

interface ProfileResponse {
  user: {
    id: string
    email: string
    name: string
    role: 'admin' | 'lecturer' | 'company'
    companyId: string | null
    companyName: string | null
    bio?: string
    avatarFileId?: string | null
    icsToken?: string | null
    payoutMode?: PayoutModeType
    payoutValue?: number
  }
  company: {
    id: string
    code: string
    name: string
    labelTone: LuminoviaTone
    contactPerson: string
    contactEmail: string
    phone: string
    website: string | null
    address: string | null
    description?: string
    logoFileId?: string | null
    defaultHasCredentials: boolean
  } | null
  lecturerProfile: {
    headline: string
    bio: string
    qualificationsText: string
    skills: string[]
    phone: string
    city: string
    website: string
    payoutMode: PayoutModeType
    payoutValue: number
  } | null
  files?: UserFile[]
}

interface UserFile {
  id: string
  category: FileCategory
  label: string
  originalName: string
  mimeType: string
  sizeBytes: number
  createdAt: string
}

interface ReceivedRating {
  id: string
  courseId: string | null
  courseCode: string | null
  companyName: string | null
  authorName: string
  stars: number
  comment: string
  createdAt: string
}

const { locale, t } = useLocale()
const { isAdmin, isLecturer, isCompany, refreshSession } = useAuthSession()
const toast = useToast()
const config = useRuntimeConfig()

const loading = ref(true)
const saving = ref(false)
const rotatingIcs = ref(false)
const profileData = ref<ProfileResponse | null>(null)
const myFiles = ref<UserFile[]>([])
const myRatings = ref<ReceivedRating[]>([])
const docFileInputRef = ref<HTMLInputElement | null>(null)
const avatarInputRef = ref<HTMLInputElement | null>(null)
const uploadingAvatar = ref(false)
const previewOpen = ref(false)
const previewFile = ref<UserFile | null>(null)

// Admin / shared basic profile fields
const adminForm = reactive({
  name: '',
  bio: '',
})

// Lecturer fields
const lecForm = reactive({
  name: '',
  headline: '',
  bio: '',
  qualificationsText: '',
  skillsCsv: '',
  phone: '',
  city: '',
  website: '',
})

// Company fields
const compForm = reactive({
  name: '',
  userName: '',
  userBio: '',
  description: '',
  labelTone: 'blue' as LuminoviaTone,
  contactPerson: '',
  contactEmail: '',
  phone: '',
  website: '',
  address: '',
  defaultHasCredentials: false,
})

// Upload file
const uploadCategory = ref<FileCategory>(isCompany.value ? 'material' : 'cv')
const uploadLabel = ref('')
const uploadFileObj = ref<File | null>(null)
const uploadingFile = ref(false)

const toneItems = computed(() =>
  LUMINOVIA_TONES.map((tone) => ({
    label: tone.charAt(0).toUpperCase() + tone.slice(1),
    value: tone,
  })),
)

const fileCategoryItems = computed(() =>
  isCompany.value
    ? [{ label: t('profile.catMaterial'), value: 'material' }]
    : [
        { label: t('profile.catCv'), value: 'cv' },
        { label: t('profile.catQualification'), value: 'qualification' },
        { label: t('profile.catMaterial'), value: 'material' },
      ],
)

const avgRating = computed(() => {
  if (myRatings.value.length === 0) return 0
  const sum = myRatings.value.reduce((acc, r) => acc + r.stars, 0)
  return Math.round((sum / myRatings.value.length) * 10) / 10
})

const icsFeedUrl = computed(() => {
  const token = profileData.value?.user.icsToken
  if (!token) return ''
  const origin = typeof window !== 'undefined' ? window.location.origin : config.public.appUrl || ''
  return `${origin}/api/calendar/ics?token=${token}`
})

async function loadProfile() {
  loading.value = true
  try {
    const res = await $fetch<ProfileResponse>('/api/profile')
    profileData.value = res
    adminForm.name = res.user.name
    adminForm.bio = res.user.bio ?? ''
    if (res.lecturerProfile) {
      lecForm.name = res.user.name
      lecForm.headline = res.lecturerProfile.headline
      lecForm.bio = res.lecturerProfile.bio
      lecForm.qualificationsText = res.lecturerProfile.qualificationsText
      lecForm.skillsCsv = res.lecturerProfile.skills.join(', ')
      lecForm.phone = res.lecturerProfile.phone
      lecForm.city = res.lecturerProfile.city
      lecForm.website = res.lecturerProfile.website
    }
    if (res.company) {
      compForm.name = res.company.name
      compForm.userName = res.user.name
      compForm.userBio = res.user.bio ?? ''
      compForm.description = res.company.description ?? ''
      compForm.labelTone = res.company.labelTone
      compForm.contactPerson = res.company.contactPerson
      compForm.contactEmail = res.company.contactEmail
      compForm.phone = res.company.phone
      compForm.website = res.company.website ?? ''
      compForm.address = res.company.address ?? ''
      compForm.defaultHasCredentials = res.company.defaultHasCredentials
      uploadCategory.value = 'material'
    }
    myFiles.value = Array.isArray(res.files) ? res.files.filter((f) => f.category !== 'avatar') : []
    if (isLecturer.value) {
      const ratingsRes = await $fetch<ReceivedRating[]>('/api/ratings').catch(() => [])
      myRatings.value = Array.isArray(ratingsRes) ? ratingsRes : []
    } else {
      myRatings.value = []
    }
  } finally {
    loading.value = false
  }
}

onMounted(loadProfile)

async function saveProfile() {
  saving.value = true
  try {
    if (isLecturer.value) {
      const skills = lecForm.skillsCsv
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      await $fetch('/api/profile', {
        method: 'PUT',
        body: {
          name: lecForm.name.trim(),
          headline: lecForm.headline.trim(),
          bio: lecForm.bio.trim(),
          qualificationsText: lecForm.qualificationsText.trim(),
          skills,
          phone: lecForm.phone.trim(),
          city: lecForm.city.trim(),
          website: lecForm.website.trim(),
        },
      })
    } else if (isCompany.value) {
      await $fetch('/api/profile', {
        method: 'PUT',
        body: {
          userName: compForm.userName.trim(),
          userBio: compForm.userBio.trim(),
          description: compForm.description.trim(),
          contactPerson: compForm.contactPerson.trim(),
          contactEmail: compForm.contactEmail.trim(),
          phone: compForm.phone.trim(),
          website: compForm.website.trim() || null,
          address: compForm.address.trim() || null,
          defaultHasCredentials: compForm.defaultHasCredentials,
        },
      })
    } else {
      await $fetch('/api/profile', {
        method: 'PUT',
        body: {
          name: adminForm.name.trim(),
          bio: adminForm.bio.trim(),
        },
      })
    }
    await refreshSession()
    toast.add({ color: 'success', title: t('profile.savedSuccess') })
    await loadProfile()
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Save failed' })
  } finally {
    saving.value = false
  }
}

async function onAvatarSelected(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  uploadingAvatar.value = true
  try {
    const fd = new FormData()
    fd.append('file', file)
    fd.append('category', 'avatar')
    fd.append('label', locale.value === 'en' ? 'Profile picture' : 'Profilbild')
    await $fetch('/api/files/upload', { method: 'POST', body: fd })
    await refreshSession()
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Avatar updated.' : 'Profilbild aktualisiert.',
    })
    await loadProfile()
  } catch (err) {
    const e = err as { data?: { message?: string; statusMessage?: string }; message?: string }
    toast.add({
      color: 'error',
      title: e?.data?.message ?? e?.data?.statusMessage ?? e?.message ?? 'Upload failed',
    })
  } finally {
    uploadingAvatar.value = false
    if (avatarInputRef.value) avatarInputRef.value.value = ''
  }
}

async function removeAvatar() {
  const avatarId = profileData.value?.user.avatarFileId
  if (!avatarId) return
  uploadingAvatar.value = true
  try {
    await $fetch(`/api/files/${avatarId}`, { method: 'DELETE' })
    await refreshSession()
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Avatar removed.' : 'Profilbild entfernt.',
    })
    await loadProfile()
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Delete failed' })
  } finally {
    uploadingAvatar.value = false
  }
}

function openPreview(file: UserFile) {
  previewFile.value = file
  previewOpen.value = true
}

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  uploadFileObj.value = input.files?.[0] ?? null
}

async function uploadDocument() {
  if (!uploadFileObj.value) return
  uploadingFile.value = true
  try {
    const fd = new FormData()
    fd.append('file', uploadFileObj.value)
    fd.append('category', isCompany.value ? 'material' : uploadCategory.value)
    fd.append('label', uploadLabel.value.trim())
    await $fetch('/api/files/upload', { method: 'POST', body: fd })
    uploadLabel.value = ''
    uploadFileObj.value = null
    if (docFileInputRef.value) {
      docFileInputRef.value.value = ''
    }
    toast.add({ color: 'success', title: t('profile.fileUploaded') })
    await loadProfile()
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Upload failed' })
  } finally {
    uploadingFile.value = false
  }
}

async function removeFile(id: string) {
  try {
    await $fetch(`/api/files/${id}`, { method: 'DELETE' })
    toast.add({ color: 'success', title: t('profile.fileDeleted') })
    await loadProfile()
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Delete failed' })
  }
}

async function copyIcsUrl() {
  if (!icsFeedUrl.value) return
  try {
    await navigator.clipboard.writeText(icsFeedUrl.value)
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'ICS link copied.' : 'ICS-Link kopiert.',
    })
  } catch {
    toast.add({
      color: 'error',
      title: locale.value === 'en' ? 'Clipboard unavailable' : 'Zwischenablage nicht verfügbar',
    })
  }
}

async function rotateIcs() {
  rotatingIcs.value = true
  try {
    await $fetch('/api/calendar/ics-token', { method: 'POST' })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'ICS token rotated.' : 'ICS-Token erneuert.',
    })
    await loadProfile()
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Rotation failed' })
  } finally {
    rotatingIcs.value = false
  }
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

const identityTone = computed<LuminoviaTone>(() => {
  if (isAdmin.value) return 'blue'
  if (isLecturer.value) return 'mint'
  return 'lilac'
})

const roleLabel = computed(() => {
  if (isAdmin.value) return t('roles.admin')
  if (isLecturer.value) return t('roles.lecturer')
  return t('roles.company')
})

const parsedSkills = computed(() =>
  lecForm.skillsCsv
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
)

const SKILL_TONES: readonly LuminoviaTone[] = ['mint', 'blue', 'lilac', 'sky', 'peach', 'yellow']

function skillTone(index: number): LuminoviaTone {
  return SKILL_TONES[index % SKILL_TONES.length] ?? 'blue'
}

function fileCategoryTone(category: FileCategory): LuminoviaTone {
  switch (category) {
    case 'cv':
      return 'blue'
    case 'qualification':
      return 'sky'
    case 'invoice':
      return 'yellow'
    case 'material':
      return 'mint'
    default:
      return 'slate'
  }
}
</script>

<template>
  <div class="space-y-6">
    <PageHeroBanner
      :eyebrow="t('profile.eyebrow')"
      :title="t('profile.title')"
      :subtitle="t('profile.subtitle')"
      tone="lilac"
    >
      <template #actions>
        <UButton
          class="btn-brand-gradient"
          icon="i-lucide-check"
          :loading="saving"
          @click="saveProfile"
        >
          {{ t('profile.saveProfile') }}
        </UButton>
      </template>
    </PageHeroBanner>

    <div v-if="loading" class="lum-card space-y-4 p-6">
      <div class="shimmer-bar h-10 w-1/3 rounded-xl" />
      <div class="shimmer-bar h-24 rounded-xl" />
    </div>

    <div v-else-if="profileData" class="grid grid-cols-1 gap-6 lg:grid-cols-3">
      <!-- Left: Identity Header + Editable Profile Form -->
      <div class="space-y-6 lg:col-span-2">
        <!-- Role-toned Identity Header Card -->
        <div
          :class="`tone-${identityTone}`"
          class="surface-tile relative overflow-hidden rounded-3xl p-6"
        >
          <span
            class="pointer-events-none absolute -top-12 -right-12 size-40 rounded-full opacity-22 blur-2xl"
            style="background: var(--tone)"
            aria-hidden="true"
          />
          <div class="relative flex flex-wrap items-center justify-between gap-4">
            <div class="flex min-w-0 items-center gap-4">
              <div class="relative shrink-0">
                <ToneAvatarOrb
                  :name="profileData.user.name"
                  :code="isCompany ? profileData.company?.code : undefined"
                  :avatar-file-id="profileData.user.avatarFileId ?? null"
                  :tone="identityTone"
                  size="lg"
                />
                <input
                  ref="avatarInputRef"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  class="hidden"
                  :aria-label="locale === 'en' ? 'Upload avatar' : 'Profilbild hochladen'"
                  @change="onAvatarSelected"
                />
              </div>
              <div class="min-w-0 space-y-1">
                <h2 class="font-display truncate text-xl font-bold text-[var(--lum-fg)]">
                  {{
                    isCompany && profileData.company
                      ? profileData.company.name
                      : profileData.user.name
                  }}
                </h2>
                <p class="font-mono-num truncate text-sm text-[var(--lum-muted)]">
                  {{ profileData.user.email }}
                </p>
                <div class="flex flex-wrap items-center gap-1.5 pt-1">
                  <UButton
                    color="neutral"
                    variant="soft"
                    size="xs"
                    icon="i-lucide-camera"
                    class="rounded-full"
                    :loading="uploadingAvatar"
                    @click="avatarInputRef?.click()"
                  >
                    {{
                      profileData.user.avatarFileId
                        ? locale === 'en'
                          ? 'Change photo'
                          : 'Foto ändern'
                        : locale === 'en'
                          ? 'Upload photo'
                          : 'Foto hochladen'
                    }}
                  </UButton>
                  <UButton
                    v-if="profileData.user.avatarFileId"
                    color="error"
                    variant="ghost"
                    size="xs"
                    icon="i-lucide-trash-2"
                    class="rounded-full"
                    :loading="uploadingAvatar"
                    @click="removeAvatar"
                  >
                    {{ locale === 'en' ? 'Remove' : 'Entfernen' }}
                  </UButton>
                </div>
              </div>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <span
                class="lum-pill-tone inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
              >
                <span class="size-1.5 rounded-full bg-[var(--tone)]" aria-hidden="true" />
                {{ roleLabel }}
              </span>
              <span
                v-if="isLecturer && profileData.lecturerProfile"
                class="tone-mint lum-pill-tone font-mono-num inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold"
              >
                <UIcon name="i-lucide-badge-check" class="size-3.5" aria-hidden="true" />
                {{
                  formatPayoutRule(
                    profileData.lecturerProfile.payoutMode,
                    profileData.lecturerProfile.payoutValue,
                    locale,
                  )
                }}
              </span>
              <CompanyToneBadge
                v-if="isCompany && profileData.company"
                :name="profileData.company.name"
                :code="profileData.company.code"
                :tone="profileData.company.labelTone"
              />
            </div>
          </div>
        </div>

        <!-- Admin Profile Form -->
        <div v-if="isAdmin" class="lum-card space-y-4 rounded-3xl p-6">
          <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">
            {{ locale === 'en' ? 'Management Profile' : 'Management-Profil' }}
          </h2>
          <UFormField :label="t('common.name')" required>
            <UInput v-model="adminForm.name" class="w-full" />
          </UFormField>
          <UFormField :label="locale === 'en' ? 'Short bio' : 'Kurzbeschreibung / Bio'">
            <UTextarea v-model="adminForm.bio" :rows="3" class="w-full" />
          </UFormField>
        </div>

        <!-- Lecturer Profile Form -->
        <div v-if="isLecturer" class="lum-card space-y-4 rounded-3xl p-6">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">
              {{ t('directory.tabLecturers') }}
            </h2>
          </div>

          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <UFormField :label="t('common.name')">
              <UInput v-model="lecForm.name" class="w-full" />
            </UFormField>
            <UFormField :label="t('directory.headline')">
              <UInput v-model="lecForm.headline" class="w-full" />
            </UFormField>
          </div>
          <UFormField :label="locale === 'en' ? 'Biography' : 'Kurzprofil / Bio'">
            <UTextarea v-model="lecForm.bio" :rows="3" class="w-full" />
          </UFormField>
          <UFormField :label="t('directory.qualifications')">
            <UTextarea v-model="lecForm.qualificationsText" :rows="3" class="w-full" />
          </UFormField>
          <div>
            <UFormField :label="t('directory.skills')">
              <UInput
                v-model="lecForm.skillsCsv"
                class="w-full"
                placeholder="TypeScript, Nuxt 4, Cloud"
              />
            </UFormField>
            <div v-if="parsedSkills.length > 0" class="mt-2.5 flex flex-wrap gap-1.5">
              <span
                v-for="(skill, idx) in parsedSkills"
                :key="`${skill}-${idx}`"
                :class="`tone-${skillTone(idx)}`"
                class="lum-pill-tone inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold"
              >
                {{ skill }}
              </span>
            </div>
          </div>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <UFormField :label="t('common.phone')">
              <UInput v-model="lecForm.phone" class="font-mono-num w-full" />
            </UFormField>
            <UFormField :label="t('directory.city')">
              <UInput v-model="lecForm.city" class="w-full" />
            </UFormField>
            <UFormField :label="t('common.website')">
              <UInput v-model="lecForm.website" type="url" class="w-full" />
            </UFormField>
          </div>
        </div>

        <!-- Company Profile Form -->
        <div v-if="isCompany && profileData.company" class="lum-card space-y-4 rounded-3xl p-6">
          <div class="flex items-center justify-between gap-2">
            <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">
              {{ profileData.company.name }}
            </h2>
            <CompanyToneBadge
              :name="profileData.company.name"
              :code="profileData.company.code"
              :tone="profileData.company.labelTone"
            />
          </div>

          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <UFormField :label="locale === 'en' ? 'Your name' : 'Ihr Name'">
              <UInput v-model="compForm.userName" class="w-full" />
            </UFormField>
            <UFormField :label="t('directory.contactPerson')">
              <UInput v-model="compForm.contactPerson" class="w-full" />
            </UFormField>
          </div>
          <UFormField
            :label="locale === 'en' ? 'Personal short bio' : 'Persönliche Kurzbeschreibung'"
          >
            <UTextarea v-model="compForm.userBio" :rows="2" class="w-full" />
          </UFormField>
          <UFormField :label="locale === 'en' ? 'Company description' : 'Unternehmensbeschreibung'">
            <UTextarea v-model="compForm.description" :rows="3" class="w-full" />
          </UFormField>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <UFormField :label="t('common.email')">
              <UInput v-model="compForm.contactEmail" type="email" class="w-full" />
            </UFormField>
            <UFormField :label="t('common.phone')">
              <UInput v-model="compForm.phone" class="font-mono-num w-full" />
            </UFormField>
          </div>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <UFormField :label="t('common.website')">
              <UInput v-model="compForm.website" type="url" class="w-full" />
            </UFormField>
            <UFormField :label="t('common.address')">
              <UInput v-model="compForm.address" class="w-full" />
            </UFormField>
          </div>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <UFormField :label="t('directory.labelTone')">
              <USelect
                v-model="compForm.labelTone"
                :items="toneItems"
                value-key="value"
                disabled
                class="w-full"
              />
            </UFormField>
          </div>
          <UCheckbox
            v-model="compForm.defaultHasCredentials"
            :label="t('directory.defaultCredentials')"
          />
        </div>

        <!-- Document Uploads (Admin/Lecturers: CV/Qual/Material, Companies: Material only) -->
        <div class="lum-card space-y-4 rounded-3xl p-6">
          <h2 class="font-display text-base font-bold text-[var(--lum-fg)]">
            {{ isCompany ? t('profile.catMaterial') : t('directory.filesHeading') }}
          </h2>

          <div class="lum-subtile grid grid-cols-1 gap-3 rounded-2xl p-4 sm:grid-cols-3">
            <UFormField :label="t('profile.fileCategory')">
              <USelect
                v-model="uploadCategory"
                :items="fileCategoryItems"
                value-key="value"
                :disabled="isCompany"
                class="w-full"
              />
            </UFormField>
            <UFormField :label="t('profile.fileLabel')">
              <UInput v-model="uploadLabel" class="w-full" />
            </UFormField>
            <UFormField :label="t('common.upload')">
              <input
                id="profile-doc-file"
                ref="docFileInputRef"
                type="file"
                :aria-label="t('common.upload')"
                class="block w-full rounded-xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-2.5 py-2 text-xs text-[var(--lum-fg)]"
                @change="onFileChange"
              />
            </UFormField>
          </div>
          <div class="flex justify-end">
            <UButton
              color="primary"
              variant="soft"
              icon="i-lucide-upload"
              class="rounded-full"
              :disabled="!uploadFileObj"
              :loading="uploadingFile"
              @click="uploadDocument"
            >
              {{ t('profile.uploadFile') }}
            </UButton>
          </div>

          <p v-if="myFiles.length === 0" class="text-xs text-[var(--lum-muted)]">
            {{ t('directory.noFiles') }}
          </p>
          <div v-else class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <article
              v-for="file in myFiles"
              :key="file.id"
              :class="`tone-${fileCategoryTone(file.category)}`"
              class="surface-tile surface-tile-interactive flex items-center justify-between gap-3 rounded-2xl p-3.5"
            >
              <div class="flex min-w-0 items-center gap-3">
                <ToneAvatarOrb
                  icon="i-lucide-file-text"
                  :tone="fileCategoryTone(file.category)"
                  size="sm"
                />
                <div class="min-w-0">
                  <div class="truncate text-xs font-semibold text-[var(--lum-fg)]">
                    {{ file.label || file.originalName }}
                  </div>
                  <div class="font-mono-num truncate text-[11px] text-[var(--lum-muted)]">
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
                  class="rounded-full"
                  :aria-label="t('materials.preview')"
                  @click="openPreview(file)"
                />
                <UButton
                  :to="`/api/files/${file.id}`"
                  external
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  icon="i-lucide-download"
                  class="rounded-full"
                  :aria-label="t('common.download')"
                />
                <UButton
                  color="error"
                  variant="ghost"
                  size="xs"
                  icon="i-lucide-trash-2"
                  class="rounded-full"
                  :aria-label="t('common.delete')"
                  @click="removeFile(file.id)"
                />
              </div>
            </article>
          </div>
        </div>

        <FilePreviewModal v-model:open="previewOpen" :file="previewFile" />

        <!-- Lecturer Received Ratings -->
        <div v-if="isLecturer" class="lum-card space-y-4 rounded-3xl p-6">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="font-display text-base font-bold text-[var(--lum-fg)]">
              {{ t('profile.myRatings') }}
            </h2>
            <div class="flex items-center gap-2">
              <StarRatingInput :model-value="avgRating" readonly size="sm" />
              <span class="font-mono-num text-xs text-[var(--lum-muted)]">
                ({{ myRatings.length }})
              </span>
            </div>
          </div>

          <p v-if="myRatings.length === 0" class="text-xs text-[var(--lum-muted)]">
            {{ t('directory.noRatings') }}
          </p>
          <div v-else class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <article
              v-for="r in myRatings"
              :key="r.id"
              class="tone-yellow surface-tile flex h-full flex-col justify-between gap-3 rounded-2xl p-4"
            >
              <div class="space-y-2.5">
                <div class="flex items-start justify-between gap-2">
                  <div class="flex min-w-0 items-center gap-2.5">
                    <ToneAvatarOrb :name="r.authorName" tone="yellow" size="sm" />
                    <div class="min-w-0">
                      <div class="truncate text-xs font-bold text-[var(--lum-fg)]">
                        {{ r.authorName }}
                      </div>
                      <div class="truncate text-[11px] text-[var(--lum-muted)]">
                        <span v-if="r.companyName">{{ r.companyName }} · </span>
                        <span class="font-mono-num">{{ r.createdAt.slice(0, 10) }}</span>
                      </div>
                    </div>
                  </div>
                  <UBadge
                    v-if="r.courseCode"
                    color="neutral"
                    variant="subtle"
                    size="xs"
                    class="font-mono-num shrink-0 rounded-full"
                  >
                    {{ r.courseCode }}
                  </UBadge>
                </div>
                <StarRatingInput :model-value="r.stars" readonly size="sm" />
              </div>
              <p class="text-xs leading-relaxed whitespace-pre-line text-[var(--lum-fg)]">
                {{ r.comment }}
              </p>
            </article>
          </div>
        </div>
      </div>

      <!-- Right: ICS Calendar Feed Card -->
      <aside class="space-y-4">
        <div class="tone-sky surface-tile relative space-y-4 overflow-hidden rounded-3xl p-6">
          <span
            class="pointer-events-none absolute -top-12 -right-12 size-36 rounded-full opacity-22 blur-2xl"
            style="background: var(--tone)"
            aria-hidden="true"
          />
          <div class="relative flex items-center gap-3">
            <ToneAvatarOrb icon="i-lucide-calendar-days" tone="sky" size="lg" />
            <h2 class="font-display text-base font-bold text-[var(--lum-fg)]">
              {{ t('calendar.icsExport') }}
            </h2>
          </div>
          <p class="relative text-xs leading-relaxed text-[var(--lum-muted)]">
            {{
              locale === 'en'
                ? 'Subscribe to your personal Luminovia schedule in Apple Calendar, Google Calendar, or Outlook.'
                : 'Abonniere deinen persönlichen Luminovia-Kalender direkt in Apple Calendar, Google Calendar oder Outlook.'
            }}
          </p>
          <UInput
            :model-value="icsFeedUrl"
            readonly
            class="font-mono-num relative w-full text-xs"
          />
          <div class="relative flex flex-wrap gap-2">
            <UButton
              color="primary"
              variant="soft"
              size="sm"
              icon="i-lucide-copy"
              class="rounded-full"
              @click="copyIcsUrl"
            >
              {{ t('common.copy') }}
            </UButton>
            <UButton
              color="neutral"
              variant="outline"
              size="sm"
              icon="i-lucide-refresh-cw"
              class="rounded-full"
              :loading="rotatingIcs"
              @click="rotateIcs"
            >
              {{ locale === 'en' ? 'Rotate token' : 'Token erneuern' }}
            </UButton>
          </div>
        </div>

        <ProfileAccountSettingsCard />
      </aside>
    </div>
  </div>
</template>
