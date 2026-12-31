<script setup lang="ts">
import {
  LUMINOVIA_TONES,
  euroToCentsSchema,
  type FileCategory,
  type LuminoviaTone,
  type PayoutModeType,
  type UserRole,
} from '#shared/schemas/common'
import { formatPayoutRule } from '#shared/utils/money'

import type { AccountUserRow } from '~/components/organisms/DirectoryAccountsGrid.vue'
import type { PreviewableFile } from '~/components/molecules/FilePreviewModal.vue'

interface LecturerRow {
  id: string
  email: string
  name: string
  avatarFileId?: string | null
  isActive: boolean
  headline: string
  city: string
  payoutMode?: PayoutModeType
  payoutValue?: number
  avgRating: number | null
  ratingCount: number
  assignedCoursesCount: number
  isBlockedByCompany?: boolean
  blockedByCompanyIds?: string[]
}

interface CompanyRow {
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
  isActive?: boolean
  defaultHasCredentials: boolean
  courseCount: number
}

interface DirectoryFileRow {
  id: string
  ownerUserId: string
  ownerName: string
  companyId: string | null
  courseId: string | null
  category: FileCategory
  label: string
  originalName: string
  mimeType: string
  sizeBytes: number
  createdAt: string
}

const { locale, t } = useLocale()
const { user, isAdmin } = useAuthSession()
const toast = useToast()

const SENTINEL_NONE = '__none__'

const activeTab = ref<'lecturers' | 'companies' | 'users' | 'files'>('lecturers')
const search = ref('')
const loading = ref(true)
const lecturers = ref<LecturerRow[]>([])
const companies = ref<CompanyRow[]>([])
const allUsers = ref<AccountUserRow[]>([])
const allFiles = ref<DirectoryFileRow[]>([])

const fileToDelete = ref<DirectoryFileRow | null>(null)
const deleteFileConfirmOpen = ref(false)
const deletingFile = ref(false)
const previewOpen = ref(false)
const previewFile = ref<PreviewableFile | null>(null)

const userToDelete = ref<AccountUserRow | null>(null)
const deleteUserConfirmOpen = ref(false)
const deletingUser = ref(false)

const companyToDelete = ref<CompanyRow | null>(null)
const deleteCompanyConfirmOpen = ref(false)
const deletingCompany = ref(false)

const selectedLecturerId = ref<string | null>(null)
const slideoverOpen = ref(false)

// Account modal (create / edit)
const userModalOpen = ref(false)
const editingUserId = ref<string | null>(null)
const savingUser = ref(false)
const newUser = reactive({
  name: '',
  email: '',
  role: 'lecturer' as UserRole,
  password: '',
  companyId: SENTINEL_NONE,
  bio: '',
  headline: '',
  phone: '',
  payoutMode: 'percent' as PayoutModeType,
  payoutRaw: '50',
})

// Company modal (create / edit)
const companyModalOpen = ref(false)
const editingCompanyId = ref<string | null>(null)
const savingCompany = ref(false)
const companyForm = reactive({
  code: '',
  name: '',
  description: '',
  labelTone: 'blue' as LuminoviaTone,
  contactPerson: '',
  contactEmail: '',
  phone: '',
  website: '',
  address: '',
  defaultHasCredentials: false,
})

const roleOptions = computed(() => [
  { label: t('roles.lecturer'), value: 'lecturer' },
  { label: t('roles.company'), value: 'company' },
  { label: t('roles.admin'), value: 'admin' },
])

const payoutOptions = computed(() => [
  { label: t('courses.payoutPercent'), value: 'percent' },
  { label: t('courses.payoutFixed'), value: 'fixed' },
  { label: t('courses.payoutDaily'), value: 'daily' },
])

const toneOptions = computed(() =>
  LUMINOVIA_TONES.map((tone) => ({
    label: tone.charAt(0).toUpperCase() + tone.slice(1),
    value: tone,
  })),
)

const companySelectItems = computed(() => [
  {
    label: locale.value === 'en' ? '— No company —' : '— Kein Unternehmen —',
    value: SENTINEL_NONE,
  },
  ...companies.value.map((c) => ({ label: `${c.code} · ${c.name}`, value: c.id })),
])

async function loadDirectory() {
  loading.value = true
  try {
    const [lecRes, compRes, filesRes, usersRes] = await Promise.all([
      $fetch<LecturerRow[]>('/api/lecturers'),
      $fetch<CompanyRow[]>('/api/companies'),
      isAdmin.value
        ? $fetch<DirectoryFileRow[]>('/api/files').catch(() => [])
        : Promise.resolve([]),
      isAdmin.value ? $fetch<AccountUserRow[]>('/api/users').catch(() => []) : Promise.resolve([]),
    ])
    lecturers.value = Array.isArray(lecRes) ? lecRes : []
    companies.value = Array.isArray(compRes) ? compRes : []
    allFiles.value = Array.isArray(filesRes) ? filesRes.filter((f) => f.category !== 'avatar') : []
    allUsers.value = Array.isArray(usersRes) ? usersRes : []
  } catch {
    lecturers.value = []
    companies.value = []
    allFiles.value = []
    allUsers.value = []
  } finally {
    loading.value = false
  }
}

onMounted(loadDirectory)

const filteredLecturers = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q) return lecturers.value
  return lecturers.value.filter(
    (l) =>
      l.name.toLowerCase().includes(q) ||
      l.email.toLowerCase().includes(q) ||
      l.headline.toLowerCase().includes(q) ||
      l.city.toLowerCase().includes(q),
  )
})

