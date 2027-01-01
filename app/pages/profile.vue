<script setup lang="ts">
import {
  fileCategoryTone,
  type FileCategory,
  type LuminoviaTone,
  type PayoutModeType,
} from '#shared/schemas/common'
import { formatBytes as formatSize, formatPayoutRule } from '#shared/utils/money'
import { formatApiError } from '~/utils/error'

interface ProfileResponse {
  user: {
    id: string
    email: string
    name: string
    role: 'admin' | 'manager' | 'lecturer' | 'senior_lecturer' | 'company'
    isLecturer?: boolean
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
  courseTitle?: string | null
  companyName: string | null
  authorName: string
  authorAvatarFileId?: string | null
  stars: number
  comment: string
  createdAt: string
}

const { locale, t, tr } = useLocale()
const { isManagement, isLecturer, isCompany, isDualLecturer, roleLabel, refreshSession } =
  useAuthSession()
const toast = useToast()
const config = useRuntimeConfig()

const loading = ref(true)
const saving = ref(false)
const rotatingIcs = ref(false)
const profileData = ref<ProfileResponse | null>(null)
const myFiles = ref<UserFile[]>([])
const myRatings = ref<ReceivedRating[]>([])
const courseTitleById = ref<Record<string, string>>({})
const docFileInputRef = ref<HTMLInputElement | null>(null)
const avatarInputRef = ref<HTMLInputElement | null>(null)
const uploadingAvatar = ref(false)
const previewOpen = ref(false)
const previewFile = ref<UserFile | null>(null)
const hasLecturerRole = computed(
  () => isLecturer.value || isDualLecturer.value || Boolean(profileData.value?.user.isLecturer),
)
const adminForm = reactive({ name: '', bio: '' })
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
const compForm = reactive({
  userName: '',
  userBio: '',
  description: '',
  contactPerson: '',
  contactEmail: '',
  phone: '',
  website: '',
  address: '',
  defaultHasCredentials: false,
})
const uploadCategory = ref<FileCategory>(isCompany.value ? 'material' : 'cv')
const uploadLabel = ref('')
const uploadFileObj = ref<File | null>(null)
const uploadingFile = ref(false)
const fileCategoryItems = computed(() =>
  isCompany.value
    ? [{ label: t('profile.catMaterial'), value: 'material' }]
    : [
        { label: t('profile.catCv'), value: 'cv' },
        { label: t('profile.catQualification'), value: 'qualification' },
        { label: t('profile.catMaterial'), value: 'material' },
      ],
)
const avgRating = computed(() =>
  myRatings.value.length === 0
    ? 0
    : Math.round(
        (myRatings.value.reduce((acc, r) => acc + r.stars, 0) / myRatings.value.length) * 10,
      ) / 10,
)
const starDistribution = computed(() => {
  const total = myRatings.value.length
  return ([5, 4, 3, 2, 1] as const).map((star) => {
    const count = myRatings.value.filter((r) => Math.round(r.stars) === star).length
    return { star, count, pct: total > 0 ? Math.round((count / total) * 100) : 0 }
  })
})
const resolveCourseTitle = (r: ReceivedRating): string | null =>
  r.courseTitle || (r.courseId ? (courseTitleById.value[r.courseId] ?? null) : null)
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
    Object.assign(adminForm, { name: res.user.name, bio: res.user.bio ?? '' })
    if (res.lecturerProfile) {
      const { skills, payoutMode: _m, payoutValue: _v, ...lp } = res.lecturerProfile
      Object.assign(lecForm, lp, { name: res.user.name, skillsCsv: skills.join(', ') })
    }
    if (res.company) {
      const { id: _i, code: _c, logoFileId: _l, name: _n, labelTone: _lt, ...co } = res.company
      Object.assign(compForm, co, {
        userName: res.user.name,
        userBio: res.user.bio ?? '',
        description: co.description ?? '',
        website: co.website ?? '',
        address: co.address ?? '',
      })
      uploadCategory.value = 'material'
    }
    myFiles.value = Array.isArray(res.files) ? res.files.filter((f) => f.category !== 'avatar') : []
    courseTitleById.value = {}
    if (isLecturer.value || isDualLecturer.value || res.user.isLecturer) {
      const ratingsRes = await $fetch<ReceivedRating[]>('/api/ratings', {
        query: { lecturerId: res.user.id },
      }).catch(() => [])
      myRatings.value = Array.isArray(ratingsRes) ? ratingsRes : []
    } else {
      myRatings.value = []
    }
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    loading.value = false
  }
}

onMounted(loadProfile)

const trimFields = <T extends Record<string, string>>(o: T): T =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.trim()])) as T

