<script setup lang="ts">
import {
  safeTone as sharedSafeTone,
  type LuminoviaTone,
  type PayoutModeType,
  type UserRole,
} from '#shared/schemas/common'
import { formatApiError } from '~/utils/error'

import type { FilterChipItem } from '~/components/molecules/GlassFilterBar.vue'
import type { PreviewableFile } from '~/components/molecules/FilePreviewModal.vue'
import type { AccountUserRow } from '~/components/organisms/DirectoryAccountsGrid.vue'
import type { DirectoryFileRow } from '~/components/organisms/DirectoryFilesGrid.vue'
import type DirectoryAccountModals from '~/components/organisms/DirectoryAccountModals.vue'

interface LecturerRow {
  id: string
  email: string
  name: string
  role?: UserRole
  isLecturer?: boolean
  canBookCourses?: boolean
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
type DirectoryTabKey = 'lecturers' | 'companies' | 'users' | 'files'

const route = useRoute()
const { locale, t, tr } = useLocale()
const { user, isAdmin, isManagement } = useAuthSession()
const toast = useToast()

const validDirectoryTabs: DirectoryTabKey[] = ['lecturers', 'companies', 'users', 'files']
const rawTab = typeof route.query.tab === 'string' ? route.query.tab : ''
const initialTab: DirectoryTabKey =
  validDirectoryTabs.includes(rawTab as DirectoryTabKey) &&
  (rawTab === 'lecturers' || rawTab === 'companies' || isManagement.value)
    ? (rawTab as DirectoryTabKey)
    : 'lecturers'
const activeTab = ref<DirectoryTabKey>(initialTab)
const search = ref(typeof route.query.search === 'string' ? route.query.search : '')

watch(
  () => [route.query.tab, route.query.search],
  ([tabVal, searchVal]) => {
    if (typeof tabVal === 'string' && validDirectoryTabs.includes(tabVal as DirectoryTabKey)) {
      if (tabVal === 'lecturers' || tabVal === 'companies' || isManagement.value) {
        activeTab.value = tabVal as DirectoryTabKey
      }
    }
    if (typeof searchVal === 'string') search.value = searchVal
  },
)
const statusFilter = ref<'all' | 'active' | 'locked'>('all')
const bookingFilter = ref<'all' | 'approved' | 'pending'>('all')
const roleFilter = ref<'all' | UserRole>('all')

const loading = ref(true)
const lecturers = ref<LecturerRow[]>([])
const companies = ref<CompanyRow[]>([])
const allUsers = ref<AccountUserRow[]>([])
const allFiles = ref<DirectoryFileRow[]>([])
const allCourses = ref<CourseOptionRow[]>([])
const directoryKpis = computed(() => [
  {
    label: t('directory.tabCompanies'),
    value: companies.value.length,
    icon: 'i-lucide-building-2',
    tone: 'blue' as const,
  },
  {
    label: tr('Dozenten & Senior', 'Lecturers & Senior'),
    value: lecturers.value.length,
    icon: 'i-lucide-graduation-cap',
    tone: 'lilac' as const,
  },
  {
    label: tr('Freigeschaltet / Aktiv', 'Approved / Active'),
    value: lecturers.value.filter((l) => l.canBookCourses !== false && l.isActive !== false).length,
    icon: 'i-lucide-badge-check',
    tone: 'mint' as const,
  },
])
const modalsRef = ref<InstanceType<typeof DirectoryAccountModals> | null>(null)

const previewOpen = ref(false)
const previewFile = ref<PreviewableFile | null>(null)
const selectedLecturerId = ref<string | null>(null)
const slideoverOpen = ref(false)

const delModal = reactive({
  open: false,
  loading: false,
  url: '',
  desc: '',
  successMsg: '',
  adminOnly: false,
})

async function loadDirectory() {
  loading.value = true
  try {
    const [lecRes, compRes, filesRes, usersRes, coursesRes] = await Promise.all([
      $fetch<LecturerRow[]>('/api/lecturers'),
      $fetch<CompanyRow[]>('/api/companies'),
      isManagement.value
        ? $fetch<DirectoryFileRow[]>('/api/files').catch(() => [])
        : Promise.resolve([]),
      isManagement.value
        ? $fetch<AccountUserRow[]>('/api/users').catch(() => [])
        : Promise.resolve([]),
      isManagement.value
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

const directoryTabs = computed(() => [
  {
    key: 'lecturers' as const,
    label: `${t('directory.tabLecturers')} (${lecturers.value.length})`,
    activeTone: 'tone-mint',
  },
  {
    key: 'companies' as const,
    label: `${t('directory.tabCompanies')} (${companies.value.length})`,
    activeTone: 'tone-blue',
  },
  ...(isManagement.value
    ? [
        {
          key: 'users' as const,
          label: `${tr('Konten', 'Accounts')} (${allUsers.value.length})`,
          activeTone: 'tone-lilac',
        },
        {
          key: 'files' as const,
          label: `${t('directory.tabFiles')} (${allFiles.value.length})`,
          activeTone: 'tone-yellow',
        },
      ]
    : []),
])

const statusSelectItems = computed(() => [
  { label: t('common.all'), value: 'all' },
  { label: tr('Aktiv', 'Active'), value: 'active' },
  { label: tr('Gesperrt', 'Locked / Blocked'), value: 'locked' },
])
const bookingSelectItems = computed(() => [
  { label: t('common.all'), value: 'all' },
  { label: t('directory.bookingActive'), value: 'approved' },
  { label: t('directory.bookingLocked'), value: 'pending' },
])
const roleSelectItems = computed(() => [
  { label: t('common.all'), value: 'all' },
  { label: t('roles.admin'), value: 'admin' },
  { label: t('roles.manager'), value: 'manager' },
  { label: t('roles.lecturer'), value: 'lecturer' },
  { label: t('roles.senior_lecturer'), value: 'senior_lecturer' },
  { label: t('roles.company'), value: 'company' },
])

const activeChips = computed<FilterChipItem[]>(() => {
  const list: FilterChipItem[] = []
  if (activeTab.value !== 'files' && statusFilter.value !== 'all') {
    const isAct = statusFilter.value === 'active'
    list.push({
      key: 'status',
      label: isAct ? tr('Aktiv', 'Active') : tr('Gesperrt', 'Locked / Blocked'),
      tone: isAct ? 'mint' : 'pink',
      icon: isAct ? 'i-lucide-check-circle' : 'i-lucide-lock',
    })
  }
  if (
    (activeTab.value === 'lecturers' || activeTab.value === 'users') &&
    bookingFilter.value !== 'all'
  ) {
    const isApp = bookingFilter.value === 'approved'
    list.push({
      key: 'booking',
      label: isApp ? t('directory.bookingActive') : t('directory.bookingLocked'),
      tone: isApp ? 'mint' : 'yellow',
      icon: 'i-lucide-calendar-check',
    })
  }
  if (activeTab.value === 'users' && roleFilter.value !== 'all') {
    list.push({
      key: 'role',
      label: t(`roles.${roleFilter.value}`),
      tone: 'blue',
      icon: 'i-lucide-shield',
    })
  }
  return list
})

function resetFilters() {
  statusFilter.value = 'all'
  bookingFilter.value = 'all'
  roleFilter.value = 'all'
}
function removeFilterChip(key: string) {
  if (key === 'status') statusFilter.value = 'all'
  if (key === 'booking') bookingFilter.value = 'all'
  if (key === 'role') roleFilter.value = 'all'
}

const filteredLecturers = computed(() => {
  const q = search.value.trim().toLowerCase()
  return lecturers.value
    .filter((l) => {
      const blocked = Boolean(l.isBlockedByCompany) || (l.blockedByCompanyIds?.length ?? 0) > 0
      return statusFilter.value === 'all'
        ? true
        : statusFilter.value === 'active'
          ? l.isActive && !blocked
          : !l.isActive || blocked
    })
    .filter((l) =>
      bookingFilter.value === 'all'
        ? true
        : bookingFilter.value === 'approved'
          ? Boolean(l.canBookCourses)
          : !l.canBookCourses,
    )
    .filter(
      (l) => !q || [l.name, l.email, l.headline, l.city].some((v) => v.toLowerCase().includes(q)),
    )
})
const filteredCompanies = computed(() => {
  const q = search.value.trim().toLowerCase()
  return companies.value
    .filter((c) =>
      statusFilter.value === 'all'
        ? true
        : statusFilter.value === 'active'
          ? c.isActive !== false
          : c.isActive === false,
    )
    .filter(
      (c) =>
        !q ||
        [c.name, c.code, c.contactPerson, c.contactEmail].some((v) => v.toLowerCase().includes(q)),
    )
})
const filteredUsers = computed(() => {
  const q = search.value.trim().toLowerCase()
  return allUsers.value
    .filter((u) =>
      statusFilter.value === 'all'
        ? true
        : statusFilter.value === 'active'
          ? u.isActive
          : !u.isActive,
    )
    .filter((u) => roleFilter.value === 'all' || u.role === roleFilter.value)
    .filter((u) => {
      if (bookingFilter.value === 'all') return true
      return (
        (u.role === 'lecturer' || u.role === 'senior_lecturer' || u.isLecturer) &&
        (bookingFilter.value === 'approved' ? Boolean(u.canBookCourses) : !u.canBookCourses)
      )
    })
    .filter(
      (u) =>
        !q ||
        [u.name, u.email, u.role, u.companyName ?? ''].some((v) => v.toLowerCase().includes(q)),
    )
})
const filteredFiles = computed(() => {
  const q = search.value.trim().toLowerCase()
  return allFiles.value.filter(
    (f) =>
      !q ||
      [f.label, f.originalName, f.ownerName, f.category].some((v) => v.toLowerCase().includes(q)),
  )
})

async function sendUserInvite(acc: AccountUserRow) {
  try {
    const res = await $fetch<{ inviteUrl: string }>(`/api/users/${acc.id}/invite`, {
      method: 'POST',
    })
    toast.add({
      color: 'success',
      title: tr('Einladungslink erstellt & gesendet.', 'Invite link queued.'),
    })
    if (res?.inviteUrl) modalsRef.value?.openInviteLink(res.inviteUrl, acc.email)
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  }
}

async function patchActiveStatus(
  url: string,
  nextActive: boolean,
  lockedTitle: string,
  unlockedTitle: string,
) {
  try {
    await $fetch(url, { method: 'PATCH', body: { isActive: nextActive } })
    clearGlobalSearchCache()
    toast.add({ color: 'success', title: nextActive ? unlockedTitle : lockedTitle })
    await loadDirectory()
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  }
}

const toggleUserStatus = (acc: AccountUserRow) =>
  patchActiveStatus(
    `/api/users/${acc.id}/status`,
    !acc.isActive,
    tr('Konto gesperrt.', 'Account locked.'),
    tr('Konto entsperrt.', 'Account unlocked.'),
  )
const toggleCompanyStatus = (comp: CompanyRow) =>
  patchActiveStatus(
    `/api/companies/${comp.id}/status`,
    comp.isActive === false,
    tr('Unternehmen gesperrt.', 'Company locked.'),
    tr('Unternehmen entsperrt.', 'Company unlocked.'),
  )

function promptDelete(url: string, label: string, successMsg: string, adminOnly = true) {
  Object.assign(delModal, {
    open: true,
    loading: false,
    url,
    desc: `${label} — ${t('common.confirmDeleteDesc')}`,
    successMsg,
    adminOnly,
  })
}
const promptDeleteUser = (acc: AccountUserRow) =>
  promptDelete(
    `/api/users/${acc.id}`,
    `${acc.name} (${acc.email})`,
    tr('Konto gelöscht.', 'Account deleted.'),
    true,
  )
const promptDeleteCompany = (comp: CompanyRow) =>
  promptDelete(
    `/api/companies/${comp.id}`,
    `${comp.name} (${comp.code})`,
    tr('Unternehmen gelöscht.', 'Company deleted.'),
    true,
  )
const promptDeleteFile = (file: DirectoryFileRow) =>
  promptDelete(
    `/api/files/${file.id}`,
    file.label || file.originalName,
    t('profile.fileDeleted'),
    false,
  )

async function executeDelete() {
  if (!delModal.url || (delModal.adminOnly && !isAdmin.value)) return
  delModal.loading = true
  try {
    await $fetch(delModal.url, { method: 'DELETE' })
    clearGlobalSearchCache()
    toast.add({ color: 'success', title: delModal.successMsg })
    delModal.open = false
    await loadDirectory()
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    delModal.loading = false
  }
}

function openFilePreview(file: DirectoryFileRow) {
  previewFile.value = file
  previewOpen.value = true
}
function openLecturer(id: string) {
  selectedLecturerId.value = id
  slideoverOpen.value = true
}

const safeTone = (tone: LuminoviaTone | undefined): LuminoviaTone => sharedSafeTone(tone, 'blue')
</script>

<template>
  <div class="space-y-6">
    <PageHeroBanner
      :eyebrow="t('directory.eyebrow')"
      :title="t('directory.title')"
      :subtitle="t('directory.subtitle')"
      :tone="
        activeTab === 'companies'
          ? 'blue'
          : activeTab === 'users'
            ? 'lilac'
            : activeTab === 'files'
              ? 'yellow'
              : 'mint'
      "
    >
      <template v-if="isManagement" #actions>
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

    <InfoDisclosureStrip
      icon="i-lucide-shield"
      :title="
        locale === 'en'
          ? '5-role matrix, dual-role lecturers & company blocks'
          : '5-Rollen-Matrix, Dual-Role-Dozenten & Unternehmens-Sperren'
      "
      :summary="
        locale === 'en'
          ? 'Admin vs. Manager permissions, Senior payout defaults (2.5k vs 2k) & privacy boundaries'
          : 'Admin- vs. Manager-Rechte, Senior-Honorare (2.500 € vs. 2.000 €) & Sperrregeln'
      "
      :items="[
        {
          icon: 'i-lucide-crown',
          label: locale === 'en' ? 'Admin vs. Manager' : 'Admin vs. Manager',
          text:
            locale === 'en'
              ? 'Only admins can delete published courses/records, edit SMTP/system settings, or reset the platform dataset.'
              : 'Nur Admins dürfen veröffentlichte Datensätze löschen, SMTP/Einstellungen ändern oder das Dataset zurücksetzen.',
        },
        {
          icon: 'i-lucide-award',
          label: locale === 'en' ? 'Dual-Role & Senior Defaults' : 'Dual-Role & Senior-Standard',
          text:
            locale === 'en'
              ? 'Management lecturers default to €0 fee (100% platform share). Standard vs. Senior rates follow company/profile rules.'
              : 'Management-Dozenten rechnen standardmäßig mit 0 € Eigenanteil (100 % Plattform-Anteil). Senior-Dozenten erhalten höhere Pauschalen.',
        },
        {
          icon: 'i-lucide-ban',
          label: locale === 'en' ? 'Company Blocks' : 'Unternehmens-Sperren',
          text:
            locale === 'en'
              ? 'Blocking hides all company courses from that lecturer immediately and notifies management.'
              : 'Eine Sperre blendet sämtliche Kurse des Unternehmens sofort für den Dozenten aus und informiert das Management.',
        },
      ]"
    />

    <section class="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
      <KpiToneTile
        v-for="kpi in directoryKpis"
        :key="kpi.label"
        :label="kpi.label"
        :value="kpi.value"
        :icon="kpi.icon"
        :tone="kpi.tone"
        mono
      />
    </section>

    <GlassFilterBar
      v-model:search="search"
      :active-count="activeChips.length"
      :chips="activeChips"
      @reset="resetFilters"
      @remove-chip="removeFilterChip"
    >
      <template #tabs>
        <button
          v-for="tab in directoryTabs"
          :key="tab.key"
          type="button"
          class="shrink-0 cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all"
          :class="
            activeTab === tab.key
              ? `${tab.activeTone} lum-pill-tone shadow-xs`
              : 'border-transparent text-[var(--lum-muted)] hover:bg-[var(--lum-surface-muted)]/70 hover:text-[var(--lum-fg)]'
          "
          @click="activeTab = tab.key"
        >
          {{ tab.label }}
        </button>
      </template>

      <template #filters>
        <UFormField v-if="activeTab !== 'files'" :label="t('common.status')">
          <USelect
            v-model="statusFilter"
            :items="statusSelectItems"
            value-key="value"
            size="sm"
            class="w-full"
          />
        </UFormField>
        <UFormField
          v-if="activeTab === 'lecturers' || activeTab === 'users'"
          :label="t('directory.canBookCourses')"
        >
          <USelect
            v-model="bookingFilter"
            :items="bookingSelectItems"
            value-key="value"
            size="sm"
            class="w-full"
          />
        </UFormField>
        <UFormField v-if="activeTab === 'users'" :label="tr('Rolle', 'Role')">
          <USelect
            v-model="roleFilter"
            :items="roleSelectItems"
            value-key="value"
            size="sm"
            class="w-full"
          />
        </UFormField>
      </template>
    </GlassFilterBar>

    <!-- Lecturers Bento Grid -->
    <DirectoryLecturersGrid
      v-if="activeTab === 'lecturers'"
      :lecturers="filteredLecturers"
      :loading="loading"
      :is-management="isManagement"
      @open="openLecturer"
    />

    <!-- Companies Bento Grid -->
    <template v-else-if="activeTab === 'companies'">
      <div v-if="loading" class="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3">
        <div v-for="n in 3" :key="n" class="tone-slate surface-bento rounded-3xl p-5">
          <div class="shimmer-bar h-20 rounded-2xl" />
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
        class="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3"
      >
        <article
          v-for="comp in filteredCompanies"
          :key="comp.id"
          :class="`tone-${safeTone(comp.labelTone)}`"
          class="surface-bento surface-bento-interactive relative flex h-full flex-col justify-between gap-4 overflow-hidden rounded-3xl p-5"
        >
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
                {{ tr('Gesperrt', 'Locked') }}
              </UBadge>
            </div>
          </div>

          <p
            v-if="comp.description"
            class="relative line-clamp-2 text-sm leading-relaxed text-[var(--lum-muted)]"
          >
            {{ comp.description }}
          </p>

          <div class="relative grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div class="lum-subtile rounded-2xl p-2.5">
              <div
                class="flex items-center gap-1 text-xs font-semibold tracking-wide text-[var(--lum-muted)] uppercase"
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
                class="flex items-center gap-1 text-xs font-semibold tracking-wide text-[var(--lum-muted)] uppercase"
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
            <UBadge v-else color="neutral" variant="subtle" size="sm" class="rounded-full">{{
              tr('Zugangsdaten pro Kurs', 'Per-course access')
            }}</UBadge>

            <div v-if="isManagement" class="flex items-center gap-1.5">
              <UButton
                color="primary"
                variant="soft"
                size="xs"
                icon="i-lucide-user-plus"
                class="rounded-full"
                :aria-label="
                  tr(
                    'Account für Unternehmen anlegen & E-Mail senden',
                    'Create company account & send email',
                  )
                "
                :title="
                  tr(
                    'Account für Unternehmen anlegen & E-Mail senden',
                    'Create company account & send email',
                  )
                "
                @click="modalsRef?.openCreateUserForCompany(comp)"
              />
              <UButton
                :color="comp.isActive === false ? 'success' : 'warning'"
                variant="soft"
                size="xs"
                :icon="comp.isActive === false ? 'i-lucide-lock-open' : 'i-lucide-lock'"
                class="rounded-full"
                :aria-label="
                  comp.isActive === false ? tr('Entsperren', 'Unlock') : tr('Sperren', 'Lock')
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
                v-if="isAdmin"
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

    <!-- Management Accounts Tab -->
    <template v-else-if="activeTab === 'users' && isManagement">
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

    <!-- Management All Files Bento Grid -->
    <template v-else-if="activeTab === 'files' && isManagement">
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
      v-model:open="delModal.open"
      :title="t('common.confirmDeleteTitle')"
      :description="delModal.desc"
      danger
      :loading="delModal.loading"
      @confirm="executeDelete"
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