const filteredCompanies = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q) return companies.value
  return companies.value.filter(
    (c) =>
      c.name.toLowerCase().includes(q) ||
      c.code.toLowerCase().includes(q) ||
      c.contactPerson.toLowerCase().includes(q) ||
      c.contactEmail.toLowerCase().includes(q),
  )
})

const filteredUsers = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q) return allUsers.value
  return allUsers.value.filter(
    (u) =>
      u.name.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.role.toLowerCase().includes(q) ||
      (u.companyName ?? '').toLowerCase().includes(q),
  )
})

const filteredFiles = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q) return allFiles.value
  return allFiles.value.filter(
    (f) =>
      f.label.toLowerCase().includes(q) ||
      f.originalName.toLowerCase().includes(q) ||
      f.ownerName.toLowerCase().includes(q) ||
      f.category.toLowerCase().includes(q),
  )
})

async function toggleUserStatus(acc: AccountUserRow) {
  try {
    await $fetch(`/api/users/${acc.id}/status`, {
      method: 'PATCH',
      body: { isActive: !acc.isActive },
    })
    toast.add({
      color: 'success',
      title: acc.isActive
        ? locale.value === 'en'
          ? 'Account locked.'
          : 'Konto gesperrt.'
        : locale.value === 'en'
          ? 'Account unlocked.'
          : 'Konto entsperrt.',
    })
    await loadDirectory()
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Update failed' })
  }
}

function promptDeleteUser(acc: AccountUserRow) {
  userToDelete.value = acc
  deleteUserConfirmOpen.value = true
}

async function confirmDeleteUser() {
  if (!userToDelete.value) return
  deletingUser.value = true
  try {
    await $fetch(`/api/users/${userToDelete.value.id}`, { method: 'DELETE' })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Account deleted.' : 'Konto gelöscht.',
    })
    deleteUserConfirmOpen.value = false
    userToDelete.value = null
    await loadDirectory()
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Delete failed' })
  } finally {
    deletingUser.value = false
  }
}

async function toggleCompanyStatus(comp: CompanyRow) {
  const currentlyActive = comp.isActive !== false
  try {
    await $fetch(`/api/companies/${comp.id}/status`, {
      method: 'PATCH',
      body: { isActive: !currentlyActive },
    })
    toast.add({
      color: 'success',
      title: currentlyActive
        ? locale.value === 'en'
          ? 'Company locked.'
          : 'Unternehmen gesperrt.'
        : locale.value === 'en'
          ? 'Company unlocked.'
          : 'Unternehmen entsperrt.',
    })
    await loadDirectory()
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Update failed' })
  }
}

function promptDeleteCompany(comp: CompanyRow) {
  companyToDelete.value = comp
  deleteCompanyConfirmOpen.value = true
}

async function confirmDeleteCompany() {
  if (!companyToDelete.value) return
  deletingCompany.value = true
  try {
    await $fetch(`/api/companies/${companyToDelete.value.id}`, { method: 'DELETE' })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Company deleted.' : 'Unternehmen gelöscht.',
    })
    deleteCompanyConfirmOpen.value = false
    companyToDelete.value = null
    await loadDirectory()
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Delete failed' })
  } finally {
    deletingCompany.value = false
  }
}

