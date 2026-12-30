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

interface LecturerRow {
  id: string
  email: string
  name: string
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
const { isAdmin } = useAuthSession()
const toast = useToast()

const SENTINEL_NONE = '__none__'

const activeTab = ref<'lecturers' | 'companies' | 'files'>('lecturers')
const search = ref('')
const loading = ref(true)
const lecturers = ref<LecturerRow[]>([])
const companies = ref<CompanyRow[]>([])
const allFiles = ref<DirectoryFileRow[]>([])

const fileToDelete = ref<DirectoryFileRow | null>(null)
const deleteFileConfirmOpen = ref(false)
const deletingFile = ref(false)

const selectedLecturerId = ref<string | null>(null)
const slideoverOpen = ref(false)

// Account modal
const userModalOpen = ref(false)
const savingUser = ref(false)
const newUser = reactive({
  name: '',
  email: '',
  role: 'lecturer' as UserRole,
  password: '',
  companyId: SENTINEL_NONE,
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
    const [lecRes, compRes, filesRes] = await Promise.all([
      $fetch<LecturerRow[]>('/api/lecturers'),
      $fetch<CompanyRow[]>('/api/companies'),
      isAdmin.value
        ? $fetch<DirectoryFileRow[]>('/api/files').catch(() => [])
        : Promise.resolve([]),
    ])
    lecturers.value = Array.isArray(lecRes) ? lecRes : []
    companies.value = Array.isArray(compRes) ? compRes : []
    allFiles.value = Array.isArray(filesRes) ? filesRes : []
  } catch {
    lecturers.value = []
    companies.value = []
    allFiles.value = []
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

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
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
  newUser.name = ''
  newUser.email = ''
  newUser.role = 'lecturer'
  newUser.password = ''
  newUser.companyId = companies.value[0]?.id ?? SENTINEL_NONE
  newUser.headline = ''
  newUser.phone = ''
  newUser.payoutMode = 'percent'
  newUser.payoutRaw = '50'
  userModalOpen.value = true
}

async function submitCreateUser() {
  let payoutValue: number | undefined
  if (newUser.role === 'lecturer') {
    if (newUser.payoutMode === 'percent') {
      const n = Number(newUser.payoutRaw.replace(',', '.'))
      if (!Number.isFinite(n) || n < 0 || n > 100) {
        toast.add({ color: 'error', title: 'Invalid percentage' })
        return
      }
      payoutValue = Math.round(n * 100)
    } else {
      const res = euroToCentsSchema.safeParse(newUser.payoutRaw)
      if (!res.success) {
        toast.add({ color: 'error', title: 'Invalid euro amount' })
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
        companyId:
          newUser.role === 'company' && newUser.companyId !== SENTINEL_NONE
            ? newUser.companyId
            : null,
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
        class="flex flex-wrap items-center gap-1.5 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] p-1.5"
      >
        <button
          type="button"
          class="cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold transition-colors"
          :class="
            activeTab === 'lecturers'
              ? 'bg-[var(--lum-accent)] text-[var(--lum-primary)]'
              : 'text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
          "
          @click="activeTab = 'lecturers'"
        >
          {{ t('directory.tabLecturers') }} ({{ lecturers.length }})
        </button>
        <button
          type="button"
          class="cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold transition-colors"
          :class="
            activeTab === 'companies'
              ? 'bg-[var(--lum-accent)] text-[var(--lum-primary)]'
              : 'text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
          "
          @click="activeTab = 'companies'"
        >
          {{ t('directory.tabCompanies') }} ({{ companies.length }})
        </button>
        <button
          v-if="isAdmin"
          type="button"
          class="cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold transition-colors"
          :class="
            activeTab === 'files'
              ? 'bg-[var(--lum-accent)] text-[var(--lum-primary)]'
              : 'text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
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

    <!-- Lecturers Table -->
    <template v-if="activeTab === 'lecturers'">
      <div v-if="loading" class="lum-card space-y-3 p-5">
        <div v-for="n in 4" :key="n" class="shimmer-bar h-11 rounded-xl" />
      </div>

      <div
        v-else
        tabindex="0"
        role="region"
        :aria-label="t('directory.tabLecturers')"
        class="lum-table-region lum-card"
      >
        <table class="w-full min-w-[700px] border-collapse text-left text-sm">
          <thead class="border-b border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)]">
            <tr>
              <th
                class="px-4 py-3 text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ t('common.name') }}
              </th>
              <th
                class="px-4 py-3 text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ t('directory.headline') }}
              </th>
              <th
                v-if="isAdmin"
                class="px-4 py-3 text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ t('courses.payoutRule') }}
              </th>
              <th
                class="px-4 py-3 text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ t('directory.ratingsHeading') }}
              </th>
              <th
                class="px-4 py-3 text-right text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ t('finance.coursesCount') }}
              </th>
              <th
                class="px-4 py-3 text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ t('common.status') }}
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[var(--lum-hairline)]">
            <tr
              v-for="lec in filteredLecturers"
              :key="lec.id"
              class="cursor-pointer transition-colors hover:bg-[var(--lum-surface-muted)]/70"
              @click="openLecturer(lec.id)"
            >
              <td class="px-4 py-3">
                <button type="button" class="cursor-pointer text-left">
                  <div class="font-semibold text-[var(--lum-primary)] hover:underline">
                    {{ lec.name }}
                  </div>
                  <div class="font-mono-num text-xs text-[var(--lum-muted)]">{{ lec.email }}</div>
                </button>
              </td>
              <td class="px-4 py-3 text-xs text-[var(--lum-fg)]">
                {{ lec.headline || '—' }}
              </td>
              <td
                v-if="isAdmin"
                class="font-mono-num px-4 py-3 text-xs font-semibold text-[var(--lum-fg)]"
              >
                {{
                  lec.payoutMode && typeof lec.payoutValue === 'number'
                    ? formatPayoutRule(lec.payoutMode, lec.payoutValue, locale)
                    : '—'
                }}
              </td>
              <td class="px-4 py-3">
                <StarRatingInput :model-value="lec.avgRating ?? 0" readonly size="sm" />
              </td>
              <td class="font-mono-num px-4 py-3 text-right font-semibold text-[var(--lum-fg)]">
                {{ lec.assignedCoursesCount }}
              </td>
              <td class="px-4 py-3">
                <UBadge
                  v-if="lec.isBlockedByCompany || (lec.blockedByCompanyIds?.length ?? 0) > 0"
                  color="error"
                  variant="subtle"
                  size="sm"
                  icon="i-lucide-ban"
                >
                  {{ t('directory.blockedBadge') }}
                  <span v-if="isAdmin && lec.blockedByCompanyIds">
                    ({{ lec.blockedByCompanyIds.length }})
                  </span>
                </UBadge>
                <UBadge v-else color="success" variant="subtle" size="sm">
                  {{ locale === 'en' ? 'Active' : 'Aktiv' }}
                </UBadge>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <!-- Companies Table -->
    <template v-else-if="activeTab === 'companies'">
      <div v-if="loading" class="lum-card space-y-3 p-5">
        <div v-for="n in 3" :key="n" class="shimmer-bar h-11 rounded-xl" />
      </div>

      <div
        v-else
        tabindex="0"
        role="region"
        :aria-label="t('directory.tabCompanies')"
        class="lum-table-region lum-card"
      >
        <table class="w-full min-w-[680px] border-collapse text-left text-sm">
          <thead class="border-b border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)]">
            <tr>
              <th
                class="px-4 py-3 text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ t('courses.company') }}
              </th>
              <th
                class="px-4 py-3 text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ t('directory.contactPerson') }}
              </th>
              <th
                class="px-4 py-3 text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ t('common.email') }}
              </th>
              <th
                class="px-4 py-3 text-right text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ t('finance.coursesCount') }}
              </th>
              <th
                v-if="isAdmin"
                class="px-4 py-3 text-right text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ t('common.actions') }}
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[var(--lum-hairline)]">
            <tr v-for="comp in filteredCompanies" :key="comp.id">
              <td class="px-4 py-3">
                <CompanyToneBadge :name="comp.name" :code="comp.code" :tone="comp.labelTone" />
              </td>
              <td class="px-4 py-3 font-medium text-[var(--lum-fg)]">
                {{ comp.contactPerson }}
              </td>
              <td class="font-mono-num px-4 py-3 text-xs text-[var(--lum-muted)]">
                {{ comp.contactEmail }}
              </td>
              <td class="font-mono-num px-4 py-3 text-right font-semibold text-[var(--lum-fg)]">
                {{ comp.courseCount }}
              </td>
              <td v-if="isAdmin" class="px-4 py-3 text-right">
                <UButton
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  icon="i-lucide-pencil"
                  @click="openEditCompany(comp)"
                >
                  {{ t('common.edit') }}
                </UButton>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <!-- Admin All Files Table -->
    <template v-else-if="activeTab === 'files' && isAdmin">
      <div v-if="loading" class="lum-card space-y-3 p-5">
        <div v-for="n in 4" :key="n" class="shimmer-bar h-11 rounded-xl" />
      </div>

      <EmptyStateCard
        v-else-if="filteredFiles.length === 0"
        icon="i-lucide-folder-open"
        :title="t('directory.noFiles')"
      />

      <div
        v-else
        tabindex="0"
        role="region"
        :aria-label="t('directory.tabFiles')"
        class="lum-table-region lum-card"
      >
        <table class="w-full min-w-[780px] border-collapse text-left text-sm">
          <thead class="border-b border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)]">
            <tr>
              <th
                class="px-4 py-3 text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ t('profile.fileLabel') }}
              </th>
              <th
                class="px-4 py-3 text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ locale === 'en' ? 'Owner' : 'Eigentümer' }}
              </th>
              <th
                class="px-4 py-3 text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ t('profile.fileCategory') }}
              </th>
              <th
                class="px-4 py-3 text-right text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ locale === 'en' ? 'Size' : 'Größe' }}
              </th>
              <th
                class="px-4 py-3 text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ t('common.date') }}
              </th>
              <th
                class="px-4 py-3 text-right text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ t('common.actions') }}
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[var(--lum-hairline)]">
            <tr v-for="file in filteredFiles" :key="file.id">
              <td class="px-4 py-3">
                <div class="flex items-center gap-2.5">
                  <UIcon
                    name="i-lucide-file-text"
                    class="size-4 shrink-0 text-[var(--lum-primary)]"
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
              </td>
              <td class="px-4 py-3 text-xs font-medium text-[var(--lum-fg)]">
                {{ file.ownerName }}
              </td>
              <td class="px-4 py-3">
                <UBadge :color="fileCategoryColor(file.category)" variant="subtle" size="sm">
                  {{ fileCategoryLabel(file.category) }}
                </UBadge>
              </td>
              <td class="font-mono-num px-4 py-3 text-right text-xs text-[var(--lum-muted)]">
                {{ formatSize(file.sizeBytes) }}
              </td>
              <td class="font-mono-num px-4 py-3 text-xs text-[var(--lum-muted)]">
                {{ file.createdAt.slice(0, 10) }}
              </td>
              <td class="px-4 py-3 text-right">
                <div class="inline-flex items-center gap-1">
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
                    color="error"
                    variant="ghost"
                    size="xs"
                    icon="i-lucide-trash-2"
                    :aria-label="t('common.delete')"
                    @click="promptDeleteFile(file)"
                  />
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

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

    <LecturerDirectorySlideover
      v-model:open="slideoverOpen"
      :lecturer-id="selectedLecturerId"
      :companies="companies"
      @updated="loadDirectory"
    />

    <!-- Create User Modal -->
    <UModal v-model:open="userModalOpen" :title="t('directory.newUser')">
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
                class="w-full"
              />
            </UFormField>
            <UFormField :label="t('auth.passwordLabel')" required>
              <UInput
                v-model="newUser.password"
                type="password"
                minlength="8"
                class="w-full"
                required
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

          <template v-if="newUser.role === 'lecturer'">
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
            {{ t('common.create') }}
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