async function saveProfile() {
  if (!profileData.value) return
  saving.value = true
  try {
    const { skillsCsv: _s, ...lecRest } = lecForm
    const { defaultHasCredentials, website, address, ...compStr } = compForm
    const body = hasLecturerRole.value
      ? { ...trimFields(lecRest), skills: parsedSkills.value }
      : isCompany.value
        ? {
            ...trimFields(compStr),
            website: website.trim() || null,
            address: address.trim() || null,
            defaultHasCredentials,
          }
        : trimFields(adminForm)
    await $fetch('/api/profile', { method: 'PUT', body })
    clearGlobalSearchCache()
    await refreshSession()
    toast.add({ color: 'success', title: t('profile.savedSuccess') })
    await loadProfile()
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    saving.value = false
  }
}

async function onAvatarSelected(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  uploadingAvatar.value = true
  try {
    const fd = new FormData()
    fd.append('file', file)
    fd.append('category', 'avatar')
    fd.append('label', tr('Profilbild', 'Profile picture'))
    const uploaded = await $fetch<UserFile>('/api/files/upload', { method: 'POST', body: fd })
    if (profileData.value && uploaded?.id) {
      profileData.value = {
        ...profileData.value,
        user: { ...profileData.value.user, avatarFileId: uploaded.id },
      }
    }
    await refreshSession()
    toast.add({ color: 'success', title: tr('Profilbild aktualisiert.', 'Avatar updated.') })
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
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
    if (profileData.value) {
      profileData.value = {
        ...profileData.value,
        user: { ...profileData.value.user, avatarFileId: null },
      }
    }
    await refreshSession()
    toast.add({ color: 'success', title: tr('Profilbild entfernt.', 'Avatar removed.') })
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    uploadingAvatar.value = false
  }
}

function openPreview(file: UserFile) {
  previewFile.value = file
  previewOpen.value = true
}

const onFileChange = (e: Event) => {
  uploadFileObj.value = (e.target as HTMLInputElement).files?.[0] ?? null
}

async function uploadDocument() {
  if (!uploadFileObj.value) return
  uploadingFile.value = true
  try {
    const fd = new FormData()
    fd.append('file', uploadFileObj.value)
    fd.append('category', isCompany.value ? 'material' : uploadCategory.value)
    fd.append('label', uploadLabel.value.trim())
    const uploaded = await $fetch<UserFile>('/api/files/upload', { method: 'POST', body: fd })
    uploadLabel.value = ''
    uploadFileObj.value = null
    if (docFileInputRef.value) docFileInputRef.value.value = ''
    if (uploaded?.id) myFiles.value = [uploaded, ...myFiles.value]
    else await loadProfile()
    toast.add({ color: 'success', title: t('profile.fileUploaded') })
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    uploadingFile.value = false
  }
}

const deleteFileTarget = ref<UserFile | null>(null)
const deleteFileOpen = ref(false)
const deletingFile = ref(false)

function askRemoveFile(file: UserFile) {
  deleteFileTarget.value = file
  deleteFileOpen.value = true
}

async function confirmRemoveFile() {
  if (!deleteFileTarget.value) return
  const targetId = deleteFileTarget.value.id
  deletingFile.value = true
  try {
    await $fetch(`/api/files/${targetId}`, { method: 'DELETE' })
    myFiles.value = myFiles.value.filter((f) => f.id !== targetId)
    toast.add({ color: 'success', title: t('profile.fileDeleted') })
    deleteFileOpen.value = false
    deleteFileTarget.value = null
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    deletingFile.value = false
  }
}

async function copyIcsUrl() {
  if (!icsFeedUrl.value) return
  try {
    await navigator.clipboard.writeText(icsFeedUrl.value)
    toast.add({ color: 'success', title: tr('ICS-Link kopiert.', 'ICS link copied.') })
  } catch {
    toast.add({
      color: 'error',
      title: tr('Zwischenablage nicht verfügbar', 'Clipboard unavailable'),
    })
  }
}

async function rotateIcs() {
  rotatingIcs.value = true
  try {
    const res = await $fetch<{ icsToken?: string }>('/api/calendar/ics-token', { method: 'POST' })
    if (profileData.value && res?.icsToken) {
      profileData.value = {
        ...profileData.value,
        user: { ...profileData.value.user, icsToken: res.icsToken },
      }
    } else {
      await loadProfile()
    }
    toast.add({ color: 'success', title: tr('ICS-Token erneuert.', 'ICS token rotated.') })
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    rotatingIcs.value = false
  }
}