function openFilePreview(file: DirectoryFileRow) {
  previewFile.value = file
  previewOpen.value = true
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

const LECTURER_TONES: readonly LuminoviaTone[] = ['mint', 'blue', 'lilac', 'sky', 'peach', 'yellow']

function lecturerTone(index: number): LuminoviaTone {
  return LECTURER_TONES[index % LECTURER_TONES.length] ?? 'mint'
}

function safeTone(tone: LuminoviaTone | undefined): LuminoviaTone {
  return tone && LUMINOVIA_TONES.includes(tone) ? tone : 'blue'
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

function fileCategoryColor(
  category: FileCategory,
): 'primary' | 'success' | 'warning' | 'info' | 'neutral' {
  switch (category) {
    case 'cv':
      return 'primary'
    case 'qualification':
      return 'info'
    case 'invoice':
      return 'warning'
    case 'material':
      return 'success'
    default:
      return 'neutral'
  }
}

function fileCategoryLabel(category: FileCategory): string {
  switch (category) {
    case 'cv':
      return 'CV'
    case 'qualification':
      return locale.value === 'en' ? 'Qualification' : 'Qualifikation'
    case 'invoice':
      return locale.value === 'en' ? 'Invoice' : 'Rechnung'
    case 'material':
      return locale.value === 'en' ? 'Material' : 'Material'
    case 'avatar':
      return 'Avatar'
  }
}

function promptDeleteFile(file: DirectoryFileRow) {
  fileToDelete.value = file
  deleteFileConfirmOpen.value = true
}

async function confirmDeleteFile() {
  if (!fileToDelete.value) return
  deletingFile.value = true
  try {
    await $fetch(`/api/files/${fileToDelete.value.id}`, { method: 'DELETE' })
    toast.add({ color: 'success', title: t('profile.fileDeleted') })
    deleteFileConfirmOpen.value = false
    fileToDelete.value = null
    await loadDirectory()
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Delete failed' })
  } finally {
    deletingFile.value = false
  }
}

function openLecturer(id: string) {
  selectedLecturerId.value = id
  slideoverOpen.value = true
}

function openCreateUser() {
  editingUserId.value = null
  newUser.name = ''
  newUser.email = ''
  newUser.role = 'lecturer'
  newUser.password = ''
  newUser.companyId = companies.value[0]?.id ?? SENTINEL_NONE
  newUser.bio = ''
  newUser.headline = ''
  newUser.phone = ''
  newUser.payoutMode = 'percent'
  newUser.payoutRaw = '50'
  userModalOpen.value = true
}

function openEditUser(acc: AccountUserRow) {
  editingUserId.value = acc.id
  newUser.name = acc.name
  newUser.email = acc.email
  newUser.role = acc.role
  newUser.password = ''
  newUser.companyId = acc.companyId ?? companies.value[0]?.id ?? SENTINEL_NONE
  newUser.bio = acc.bio ?? ''
  newUser.headline = ''
  newUser.phone = ''
  newUser.payoutMode = 'percent'
  newUser.payoutRaw = '50'
  userModalOpen.value = true
}

async function submitCreateUser() {
  const companyIdValue =
    newUser.role === 'company' && newUser.companyId !== SENTINEL_NONE ? newUser.companyId : null

  if (editingUserId.value) {
    savingUser.value = true
    try {
      await $fetch(`/api/users/${editingUserId.value}`, {
        method: 'PUT',
        body: {
          name: newUser.name.trim(),
          email: newUser.email.trim(),
          role: newUser.role,
          companyId: companyIdValue,
          bio: newUser.bio.trim(),
          ...(newUser.password.trim() ? { password: newUser.password } : {}),
        },
      })
      toast.add({
        color: 'success',
        title: locale.value === 'en' ? 'Account updated.' : 'Account aktualisiert.',
      })
      userModalOpen.value = false
      await loadDirectory()
    } catch (err) {
      const e = err as { data?: { message?: string }; message?: string }
      toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Update failed' })
    } finally {
      savingUser.value = false
    }
    return
  }

  let payoutValue: number | undefined
  if (newUser.role === 'lecturer') {
    if (newUser.payoutMode === 'percent') {
      const n = Number(newUser.payoutRaw.replace(',', '.'))
      if (!Number.isFinite(n) || n < 0 || n > 100) {
        toast.add({
          color: 'error',
          title: locale.value === 'en' ? 'Invalid percentage' : 'Ungültiger Prozentsatz',
        })
        return
      }
      payoutValue = Math.round(n * 100)
    } else {
      const res = euroToCentsSchema.safeParse(newUser.payoutRaw)
      if (!res.success) {
        toast.add({
          color: 'error',
          title: locale.value === 'en' ? 'Invalid euro amount' : 'Ungültiger Euro-Betrag',
        })
        return
      }
      payoutValue = res.data
    }
  }

  savingUser.value = true
  try {
    await $fetch('/api/users', {
      method: 'POST',
      body: {
        name: newUser.name.trim(),
        email: newUser.email.trim(),
        role: newUser.role,
        password: newUser.password,
        companyId: companyIdValue,
        bio: newUser.bio.trim() || undefined,
        headline: newUser.headline.trim() || undefined,
        phone: newUser.phone.trim() || undefined,
        payoutMode: newUser.role === 'lecturer' ? newUser.payoutMode : undefined,
        payoutValue,
      },
    })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Account created.' : 'Account angelegt.',
    })
    userModalOpen.value = false
    await loadDirectory()
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Create failed' })
  } finally {
    savingUser.value = false
  }
}

function openCreateCompany() {
  editingCompanyId.value = null
  companyForm.code = ''
  companyForm.name = ''
  companyForm.description = ''
  companyForm.labelTone = 'blue'
  companyForm.contactPerson = ''
  companyForm.contactEmail = ''
  companyForm.phone = ''
  companyForm.website = ''
  companyForm.address = ''
  companyForm.defaultHasCredentials = false
  companyModalOpen.value = true
}

function openEditCompany(comp: CompanyRow) {
  editingCompanyId.value = comp.id
  companyForm.code = comp.code
  companyForm.name = comp.name
  companyForm.description = comp.description ?? ''
  companyForm.labelTone = comp.labelTone
  companyForm.contactPerson = comp.contactPerson
  companyForm.contactEmail = comp.contactEmail
  companyForm.phone = comp.phone
  companyForm.website = comp.website ?? ''
  companyForm.address = comp.address ?? ''
  companyForm.defaultHasCredentials = comp.defaultHasCredentials
  companyModalOpen.value = true
}

async function submitCompany() {
  savingCompany.value = true
  try {
    const payload = {
      code: companyForm.code.trim().toUpperCase(),
      name: companyForm.name.trim(),
      description: companyForm.description.trim(),
      labelTone: companyForm.labelTone,
      contactPerson: companyForm.contactPerson.trim(),
      contactEmail: companyForm.contactEmail.trim(),
      phone: companyForm.phone.trim(),
      website: companyForm.website.trim() || null,
      address: companyForm.address.trim() || null,
      defaultHasCredentials: companyForm.defaultHasCredentials,
    }
    if (editingCompanyId.value) {
      await $fetch(`/api/companies/${editingCompanyId.value}`, {
        method: 'PUT',
        body: payload,
      })
      toast.add({
        color: 'success',
        title: locale.value === 'en' ? 'Company updated.' : 'Unternehmen aktualisiert.',
      })
    } else {
      await $fetch('/api/companies', { method: 'POST', body: payload })
      toast.add({
        color: 'success',
        title: locale.value === 'en' ? 'Company created.' : 'Unternehmen angelegt.',
      })
    }
    companyModalOpen.value = false
    await loadDirectory()
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Save failed' })
  } finally {
    savingCompany.value = false
  }
}
</script>

