<script setup lang="ts">
import { LUMINOVIA_TONES, type LuminoviaTone, type PayoutModeType } from '#shared/schemas/common'
import { formatPayoutRule } from '#shared/utils/money'
import { formatApiError } from '~/utils/error'

import type { AccountUserRow } from '~/components/organisms/DirectoryAccountsGrid.vue'
import type { DirectoryFileRow } from '~/components/organisms/DirectoryFilesGrid.vue'
import type { PreviewableFile } from '~/components/molecules/FilePreviewModal.vue'
import type DirectoryAccountModals from '~/components/organisms/DirectoryAccountModals.vue'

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

interface CourseOptionRow {
  id: string
  courseCode: string
  title: string
}

const { locale, t } = useLocale()
const { user, isAdmin } = useAuthSession()
const toast = useToast()

const activeTab = ref<'lecturers' | 'companies' | 'users' | 'files'>('lecturers')
const search = ref('')
const loading = ref(true)
const lecturers = ref<LecturerRow[]>([])
const companies = ref<CompanyRow[]>([])
const allUsers = ref<AccountUserRow[]>([])
const allFiles = ref<DirectoryFileRow[]>([])
const allCourses = ref<CourseOptionRow[]>([])

const modalsRef = ref<InstanceType<typeof DirectoryAccountModals> | null>(null)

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

async function loadDirectory() {
  loading.value = true
  try {
    const [lecRes, compRes, filesRes, usersRes, coursesRes] = await Promise.all([
      $fetch<LecturerRow[]>('/api/lecturers'),
      $fetch<CompanyRow[]>('/api/companies'),
      isAdmin.value
        ? $fetch<DirectoryFileRow[]>('/api/files').catch(() => [])
        : Promise.resolve([]),
      isAdmin.value ? $fetch<AccountUserRow[]>('/api/users').catch(() => []) : Promise.resolve([]),
      isAdmin.value
        ? $fetch<CourseOptionRow[]>('/api/courses').catch(() => [])
        : Promise.resolve([]),
    ])
    lecturers.value = Array.isArray(lecRes) ? lecRes : []
    companies.value = Array.isArray(compRes) ? compRes : []
    allFiles.value = Array.isArray(filesRes) ? filesRes.filter((f) => f.category !== 'avatar') : []
    allUsers.value = Array.isArray(usersRes) ? usersRes : []
    allCourses.value = Array.isArray(coursesRes) ? coursesRes : []
  } catch {
    lecturers.value = []
    companies.value = []
    allFiles.value = []
    allUsers.value = []
    allCourses.value = []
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

async function sendUserInvite(acc: AccountUserRow) {
  try {
    const res = await $fetch<{ inviteUrl: string }>(`/api/users/${acc.id}/invite`, {
      method: 'POST',
    })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Invite link queued.' : 'Einladungslink erstellt & gesendet.',
    })
    if (res?.inviteUrl) modalsRef.value?.openInviteLink(res.inviteUrl, acc.email)
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  }
}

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
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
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
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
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
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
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
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    deletingCompany.value = false
  }
}

function openFilePreview(file: DirectoryFileRow) {
  previewFile.value = file
  previewOpen.value = true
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
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    deletingFile.value = false
  }
}

const LECTURER_TONES: readonly LuminoviaTone[] = ['mint', 'blue', 'lilac', 'sky', 'peach', 'yellow']

function lecturerTone(index: number): LuminoviaTone {
  return LECTURER_TONES[index % LECTURER_TONES.length] ?? 'mint'
}

function safeTone(tone: LuminoviaTone | undefined): LuminoviaTone {
  return tone && LUMINOVIA_TONES.includes(tone) ? tone : 'blue'
}

function openLecturer(id: string) {
  selectedLecturerId.value = id
  slideoverOpen.value = true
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
          @click="modalsRef?.openCreateCompany()"
        >
          {{ t('directory.newCompany') }}
        </UButton>
        <UButton
          class="btn-brand-gradient"
          icon="i-lucide-plus"
          @click="modalsRef?.openCreateUser()"
        >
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
                @click="modalsRef?.openEditCompany(comp)"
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
        @edit-user="(acc) => modalsRef?.openEditUser(acc)"
        @send-invite="sendUserInvite"
        @toggle-status="toggleUserStatus"
        @delete-user="promptDeleteUser"
      />
    </template>

    <!-- Admin All Files Bento Grid -->
    <template v-else-if="activeTab === 'files' && isAdmin">
      <DirectoryFilesGrid
        :files="filteredFiles"
        :loading="loading"
        @preview="openFilePreview"
        @edit="(file) => modalsRef?.openEditFile(file)"
        @delete="promptDeleteFile"
      />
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

    <DirectoryAccountModals
      ref="modalsRef"
      :companies="companies"
      :courses="allCourses"
      :current-user-id="user?.id ?? ''"
      @saved="loadDirectory"
    />
  </div>
</template>