const identityTone = computed<LuminoviaTone>(() =>
  isManagement.value ? 'blue' : isLecturer.value ? 'mint' : 'lilac',
)
const parsedSkills = computed(() =>
  lecForm.skillsCsv
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
)
const fileActions = (file: UserFile) => [
  {
    color: 'primary' as const,
    icon: 'i-lucide-eye',
    label: t('materials.preview'),
    to: undefined,
    run: () => openPreview(file),
  },
  {
    color: 'neutral' as const,
    icon: 'i-lucide-download',
    label: t('common.download'),
    to: `/api/files/${file.id}`,
    run: undefined,
  },
  {
    color: 'error' as const,
    icon: 'i-lucide-trash-2',
    label: t('common.delete'),
    to: undefined,
    run: () => askRemoveFile(file),
  },
]
</script>

<template>
  <div class="space-y-6">
    <PageHeroBanner
      :eyebrow="t('profile.eyebrow')"
      :title="t('profile.title')"
      :subtitle="t('profile.subtitle')"
      :tone="identityTone"
    >
      <template #actions>
        <UButton
          class="btn-brand-gradient"
          icon="i-lucide-check"
          :disabled="loading || !profileData"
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

    <div v-else-if="profileData" class="grid grid-cols-1 gap-6 @4xl:grid-cols-3">
      <div class="space-y-6 @4xl:col-span-2">
        <!-- Role-toned Identity Header Card -->
        <div :class="`tone-${identityTone}`" class="surface-bento rounded-3xl p-6">
          <div class="flex flex-wrap items-center justify-between gap-4">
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
                  :aria-label="tr('Profilbild hochladen', 'Upload avatar')"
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
                        ? tr('Foto ändern', 'Change photo')
                        : tr('Foto hochladen', 'Upload photo')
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
                    {{ tr('Entfernen', 'Remove') }}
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
                v-if="isManagement && isDualLecturer"
                class="tone-mint lum-pill-tone inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
              >
                <UIcon name="i-lucide-graduation-cap" class="size-3.5" aria-hidden="true" />
                {{ t('roles.lecturer') }}
              </span>
              <span
                v-if="hasLecturerRole && profileData.lecturerProfile"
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

        <!-- Management Profile Form -->
        <div
          v-if="isManagement && !hasLecturerRole"
          class="tone-blue surface-bento space-y-4 rounded-3xl p-6"
        >
          <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">
            {{ tr('Management-Profil', 'Management Profile') }}
          </h2>
          <UFormField :label="t('common.name')" required>
            <UInput v-model="adminForm.name" class="w-full" />
          </UFormField>
          <UFormField :label="tr('Kurzbeschreibung / Bio', 'Short bio')">
            <UTextarea v-model="adminForm.bio" :rows="3" class="w-full" />
          </UFormField>
        </div>

        <!-- Lecturer Profile Form -->
        <div v-if="hasLecturerRole" class="tone-mint surface-bento space-y-4 rounded-3xl p-6">
          <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">
            {{ t('directory.tabLecturers') }}
          </h2>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <UFormField :label="t('common.name')"
              ><UInput v-model="lecForm.name" class="w-full"
            /></UFormField>
            <UFormField :label="t('directory.headline')"
              ><UInput v-model="lecForm.headline" class="w-full"
            /></UFormField>
          </div>
          <UFormField :label="tr('Kurzprofil / Bio', 'Biography')">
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
                class="tone-mint lum-pill-tone inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold"
              >
                {{ skill }}
              </span>
            </div>
          </div>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <UFormField :label="t('common.phone')"
              ><UInput v-model="lecForm.phone" class="font-mono-num w-full"
            /></UFormField>
            <UFormField :label="t('directory.city')"
              ><UInput v-model="lecForm.city" class="w-full"
            /></UFormField>
            <UFormField :label="t('common.website')"
              ><UInput v-model="lecForm.website" type="url" class="w-full"
            /></UFormField>
          </div>
        </div>

        <!-- Company Profile Form -->
        <div
          v-if="isCompany && profileData.company"
          class="tone-lilac surface-bento space-y-4 rounded-3xl p-6"
        >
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
            <UFormField :label="tr('Ihr Name', 'Your name')"
              ><UInput v-model="compForm.userName" class="w-full"
            /></UFormField>
            <UFormField :label="t('directory.contactPerson')"
              ><UInput v-model="compForm.contactPerson" class="w-full"
            /></UFormField>
          </div>
          <UFormField :label="tr('Persönliche Kurzbeschreibung', 'Personal short bio')">
            <UTextarea v-model="compForm.userBio" :rows="2" class="w-full" />
          </UFormField>
          <UFormField :label="tr('Unternehmensbeschreibung', 'Company description')">
            <UTextarea v-model="compForm.description" :rows="3" class="w-full" />
          </UFormField>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <UFormField :label="t('common.email')"
              ><UInput v-model="compForm.contactEmail" type="email" class="w-full"
            /></UFormField>
            <UFormField :label="t('common.phone')"
              ><UInput v-model="compForm.phone" class="font-mono-num w-full"
            /></UFormField>
          </div>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <UFormField :label="t('common.website')"
              ><UInput v-model="compForm.website" type="url" class="w-full"
            /></UFormField>
            <UFormField :label="t('common.address')"
              ><UInput v-model="compForm.address" class="w-full"
            /></UFormField>
          </div>
          <UCheckbox
            v-model="compForm.defaultHasCredentials"
            :label="t('directory.defaultCredentials')"
          />
        </div>

        <!-- Document Uploads -->
        <div class="tone-sky surface-bento space-y-4 rounded-3xl p-6">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">
              {{ isCompany ? t('profile.catMaterial') : t('directory.filesHeading') }}
            </h2>
            <UButton
              color="primary"
              variant="soft"
              size="sm"
              icon="i-lucide-upload"
              class="rounded-full"
              :disabled="!uploadFileObj"
              :loading="uploadingFile"
              @click="uploadDocument"
            >
              {{ t('profile.uploadFile') }}
            </UButton>
          </div>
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

          <p v-if="myFiles.length === 0" class="text-xs text-[var(--lum-muted)]">
            {{ t('directory.noFiles') }}
          </p>
          <div v-else class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <article
              v-for="file in myFiles"
              :key="file.id"
              class="lum-card lum-card-interactive flex items-center justify-between gap-3 rounded-2xl p-3.5"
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
                  <div class="font-mono-num truncate text-xs text-[var(--lum-muted)]">
                    {{ file.category.toUpperCase() }} · {{ formatSize(file.sizeBytes) }}
                  </div>
                </div>
              </div>
              <div class="flex shrink-0 items-center gap-1">
                <UButton
                  v-for="act in fileActions(file)"
                  :key="act.icon"
                  :to="act.to"
                  :external="Boolean(act.to)"
                  :color="act.color"
                  variant="ghost"
                  size="xs"
                  :icon="act.icon"
                  class="rounded-full"
                  :aria-label="act.label"
                  @click="act.run && act.run()"
                />
              </div>
            </article>
          </div>
        </div>

        <FilePreviewModal v-model:open="previewOpen" :file="previewFile" />

        <ConfirmActionModal
          v-model:open="deleteFileOpen"
          :title="t('common.confirmDeleteTitle')"
          :description="
            deleteFileTarget
              ? `${deleteFileTarget.label || deleteFileTarget.originalName} — ${t('common.confirmDeleteDesc')}`
              : t('common.confirmDeleteDesc')
          "
          danger
          :loading="deletingFile"
          @confirm="confirmRemoveFile"
        />

        <!-- Lecturer & Dual-Role Received Ratings Bento Section -->
        <section
          v-if="hasLecturerRole"
          class="lum-glass-panel tone-yellow space-y-5 rounded-3xl p-6"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">
                {{ t('profile.myRatings') }}
              </h2>
              <p class="text-xs text-[var(--lum-muted)]">
                {{
                  tr(
                    'Kurs- und Qualitätsbewertungen von Partnerunternehmen',
                    'Feedback and course evaluations submitted by partner companies',
                  )
                }}
              </p>
            </div>
            <span
              class="tone-yellow lum-pill-tone font-mono-num rounded-full px-3 py-1 text-xs font-bold"
            >
              {{ myRatings.length }} {{ tr('Bewertung(en)', 'review(s)') }}
            </span>
          </div>

          <div
            v-if="myRatings.length > 0"
            class="lum-subtile grid grid-cols-1 gap-4 rounded-2xl p-4 sm:grid-cols-12 sm:items-center"
          >
            <div class="flex flex-col items-center justify-center gap-1 text-center sm:col-span-4">
              <div class="font-mono-num text-3xl font-extrabold text-[var(--lum-fg)]">
                {{ avgRating.toFixed(1) }}
                <span class="text-sm font-semibold text-[var(--lum-muted)]">/ 5</span>
              </div>
              <StarRatingInput :model-value="avgRating" readonly size="sm" />
              <span class="text-xs text-[var(--lum-muted)]">
                {{
                  tr(
                    `Basierend auf ${myRatings.length} Bewertung(en)`,
                    `Based on ${myRatings.length} rating(s)`,
                  )
                }}
              </span>
            </div>
            <div class="space-y-1.5 sm:col-span-8">
              <div
                v-for="row in starDistribution"
                :key="row.star"
                class="flex items-center gap-2.5 text-xs"
              >
                <span
                  class="font-mono-num w-8 shrink-0 text-right font-semibold text-[var(--lum-fg)]"
                  >{{ row.star }}★</span
                >
                <div class="h-2 flex-1 overflow-hidden rounded-full bg-[var(--lum-surface)]">
                  <div
                    class="h-full rounded-full bg-gradient-to-r from-amber-400 to-orange-500 transition-all duration-300"
                    :style="{ width: `${row.pct}%` }"
                  />
                </div>
                <span
                  class="font-mono-num w-8 shrink-0 text-right text-xs text-[var(--lum-muted)]"
                  >{{ row.count }}</span
                >
              </div>
            </div>
          </div>

          <p v-if="myRatings.length === 0" class="text-xs text-[var(--lum-muted)]">
            {{ t('directory.noRatings') }}
          </p>
          <div v-else class="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <article
              v-for="r in myRatings"
              :key="r.id"
              class="tone-yellow surface-bento flex h-full flex-col justify-between gap-3 rounded-2xl p-4"
            >
              <div class="space-y-2.5">
                <div class="flex items-start justify-between gap-2">
                  <div class="flex min-w-0 items-center gap-2.5">
                    <ToneAvatarOrb
                      :name="r.authorName"
                      :avatar-file-id="r.authorAvatarFileId ?? null"
                      tone="yellow"
                      size="sm"
                    />
                    <div class="min-w-0">
                      <div class="truncate text-xs font-bold text-[var(--lum-fg)]">
                        {{ r.authorName }}
                      </div>
                      <div class="truncate text-xs text-[var(--lum-muted)]">
                        <span v-if="r.companyName && r.companyName !== r.authorName"
                          >{{ r.companyName }} ·
                        </span>
                        <span class="font-mono-num">{{ r.createdAt.slice(0, 10) }}</span>
                      </div>
                    </div>
                  </div>
                  <StarRatingInput :model-value="r.stars" readonly size="sm" />
                </div>
                <div
                  v-if="r.courseCode || resolveCourseTitle(r)"
                  class="lum-subtile flex flex-wrap items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs"
                >
                  <UIcon
                    name="i-lucide-book-open"
                    class="size-3.5 shrink-0 text-[var(--lum-primary)]"
                    aria-hidden="true"
                  />
                  <span v-if="r.courseCode" class="font-mono-num font-bold text-[var(--lum-fg)]">{{
                    r.courseCode
                  }}</span>
                  <span v-if="resolveCourseTitle(r)" class="truncate text-[var(--lum-muted)]"
                    >{{ r.courseCode ? '·' : '' }} {{ resolveCourseTitle(r) }}</span
                  >
                </div>
              </div>
              <p class="text-xs leading-relaxed whitespace-pre-line text-[var(--lum-fg)]">
                {{ r.comment }}
              </p>
            </article>
          </div>
        </section>
      </div>

      <!-- Right: ICS Calendar Feed Card & Preferences -->
      <aside class="space-y-4">
        <div class="lum-card space-y-4 rounded-3xl p-6">
          <div class="flex items-center gap-3">
            <ToneAvatarOrb icon="i-lucide-calendar-days" tone="sky" size="lg" />
            <h2 class="font-display text-base font-bold text-[var(--lum-fg)]">
              {{ t('calendar.icsExport') }}
            </h2>
          </div>
          <p class="text-xs leading-relaxed text-[var(--lum-muted)]">
            {{
              tr(
                'Abonniere deinen persönlichen Luminovia-Kalender direkt in Apple Calendar, Google Calendar oder Outlook.',
                'Subscribe to your personal Luminovia schedule in Apple Calendar, Google Calendar, or Outlook.',
              )
            }}
          </p>
          <UInput :model-value="icsFeedUrl" readonly class="font-mono-num w-full text-xs" />
          <div class="flex flex-wrap gap-2">
            <UButton
              color="primary"
              variant="soft"
              size="sm"
              icon="i-lucide-copy"
              class="rounded-full"
              @click="copyIcsUrl"
              >{{ t('common.copy') }}</UButton
            >
            <UButton
              color="neutral"
              variant="outline"
              size="sm"
              icon="i-lucide-refresh-cw"
              class="rounded-full"
              :loading="rotatingIcs"
              @click="rotateIcs"
            >
              {{ tr('Token erneuern', 'Rotate token') }}
            </UButton>
          </div>
        </div>
        <ProfileAccountSettingsCard />
      </aside>
    </div>
  </div>
</template>