<template>
  <div class="space-y-6">
    <PageHeroBanner
      :eyebrow="t('directory.eyebrow')"
      :title="t('directory.title')"
      :subtitle="t('directory.subtitle')"
      tone="lilac"
    >
      <template v-if="isAdmin" #actions>
        <UButton
          color="neutral"
          variant="outline"
          icon="i-lucide-building-2"
          @click="openCreateCompany"
        >
          {{ t('directory.newCompany') }}
        </UButton>
        <UButton class="btn-brand-gradient" icon="i-lucide-plus" @click="openCreateUser">
          {{ t('directory.newUser') }}
        </UButton>
      </template>
    </PageHeroBanner>

    <!-- Tabs + Search -->
    <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div
        class="inline-flex max-w-full flex-wrap items-center gap-1 rounded-full border border-[var(--lum-hairline)] bg-[var(--lum-surface)] p-1.5 shadow-xs"
      >
        <button
          type="button"
          class="cursor-pointer rounded-full border px-4 py-2 text-xs font-semibold transition-all"
          :class="
            activeTab === 'lecturers'
              ? 'tone-mint lum-pill-tone shadow-xs'
              : 'border-transparent text-[var(--lum-muted)] hover:bg-[var(--lum-surface-muted)] hover:text-[var(--lum-fg)]'
          "
          @click="activeTab = 'lecturers'"
        >
          {{ t('directory.tabLecturers') }} ({{ lecturers.length }})
        </button>
        <button
          type="button"
          class="cursor-pointer rounded-full border px-4 py-2 text-xs font-semibold transition-all"
          :class="
            activeTab === 'companies'
              ? 'tone-blue lum-pill-tone shadow-xs'
              : 'border-transparent text-[var(--lum-muted)] hover:bg-[var(--lum-surface-muted)] hover:text-[var(--lum-fg)]'
          "
          @click="activeTab = 'companies'"
        >
          {{ t('directory.tabCompanies') }} ({{ companies.length }})
        </button>
        <button
          v-if="isAdmin"
          type="button"
          class="cursor-pointer rounded-full border px-4 py-2 text-xs font-semibold transition-all"
          :class="
            activeTab === 'users'
              ? 'tone-lilac lum-pill-tone shadow-xs'
              : 'border-transparent text-[var(--lum-muted)] hover:bg-[var(--lum-surface-muted)] hover:text-[var(--lum-fg)]'
          "
          @click="activeTab = 'users'"
        >
          {{ locale === 'en' ? 'Accounts' : 'Konten' }} ({{ allUsers.length }})
        </button>
        <button
          v-if="isAdmin"
          type="button"
          class="cursor-pointer rounded-full border px-4 py-2 text-xs font-semibold transition-all"
          :class="
            activeTab === 'files'
              ? 'tone-yellow lum-pill-tone shadow-xs'
              : 'border-transparent text-[var(--lum-muted)] hover:bg-[var(--lum-surface-muted)] hover:text-[var(--lum-fg)]'
          "
          @click="activeTab = 'files'"
        >
          {{ t('directory.tabFiles') }} ({{ allFiles.length }})
        </button>
      </div>

      <UInput
        v-model="search"
        icon="i-lucide-search"
        :placeholder="t('common.search')"
        class="w-full sm:max-w-xs"
      />
    </div>

    <!-- Lecturers Bento Grid -->
    <template v-if="activeTab === 'lecturers'">
      <div v-if="loading" class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        <div v-for="n in 6" :key="n" class="tone-slate surface-bento space-y-4 rounded-3xl p-5">
          <div class="flex items-center gap-3">
            <div class="shimmer-bar size-12 shrink-0 rounded-full" />
            <div class="flex-1 space-y-2">
              <div class="shimmer-bar h-4 w-2/3 rounded-full" />
              <div class="shimmer-bar h-3 w-1/2 rounded-full" />
            </div>
          </div>
          <div class="shimmer-bar h-12 rounded-2xl" />
          <div class="grid grid-cols-2 gap-2">
            <div class="shimmer-bar h-12 rounded-2xl" />
            <div class="shimmer-bar h-12 rounded-2xl" />
          </div>
        </div>
      </div>

      <EmptyStateCard
        v-else-if="filteredLecturers.length === 0"
        icon="i-lucide-users"
        :title="t('common.noResults')"
        tone="mint"
      />

      <div
        v-else
        role="region"
        :aria-label="t('directory.tabLecturers')"
        class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
      >
        <button
          v-for="(lec, idx) in filteredLecturers"
          :key="lec.id"
          type="button"
          :class="`tone-${lecturerTone(idx)}`"
          class="surface-tile surface-tile-interactive group relative flex h-full w-full cursor-pointer flex-col justify-between gap-4 overflow-hidden rounded-3xl p-5 text-left"
          @click="openLecturer(lec.id)"
        >
          <span
            class="pointer-events-none absolute -top-10 -right-10 size-32 rounded-full opacity-20 blur-2xl"
            style="background: var(--tone)"
            aria-hidden="true"
          />

          <div class="relative space-y-3">
            <div class="flex items-start justify-between gap-3">
              <div class="flex min-w-0 items-center gap-3">
                <ToneAvatarOrb
                  :name="lec.name"
                  :avatar-file-id="lec.avatarFileId ?? null"
                  :tone="lecturerTone(idx)"
                  size="lg"
                />
                <div class="min-w-0">
                  <div
                    class="font-display truncate text-base font-bold text-[var(--lum-fg)] transition-colors group-hover:text-[var(--tone)]"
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
              >
                {{ locale === 'en' ? 'Locked' : 'Gesperrt' }}
              </UBadge>
              <UBadge
                v-else-if="lec.isBlockedByCompany || (lec.blockedByCompanyIds?.length ?? 0) > 0"
                color="error"
                variant="subtle"
                size="sm"
                icon="i-lucide-ban"
                class="shrink-0 rounded-full"
              >
                {{ t('directory.blockedBadge') }}
                <span v-if="isAdmin && lec.blockedByCompanyIds">
                  ({{ lec.blockedByCompanyIds.length }})
                </span>
              </UBadge>
              <UBadge
                v-else
                color="success"
                variant="subtle"
                size="sm"
                class="shrink-0 rounded-full"
              >
                {{ locale === 'en' ? 'Active' : 'Aktiv' }}
              </UBadge>
            </div>

            <p class="line-clamp-2 text-xs leading-relaxed text-[var(--lum-fg)]/90">
              {{ lec.headline || '—' }}
            </p>
            <div
              v-if="lec.city"
              class="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--lum-muted)]"
            >
              <UIcon name="i-lucide-map-pin" class="size-3.5 shrink-0" aria-hidden="true" />
              <span>{{ lec.city }}</span>
            </div>
          </div>

          <div class="relative space-y-2">
            <div
              class="lum-subtile flex flex-wrap items-center justify-between gap-2 rounded-2xl p-2.5"
            >
              <div
                class="text-[10px] font-semibold tracking-wide text-[var(--lum-muted)] uppercase"
              >
                {{ t('directory.ratingsHeading') }}
                <span v-if="lec.ratingCount > 0" class="font-mono-num ml-1 opacity-80">
                  ({{ lec.ratingCount }})
                </span>
              </div>
              <StarRatingInput :model-value="lec.avgRating ?? 0" readonly size="sm" />
            </div>

            <div class="grid gap-2" :class="isAdmin ? 'grid-cols-2' : 'grid-cols-1'">
              <div class="lum-subtile rounded-2xl p-2.5">
                <div
                  class="text-[10px] font-semibold tracking-wide text-[var(--lum-muted)] uppercase"
                >
                  {{ t('finance.coursesCount') }}
                </div>
                <div class="font-mono-num mt-0.5 text-sm font-bold text-[var(--lum-fg)]">
                  {{ lec.assignedCoursesCount }}
                </div>
              </div>
              <div v-if="isAdmin" class="lum-subtile rounded-2xl p-2.5">
                <div
                  class="text-[10px] font-semibold tracking-wide text-[var(--lum-muted)] uppercase"
                >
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

    <!-- Companies Bento Grid -->
    <template v-else-if="activeTab === 'companies'">
      <div v-if="loading" class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        <div v-for="n in 3" :key="n" class="tone-slate surface-bento space-y-4 rounded-3xl p-5">
          <div class="flex items-center gap-3">
            <div class="shimmer-bar size-12 shrink-0 rounded-full" />
            <div class="flex-1 space-y-2">
              <div class="shimmer-bar h-4 w-2/3 rounded-full" />
              <div class="shimmer-bar h-3 w-1/3 rounded-full" />
            </div>
          </div>
          <div class="grid grid-cols-2 gap-2">
            <div class="shimmer-bar h-12 rounded-2xl" />
            <div class="shimmer-bar h-12 rounded-2xl" />
          </div>
        </div>
      </div>

      <EmptyStateCard
        v-else-if="filteredCompanies.length === 0"
        icon="i-lucide-building-2"
        :title="t('common.noResults')"
        tone="blue"
      />

      <div
        v-else
        role="region"
        :aria-label="t('directory.tabCompanies')"
        class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
      >
        <article
          v-for="comp in filteredCompanies"
          :key="comp.id"
          :class="`tone-${safeTone(comp.labelTone)}`"
          class="surface-tile surface-tile-interactive relative flex h-full flex-col justify-between gap-4 overflow-hidden rounded-3xl p-5"
        >
          <span
            class="pointer-events-none absolute -top-10 -right-10 size-32 rounded-full opacity-20 blur-2xl"
            style="background: var(--tone)"
            aria-hidden="true"
          />

          <div class="relative flex items-start justify-between gap-3">
            <div class="flex min-w-0 items-center gap-3">
              <ToneAvatarOrb
                :code="comp.code"
                :avatar-file-id="comp.logoFileId ?? null"
                :tone="safeTone(comp.labelTone)"
                size="lg"
              />
              <div class="min-w-0 space-y-1.5">
                <CompanyToneBadge
                  :name="comp.name"
                  :code="comp.code"
                  :tone="safeTone(comp.labelTone)"
                />
                <div class="text-xs font-medium text-[var(--lum-muted)]">
                  {{ comp.website || '—' }}
                </div>
              </div>
            </div>
            <div class="flex shrink-0 flex-col items-end gap-1.5">
              <span
                class="lum-pill-tone font-mono-num shrink-0 rounded-full px-2.5 py-1 text-xs font-bold whitespace-nowrap"
              >
                {{ comp.courseCount }} {{ t('finance.coursesCount') }}
              </span>
              <UBadge
                v-if="comp.isActive === false"
                color="error"
                variant="subtle"
                size="xs"
                icon="i-lucide-lock"
                class="rounded-full"
              >
                {{ locale === 'en' ? 'Locked' : 'Gesperrt' }}
              </UBadge>
            </div>
          </div>

          <p
            v-if="comp.description"
            class="relative line-clamp-2 text-xs leading-relaxed text-[var(--lum-muted)]"
          >
            {{ comp.description }}
          </p>

          <div class="relative grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div class="lum-subtile rounded-2xl p-2.5">
              <div
                class="flex items-center gap-1 text-[10px] font-semibold tracking-wide text-[var(--lum-muted)] uppercase"
              >
                <UIcon name="i-lucide-user" class="size-3 shrink-0" aria-hidden="true" />
                <span class="truncate">{{ t('directory.contactPerson') }}</span>
              </div>
              <div class="mt-0.5 truncate text-xs font-semibold text-[var(--lum-fg)]">
                {{ comp.contactPerson }}
              </div>
            </div>
            <div class="lum-subtile rounded-2xl p-2.5">
              <div
                class="flex items-center gap-1 text-[10px] font-semibold tracking-wide text-[var(--lum-muted)] uppercase"
              >
                <UIcon name="i-lucide-mail" class="size-3 shrink-0" aria-hidden="true" />
                <span class="truncate">{{ t('common.email') }}</span>
              </div>
              <div class="font-mono-num mt-0.5 truncate text-xs font-medium text-[var(--lum-fg)]">
                {{ comp.contactEmail }}
              </div>
            </div>
            <div
              v-if="comp.phone || comp.address"
              class="lum-subtile col-span-full flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-2xl p-2.5 text-xs text-[var(--lum-fg)]"
            >
              <span
                v-if="comp.phone"
                class="font-mono-num inline-flex min-w-0 items-center gap-1.5"
              >
                <UIcon
                  name="i-lucide-phone"
                  class="size-3.5 shrink-0 text-[var(--lum-muted)]"
                  aria-hidden="true"
                />
                <span class="truncate">{{ comp.phone }}</span>
              </span>
              <span v-if="comp.address" class="inline-flex min-w-0 items-center gap-1.5">
                <UIcon
                  name="i-lucide-map-pin"
                  class="size-3.5 shrink-0 text-[var(--lum-muted)]"
                  aria-hidden="true"
                />
                <span class="truncate">{{ comp.address }}</span>
              </span>
            </div>
          </div>

          <div class="relative flex flex-wrap items-center justify-between gap-2 pt-1">
            <UBadge
              v-if="comp.defaultHasCredentials"
              color="info"
              variant="subtle"
              size="sm"
              icon="i-lucide-key-round"
              class="rounded-full"
            >
              {{ t('directory.defaultCredentials') }}
            </UBadge>
            <UBadge v-else color="neutral" variant="subtle" size="sm" class="rounded-full">
              {{ locale === 'en' ? 'Per-course access' : 'Zugangsdaten pro Kurs' }}
            </UBadge>

            <div v-if="isAdmin" class="flex items-center gap-1.5">
              <UButton
                :color="comp.isActive === false ? 'success' : 'warning'"
                variant="soft"
                size="xs"
                :icon="comp.isActive === false ? 'i-lucide-lock-open' : 'i-lucide-lock'"
                class="rounded-full"
                :aria-label="
                  comp.isActive === false
                    ? locale === 'en'
                      ? 'Unlock'
                      : 'Entsperren'
                    : locale === 'en'
                      ? 'Lock'
                      : 'Sperren'
                "
                @click="toggleCompanyStatus(comp)"
              />
              <UButton
                color="neutral"
                variant="soft"
                size="xs"
                icon="i-lucide-pencil"
                class="rounded-full"
                :aria-label="t('common.edit')"
                @click="openEditCompany(comp)"
              />
              <UButton
                color="error"
                variant="soft"
                size="xs"
                icon="i-lucide-trash-2"
                class="rounded-full"
                :aria-label="t('common.delete')"
                @click="promptDeleteCompany(comp)"
              />
            </div>
          </div>
        </article>
      </div>
    </template>

    <!-- Admin Accounts Tab -->
    <template v-else-if="activeTab === 'users' && isAdmin">
      <DirectoryAccountsGrid
        :users="filteredUsers"
        :loading="loading"
        :current-user-id="user?.id ?? ''"
        @edit-user="openEditUser"
        @toggle-status="toggleUserStatus"
        @delete-user="promptDeleteUser"
      />
    </template>

    <!-- Admin All Files Bento Grid -->
    <template v-else-if="activeTab === 'files' && isAdmin">
      <div v-if="loading" class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        <div v-for="n in 6" :key="n" class="tone-slate surface-bento space-y-3 rounded-3xl p-5">
          <div class="flex items-center gap-3">
            <div class="shimmer-bar size-10 shrink-0 rounded-full" />
            <div class="flex-1 space-y-2">
              <div class="shimmer-bar h-4 w-3/4 rounded-full" />
              <div class="shimmer-bar h-3 w-1/2 rounded-full" />
            </div>
          </div>
          <div class="grid grid-cols-2 gap-2">
            <div class="shimmer-bar h-11 rounded-2xl" />
            <div class="shimmer-bar h-11 rounded-2xl" />
          </div>
        </div>
      </div>

      <EmptyStateCard
        v-else-if="filteredFiles.length === 0"
        icon="i-lucide-folder-open"
        :title="t('directory.noFiles')"
        tone="yellow"
      />

      <div
        v-else
        role="region"
        :aria-label="t('directory.tabFiles')"
        class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
      >
        <article
          v-for="file in filteredFiles"
          :key="file.id"
          :class="`tone-${fileCategoryTone(file.category)}`"
          class="surface-bento surface-bento-interactive relative flex h-full flex-col justify-between gap-4 overflow-hidden rounded-3xl p-5"
        >
          <span
            class="pointer-events-none absolute -top-10 -right-10 size-28 rounded-full opacity-18 blur-2xl"
            style="background: var(--tone)"
            aria-hidden="true"
          />

          <div class="relative flex items-start justify-between gap-3">
            <div class="flex min-w-0 items-start gap-3">
              <ToneAvatarOrb
                icon="i-lucide-file-text"
                :tone="fileCategoryTone(file.category)"
                size="md"
              />
              <div class="min-w-0">
                <div class="truncate font-semibold text-[var(--lum-fg)]">
                  {{ file.label || file.originalName }}
                </div>
                <div
                  v-if="file.label && file.label !== file.originalName"
                  class="font-mono-num truncate text-xs text-[var(--lum-muted)]"
                >
                  {{ file.originalName }}
                </div>
              </div>
            </div>
            <UBadge
              :color="fileCategoryColor(file.category)"
              variant="subtle"
              size="sm"
              class="shrink-0 rounded-full"
            >
              {{ fileCategoryLabel(file.category) }}
            </UBadge>
          </div>

          <div class="relative grid grid-cols-2 gap-2">
            <div class="lum-subtile col-span-2 rounded-2xl p-2.5">
              <div
                class="text-[10px] font-semibold tracking-wide text-[var(--lum-muted)] uppercase"
              >
                {{ locale === 'en' ? 'Owner' : 'Eigentümer' }}
              </div>
              <div class="mt-0.5 truncate text-xs font-semibold text-[var(--lum-fg)]">
                {{ file.ownerName }}
              </div>
            </div>
            <div class="lum-subtile rounded-2xl p-2.5">
              <div
                class="text-[10px] font-semibold tracking-wide text-[var(--lum-muted)] uppercase"
              >
                {{ locale === 'en' ? 'Size' : 'Größe' }}
              </div>
              <div class="font-mono-num mt-0.5 text-xs font-bold text-[var(--lum-fg)]">
                {{ formatSize(file.sizeBytes) }}
              </div>
            </div>
            <div class="lum-subtile rounded-2xl p-2.5">
              <div
                class="text-[10px] font-semibold tracking-wide text-[var(--lum-muted)] uppercase"
              >
                {{ t('common.date') }}
              </div>
              <div class="font-mono-num mt-0.5 text-xs font-bold text-[var(--lum-fg)]">
                {{ file.createdAt.slice(0, 10) }}
              </div>
            </div>
          </div>

          <div class="relative flex items-center justify-end gap-1.5 pt-0.5">
            <UButton
              color="primary"
              variant="soft"
              size="sm"
              icon="i-lucide-eye"
              class="rounded-full"
              :aria-label="t('materials.preview')"
              @click="openFilePreview(file)"
            />
            <UButton
              :to="`/api/files/${file.id}`"
              external
              color="neutral"
              variant="soft"
              size="sm"
              icon="i-lucide-download"
              class="rounded-full"
              :aria-label="t('common.download')"
            />
            <UButton
              color="error"
              variant="soft"
              size="sm"
              icon="i-lucide-trash-2"
              class="rounded-full"
              :aria-label="t('common.delete')"
              @click="promptDeleteFile(file)"
            />
          </div>
        </article>
      </div>
    </template>

    <FilePreviewModal v-model:open="previewOpen" :file="previewFile" />

    <ConfirmActionModal
      v-model:open="deleteFileConfirmOpen"
      :title="t('common.confirmDeleteTitle')"
      :description="
        fileToDelete
          ? `${fileToDelete.label || fileToDelete.originalName} — ${t('common.confirmDeleteDesc')}`
          : t('common.confirmDeleteDesc')
      "
      danger
      :loading="deletingFile"
      @confirm="confirmDeleteFile"
    />

    <ConfirmActionModal
      v-model:open="deleteUserConfirmOpen"
      :title="t('common.confirmDeleteTitle')"
      :description="
        userToDelete
          ? `${userToDelete.name} (${userToDelete.email}) — ${t('common.confirmDeleteDesc')}`
          : t('common.confirmDeleteDesc')
      "
      danger
      :loading="deletingUser"
      @confirm="confirmDeleteUser"
    />

    <ConfirmActionModal
      v-model:open="deleteCompanyConfirmOpen"
      :title="t('common.confirmDeleteTitle')"
      :description="
        companyToDelete
          ? `${companyToDelete.name} (${companyToDelete.code}) — ${t('common.confirmDeleteDesc')}`
          : t('common.confirmDeleteDesc')
      "
      danger
      :loading="deletingCompany"
      @confirm="confirmDeleteCompany"
    />

    <LecturerDirectorySlideover
      v-model:open="slideoverOpen"
      :lecturer-id="selectedLecturerId"
      :companies="companies"
      @updated="loadDirectory"
    />

    <!-- Create / Edit User Modal -->
    <UModal
      v-model:open="userModalOpen"
      :title="
        editingUserId
          ? locale === 'en'
            ? 'Edit account'
            : 'Account bearbeiten'
          : t('directory.newUser')
      "
    >
      <template #body>
        <form class="space-y-4" @submit.prevent="submitCreateUser">
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <UFormField :label="t('common.name')" required>
              <UInput v-model="newUser.name" class="w-full" required />
            </UFormField>
            <UFormField :label="t('common.email')" required>
              <UInput v-model="newUser.email" type="email" class="w-full" required />
            </UFormField>
          </div>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <UFormField :label="locale === 'en' ? 'Role' : 'Rolle'" required>
              <USelect
                v-model="newUser.role"
                :items="roleOptions"
                value-key="value"
                :disabled="editingUserId === user?.id"
                class="w-full"
              />
            </UFormField>
            <UFormField
              :label="
                editingUserId
                  ? locale === 'en'
                    ? 'New password (optional)'
                    : 'Neues Passwort (optional)'
                  : t('auth.passwordLabel')
              "
              :required="!editingUserId"
            >
              <UInput
                v-model="newUser.password"
                type="password"
                :minlength="editingUserId && !newUser.password ? undefined : 8"
                :placeholder="
                  editingUserId
                    ? locale === 'en'
                      ? 'Leave blank to keep'
                      : 'Leer lassen zum Behalten'
                    : ''
                "
                class="w-full"
                :required="!editingUserId"
              />
            </UFormField>
          </div>

          <UFormField v-if="newUser.role === 'company'" :label="t('courses.company')" required>
            <USelect
              v-model="newUser.companyId"
              :items="companySelectItems"
              value-key="value"
              class="w-full"
            />
          </UFormField>

          <UFormField :label="locale === 'en' ? 'Short bio' : 'Kurzbeschreibung'">
            <UTextarea v-model="newUser.bio" :rows="2" class="w-full" />
          </UFormField>

          <template v-if="newUser.role === 'lecturer' && !editingUserId">
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <UFormField :label="t('directory.headline')">
                <UInput v-model="newUser.headline" class="w-full" />
              </UFormField>
              <UFormField :label="t('common.phone')">
                <UInput v-model="newUser.phone" class="w-full" />
              </UFormField>
            </div>
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <UFormField :label="t('courses.payoutRule')">
                <USelect
                  v-model="newUser.payoutMode"
                  :items="payoutOptions"
                  value-key="value"
                  class="w-full"
                />
              </UFormField>
              <UFormField
                :label="
                  newUser.payoutMode === 'percent'
                    ? t('courses.payoutPercent')
                    : newUser.payoutMode === 'daily'
                      ? t('courses.payoutDaily')
                      : t('courses.payoutFixed')
                "
              >
                <UInput v-model="newUser.payoutRaw" class="font-mono-num w-full" />
              </UFormField>
            </div>
          </template>
        </form>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="outline" @click="userModalOpen = false">
            {{ t('common.cancel') }}
          </UButton>
          <UButton color="primary" :loading="savingUser" @click="submitCreateUser">
            {{ editingUserId ? t('common.save') : t('common.create') }}
          </UButton>
        </div>
      </template>
    </UModal>

    <!-- Create / Edit Company Modal -->
    <UModal
      v-model:open="companyModalOpen"
      :title="editingCompanyId ? t('common.edit') : t('directory.newCompany')"
    >
      <template #body>
        <div class="space-y-4">
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <UFormField label="Code" required>
              <UInput v-model="companyForm.code" class="font-mono-num w-full uppercase" required />
            </UFormField>
            <UFormField :label="t('common.name')" required class="sm:col-span-2">
              <UInput v-model="companyForm.name" class="w-full" required />
            </UFormField>
          </div>
          <UFormField :label="t('common.description')">
            <UTextarea v-model="companyForm.description" :rows="2" class="w-full" />
          </UFormField>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <UFormField :label="t('directory.labelTone')">
              <USelect
                v-model="companyForm.labelTone"
                :items="toneOptions"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <UFormField :label="t('directory.contactPerson')" required>
              <UInput v-model="companyForm.contactPerson" class="w-full" required />
            </UFormField>
          </div>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <UFormField :label="t('common.email')" required>
              <UInput v-model="companyForm.contactEmail" type="email" class="w-full" required />
            </UFormField>
            <UFormField :label="t('common.phone')">
              <UInput v-model="companyForm.phone" class="w-full" />
            </UFormField>
          </div>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <UFormField :label="t('common.website')">
              <UInput v-model="companyForm.website" type="url" class="w-full" />
            </UFormField>
            <UFormField :label="t('common.address')">
              <UInput v-model="companyForm.address" class="w-full" />
            </UFormField>
          </div>
          <UCheckbox
            v-model="companyForm.defaultHasCredentials"
            :label="t('directory.defaultCredentials')"
          />
        </div>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="outline" @click="companyModalOpen = false">
            {{ t('common.cancel') }}
          </UButton>
          <UButton color="primary" :loading="savingCompany" @click="submitCompany">
            {{ editingCompanyId ? t('common.save') : t('common.create') }}
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
