<script setup lang="ts">
import {
  LUMINOVIA_TONES,
  buildLabelToneMap,
  resolveLabelTone as sharedResolveLabelTone,
  type LuminoviaTone,
} from '#shared/schemas/common'
import type { ChangeRequestType } from '#shared/schemas/courses'
import type { FilterChipItem } from '~/components/molecules/GlassFilterBar.vue'
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'
import type {
  WizardCompanyOption,
  WizardLabelOption,
  WizardLecturerOption,
  WizardTemplateOption,
} from '~/components/organisms/CourseWizardModal.vue'
import { formatApiError } from '~/utils/error'

const route = useRoute()
const { locale, t } = useLocale()
const { user, isManagement, isCompany, isLecturer, isDualLecturer } = useAuthSession()
const toast = useToast()

const activeTab = ref<'current' | 'upcoming' | 'past' | 'draft' | 'all' | 'templates'>('all')
const managementScope = ref<'all' | 'mine'>('all')
const search = ref(typeof route.query.search === 'string' ? route.query.search : '')
watch(
  () => route.query.search,
  (val) => {
    if (typeof val === 'string') search.value = val
  },
)
const selectedCompanyId = ref<string>('all')
const selectedLabel = ref<string>('all')
const selectedClassName = ref<string>('all')

const courses = ref<CourseItem[]>([])
const templates = ref<WizardTemplateOption[]>([])
const companies = ref<WizardCompanyOption[]>([])
const lecturers = ref<WizardLecturerOption[]>([])
const labels = ref<WizardLabelOption[]>([])
const loading = ref(true)

const selectedCourse = ref<CourseItem | null>(null)
const detailOpen = ref(false)
const changeRequestPrefill = ref<{
  courseId?: string | null
  lecturerId?: string | null
  requestType?: ChangeRequestType
} | null>(null)

function openChangeRequest(payload: {
  courseId: string
  lecturerId: string | null
  requestType: 'remove_lecturer' | 'cancel_course'
}) {
  detailOpen.value = false
  changeRequestPrefill.value = payload
}

const wizardOpen = ref(false)
const editingCourse = ref<CourseItem | null>(null)
const editingTemplate = ref<WizardTemplateOption | null>(null)
const templateOnlyModal = ref(false)
const initialTemplate = ref<WizardTemplateOption | null>(null)

const deleteTplOpen = ref(false)
const deleteTplTarget = ref<WizardTemplateOption | null>(null)
const deletingTpl = ref(false)

// Labels Manager Modal
const labelsModalOpen = ref(false)
const newLabelName = ref('')
const newLabelTone = ref<LuminoviaTone>('blue')
const creatingLabel = ref(false)
const deletingLabelId = ref<string | null>(null)

const canManage = computed(() => isManagement.value || isCompany.value)

const tabs = computed(() => {
  const base: Array<{ key: typeof activeTab.value; label: string }> = [
    { key: 'current', label: t('courses.tabCurrent') },
    { key: 'upcoming', label: t('courses.tabUpcoming') },
    { key: 'past', label: t('courses.tabPast') },
  ]
  if (canManage.value) {
    base.push({ key: 'draft', label: t('courses.tabDrafts') })
  }
  base.push({ key: 'all', label: t('courses.tabAll') })
  if (canManage.value) {
    base.push({ key: 'templates', label: t('courses.tabTemplates') })
  }
  return base
})

async function loadLabels() {
  try {
    const res = await $fetch<WizardLabelOption[]>('/api/labels')
    labels.value = Array.isArray(res) ? res : []
  } catch {
    labels.value = []
  }
}

async function loadAll() {
  loading.value = true
  try {
    const courseQuery = isLecturer.value
      ? { scope: 'mine' }
      : isManagement.value && isDualLecturer.value && managementScope.value === 'mine'
        ? { scope: 'mine' }
        : undefined
    const reqs: Promise<unknown>[] = [
      $fetch<CourseItem[]>('/api/courses', { query: courseQuery }),
      $fetch<WizardLabelOption[]>('/api/labels').catch(() => []),
    ]
    if (canManage.value) {
      reqs.push(
        $fetch<WizardTemplateOption[]>('/api/templates').catch(() => []),
        $fetch<WizardCompanyOption[]>('/api/companies').catch(() => []),
        $fetch<WizardLecturerOption[]>('/api/lecturers').catch(() => []),
      )
    }
    const [cRes, lblRes, tRes, coRes, lRes] = await Promise.all(reqs)
    courses.value = Array.isArray(cRes) ? (cRes as CourseItem[]) : []
    labels.value = Array.isArray(lblRes) ? (lblRes as WizardLabelOption[]) : []
    if (canManage.value) {
      templates.value = Array.isArray(tRes) ? (tRes as WizardTemplateOption[]) : []
      companies.value = Array.isArray(coRes) ? (coRes as WizardCompanyOption[]) : []
      lecturers.value = Array.isArray(lRes) ? (lRes as WizardLecturerOption[]) : []
    }
    if (selectedCourse.value) {
      const refreshed = courses.value.find((c) => c.id === selectedCourse.value?.id)
      if (refreshed) selectedCourse.value = refreshed
    }
  } catch {
    courses.value = []
  } finally {
    loading.value = false
  }
}

watch(managementScope, () => {
  loadAll()
})

async function applyRouteActions() {
  if (!canManage.value) return
  if (route.query.new === '1') {
    openCreateWizard()
    return
  }
  const editId = typeof route.query.edit === 'string' ? route.query.edit : null
  if (!editId) return
  if (isManagement.value && isDualLecturer.value && managementScope.value === 'mine') {
    managementScope.value = 'all'
    await loadAll()
  }
  activeTab.value = 'all'
  const target = courses.value.find((c) => c.id === editId)
  if (target) openEditWizard(target)
}

watch(
  () => route.query.edit,
  () => {
    void applyRouteActions()
  },
)

onMounted(async () => {
  await loadAll()
  await applyRouteActions()
})

const labelToneMap = computed<Record<string, LuminoviaTone>>(() => buildLabelToneMap(labels.value))
const resolveLabelTone = (name: string): LuminoviaTone =>
  sharedResolveLabelTone(name, labelToneMap.value)

const companyFilters = computed(() => {
  const seen = new Map<string, { id: string; code: string; name: string; tone: LuminoviaTone }>()
  for (const co of companies.value) {
    seen.set(co.id, { id: co.id, code: co.code, name: co.name, tone: co.labelTone })
  }
  for (const c of courses.value) {
    if (!seen.has(c.companyId)) {
      seen.set(c.companyId, {
        id: c.companyId,
        code: c.companyCode,
        name: c.companyName,
        tone: c.companyTone,
      })
    }
  }
  return Array.from(seen.values())
})

const labelFilters = computed<string[]>(() => {
  const seen = new Map<string, string>()
  for (const l of labels.value) seen.set(l.name.toLowerCase(), l.name)
  for (const c of courses.value) {
    for (const lbl of c.labels ?? []) {
      if (!seen.has(lbl.toLowerCase())) seen.set(lbl.toLowerCase(), lbl)
    }
  }
  for (const tpl of templates.value) {
    for (const lbl of tpl.labels ?? []) {
      if (!seen.has(lbl.toLowerCase())) seen.set(lbl.toLowerCase(), lbl)
    }
  }
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b))
})

const classFilters = computed<string[]>(() => {
  const seen = new Set<string>()
  for (const c of courses.value) {
    if (c.className?.trim()) seen.add(c.className.trim())
  }
  for (const tpl of templates.value) {
    if (tpl.className?.trim()) seen.add(tpl.className.trim())
  }
  return Array.from(seen).sort((a, b) => a.localeCompare(b))
})

const companySelectItems = computed(() => [
  { label: `${t('common.all')} (${t('courses.company')})`, value: 'all' },
  ...companyFilters.value.map((c) => ({ label: `${c.code} · ${c.name}`, value: c.id })),
])

const labelSelectItems = computed(() => [
  { label: `${t('common.all')} (${t('courses.labels')})`, value: 'all' },
  ...labelFilters.value.map((name) => ({ label: name, value: name })),
])

const classSelectItems = computed(() => [
  { label: `${t('common.all')} (${t('courses.className')})`, value: 'all' },
  ...classFilters.value.map((cls) => ({ label: cls, value: cls })),
])

const activeChips = computed<FilterChipItem[]>(() => {
  const list: FilterChipItem[] = []
  if (selectedCompanyId.value !== 'all') {
    const comp = companyFilters.value.find((c) => c.id === selectedCompanyId.value)
    if (comp) {
      list.push({
        key: 'company',
        label: `${comp.code} · ${comp.name}`,
        tone: comp.tone,
        icon: 'i-lucide-building-2',
      })
    }
  }
  if (selectedLabel.value !== 'all') {
    list.push({
      key: 'label',
      label: selectedLabel.value,
      tone: resolveLabelTone(selectedLabel.value),
      icon: 'i-lucide-tag',
    })
  }
  if (selectedClassName.value !== 'all') {
    list.push({
      key: 'class',
      label: `${locale.value === 'en' ? 'Class' : 'Klasse'}: ${selectedClassName.value}`,
      tone: 'sky',
      icon: 'i-lucide-users',
    })
  }
  return list
})

function resetFilters() {
  selectedCompanyId.value = 'all'
  selectedLabel.value = 'all'
  selectedClassName.value = 'all'
}

function removeFilterChip(key: string) {
  if (key === 'company') selectedCompanyId.value = 'all'
  if (key === 'label') selectedLabel.value = 'all'
  if (key === 'class') selectedClassName.value = 'all'
}

const filteredCourses = computed(() => {
  const q = search.value.trim().toLowerCase()
  return courses.value
    .filter((c) => {
      if (activeTab.value === 'current') return c.timeline === 'current' && c.status !== 'draft'
      if (activeTab.value === 'upcoming') return c.timeline === 'upcoming' && c.status !== 'draft'
      if (activeTab.value === 'past') return c.timeline === 'past' && c.status !== 'draft'
      if (activeTab.value === 'draft') return c.status === 'draft'
      return true
    })
    .filter((c) => selectedCompanyId.value === 'all' || c.companyId === selectedCompanyId.value)
    .filter(
      (c) =>
        selectedLabel.value === 'all' ||
        (c.labels ?? []).some((l) => l.toLowerCase() === selectedLabel.value.toLowerCase()),
    )
    .filter(
      (c) =>
        selectedClassName.value === 'all' || (c.className ?? '').trim() === selectedClassName.value,
    )
    .filter((c) => {
      if (!q) return true
      return (
        c.title.toLowerCase().includes(q) ||
        c.courseCode.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.companyName.toLowerCase().includes(q) ||
        (c.className ?? '').toLowerCase().includes(q) ||
        (c.labels ?? []).some((l) => l.toLowerCase().includes(q)) ||
        (c.lecturerName ?? '').toLowerCase().includes(q)
      )
    })
    .slice()
    .sort((a, b) => b.firstStartDate.localeCompare(a.firstStartDate))
})

const filteredTemplates = computed(() => {
  const q = search.value.trim().toLowerCase()
  return templates.value
    .filter((tpl) => selectedCompanyId.value === 'all' || tpl.companyId === selectedCompanyId.value)
    .filter(
      (tpl) =>
        selectedLabel.value === 'all' ||
        (tpl.labels ?? []).some((l) => l.toLowerCase() === selectedLabel.value.toLowerCase()),
    )
    .filter(
      (tpl) =>
        selectedClassName.value === 'all' ||
        (tpl.className ?? '').trim() === selectedClassName.value,
    )
    .filter((tpl) => {
      if (!q) return true
      return (
        tpl.title.toLowerCase().includes(q) ||
        tpl.description.toLowerCase().includes(q) ||
        tpl.companyName.toLowerCase().includes(q) ||
        (tpl.className ?? '').toLowerCase().includes(q) ||
        (tpl.labels ?? []).some((l) => l.toLowerCase().includes(q))
      )
    })
})

function openCourse(course: CourseItem) {
  selectedCourse.value = course
  detailOpen.value = true
}

function openCreateWizard() {
  editingCourse.value = null
  editingTemplate.value = null
  templateOnlyModal.value = false
  initialTemplate.value = null
  wizardOpen.value = true
}

function openEditWizard(course: CourseItem) {
  detailOpen.value = false
  editingCourse.value = course
  editingTemplate.value = null
  templateOnlyModal.value = false
  initialTemplate.value = null
  wizardOpen.value = true
}

function openCreateTemplate() {
  editingCourse.value = null
  editingTemplate.value = null
  templateOnlyModal.value = true
  initialTemplate.value = null
  wizardOpen.value = true
}

function openEditTemplate(tpl: WizardTemplateOption) {
  editingCourse.value = null
  editingTemplate.value = tpl
  templateOnlyModal.value = true
  initialTemplate.value = null
  wizardOpen.value = true
}

function useTemplate(tpl: WizardTemplateOption) {
  editingCourse.value = null
  editingTemplate.value = null
  templateOnlyModal.value = false
  initialTemplate.value = tpl
  wizardOpen.value = true
}

function confirmDeleteTemplate(tpl: WizardTemplateOption) {
  deleteTplTarget.value = tpl
  deleteTplOpen.value = true
}

async function handleDeleteTemplate() {
  if (!deleteTplTarget.value) return
  deletingTpl.value = true
  try {
    await $fetch(`/api/templates/${deleteTplTarget.value.id}`, { method: 'DELETE' })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Template deleted.' : 'Vorlage gelöscht.',
    })
    deleteTplOpen.value = false
    deleteTplTarget.value = null
    await loadAll()
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    deletingTpl.value = false
  }
}

function canDeleteLabel(lbl: WizardLabelOption): boolean {
  if (isManagement.value) return true
  if (isCompany.value && user.value?.companyId) return lbl.companyId === user.value.companyId
  return false
}

async function handleCreateLabel() {
  const name = newLabelName.value.trim()
  if (!name) return
  creatingLabel.value = true
  try {
    await $fetch('/api/labels', {
      method: 'POST',
      body: { name, tone: newLabelTone.value },
    })
    newLabelName.value = ''
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Label created.' : 'Label angelegt.',
    })
    await loadLabels()
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    creatingLabel.value = false
  }
}

async function handleDeleteLabel(id: string) {
  deletingLabelId.value = id
  try {
    await $fetch(`/api/labels/${id}`, { method: 'DELETE' })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Label deleted.' : 'Label gelöscht.',
    })
    await loadLabels()
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    deletingLabelId.value = null
  }
}
</script>

<template>
  <div class="space-y-6">
    <PageHeroBanner
      :eyebrow="t('courses.eyebrow')"
      :title="t('courses.title')"
      :subtitle="t('courses.subtitle')"
      tone="blue"
    >
      <template #actions>
        <div class="flex flex-wrap items-center gap-2">
          <!-- Dual-Role Scope Toggle Pill for Management + Lecturer -->
          <div
            v-if="isManagement && isDualLecturer"
            class="lum-glass-pill inline-flex items-center gap-1 rounded-full p-1"
          >
            <button
              type="button"
              class="cursor-pointer rounded-full px-3 py-1 text-xs font-semibold transition-all"
              :class="
                managementScope === 'all'
                  ? 'bg-[var(--lum-primary)] text-[var(--lum-primary-fg)] shadow-xs'
                  : 'text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
              "
              @click="managementScope = 'all'"
            >
              {{ t('courses.scopeAll') }}
            </button>
            <button
              type="button"
              class="cursor-pointer rounded-full px-3 py-1 text-xs font-semibold transition-all"
              :class="
                managementScope === 'mine'
                  ? 'bg-[var(--lum-primary)] text-[var(--lum-primary-fg)] shadow-xs'
                  : 'text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
              "
              @click="managementScope = 'mine'"
            >
              {{ t('courses.scopeMine') }}
            </button>
          </div>

          <template v-if="canManage">
            <UButton
              v-if="activeTab === 'templates'"
              color="neutral"
              variant="outline"
              icon="i-lucide-bookmark-plus"
              class="rounded-full"
              @click="openCreateTemplate"
            >
              {{ locale === 'en' ? 'New template' : 'Vorlage anlegen' }}
            </UButton>
            <UButton class="btn-brand-gradient" icon="i-lucide-plus" @click="openCreateWizard">
              {{ t('courses.newCourse') }}
            </UButton>
          </template>
        </div>
      </template>
    </PageHeroBanner>

    <ChangeRequestsPanel
      v-if="isManagement || isCompany"
      :prefill="changeRequestPrefill"
      @resolved="loadAll"
      @clear-prefill="changeRequestPrefill = null"
    />

    <!-- Sleek Frosted Glass Filter Toolbar -->
    <GlassFilterBar
      v-model:search="search"
      :active-count="activeChips.length"
      :chips="activeChips"
      @reset="resetFilters"
      @remove-chip="removeFilterChip"
    >
      <template #tabs>
        <button
          v-for="tab in tabs"
          :key="tab.key"
          type="button"
          class="shrink-0 cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)]/40 focus-visible:outline-none"
          :class="
            activeTab === tab.key
              ? 'bg-[var(--lum-accent)] text-[var(--lum-primary)] shadow-xs'
              : 'text-[var(--lum-muted)] hover:bg-[var(--lum-surface-muted)]/70 hover:text-[var(--lum-fg)]'
          "
          @click="activeTab = tab.key"
        >
          {{ tab.label }}
        </button>
      </template>

      <template v-if="canManage" #actions>
        <button
          type="button"
          class="lum-glass-pill inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold text-[var(--lum-fg)] focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none"
          @click="labelsModalOpen = true"
        >
          <UIcon
            name="i-lucide-tags"
            class="size-3.5 text-[var(--lum-primary)]"
            aria-hidden="true"
          />
          <span>Labels</span>
        </button>
      </template>

      <template #filters>
        <UFormField v-if="companyFilters.length > 1" :label="t('courses.company')">
          <USelect
            v-model="selectedCompanyId"
            :items="companySelectItems"
            value-key="value"
            size="sm"
            class="w-full"
          />
        </UFormField>

        <UFormField :label="t('courses.labels')">
          <USelect
            v-model="selectedLabel"
            :items="labelSelectItems"
            value-key="value"
            size="sm"
            class="w-full"
          />
        </UFormField>

        <UFormField :label="t('courses.className')">
          <USelect
            v-model="selectedClassName"
            :items="classSelectItems"
            value-key="value"
            size="sm"
            class="w-full"
          />
        </UFormField>
      </template>
    </GlassFilterBar>

    <!-- Templates Tab Grid -->
    <template v-if="activeTab === 'templates' && canManage">
      <div v-if="loading" class="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3">
        <div v-for="i in 6" :key="i" class="surface-bento tone-slate space-y-4 rounded-3xl p-5">
          <div class="flex items-center justify-between gap-2">
            <div class="shimmer-bar size-10 rounded-full" />
            <div class="shimmer-bar h-7 w-24 rounded-full" />
          </div>
          <div class="space-y-2">
            <div class="shimmer-bar h-5 w-3/4 rounded-full" />
            <div class="shimmer-bar h-4 w-full rounded-full" />
          </div>
          <div class="shimmer-bar h-9 w-full rounded-full" />
        </div>
      </div>
      <EmptyStateCard
        v-else-if="filteredTemplates.length === 0"
        icon="i-lucide-bookmark-plus"
        :title="t('courses.noTemplates')"
        :description="t('courses.noTemplatesDesc')"
        tone="slate"
      />
      <div v-else class="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3">
        <article
          v-for="tpl in filteredTemplates"
          :key="tpl.id"
          :class="`tone-${tpl.companyTone}`"
          class="surface-tile surface-tile-interactive relative flex flex-col justify-between gap-4 overflow-hidden rounded-3xl p-5"
        >
          <div class="relative space-y-3.5">
            <div class="flex items-center justify-between gap-2">
              <ToneAvatarOrb icon="i-lucide-bookmark-plus" :tone="tpl.companyTone" size="md" />
              <div class="lum-subtile rounded-full px-3 py-1">
                <MoneyText :cents="tpl.companyPriceCents" class="text-sm" />
              </div>
            </div>

            <div class="space-y-1.5">
              <h3
                class="font-display text-base leading-snug font-bold text-[var(--lum-fg)] sm:text-lg"
              >
                {{ tpl.title }}
              </h3>
              <p class="line-clamp-2 text-sm leading-relaxed text-[var(--lum-muted)]">
                {{ tpl.description }}
              </p>
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
              <CompanyToneBadge
                :name="tpl.companyName"
                :code="tpl.companyCode"
                :tone="tpl.companyTone"
              />
              <span
                v-if="tpl.className?.trim()"
                class="lum-glass-pill font-mono-num inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold text-[var(--lum-fg)]"
              >
                <UIcon
                  name="i-lucide-users"
                  class="size-3 text-[var(--lum-primary)]"
                  aria-hidden="true"
                />
                <span>{{ tpl.className.trim() }}</span>
              </span>
              <CourseStatusBadge status="template" />
            </div>

            <div
              v-if="tpl.labels && tpl.labels.length > 0"
              class="flex flex-wrap items-center gap-1.5"
            >
              <span
                v-for="lbl in tpl.labels"
                :key="lbl"
                :class="`tone-${resolveLabelTone(lbl)}`"
                class="lum-pill-tone inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold"
              >
                <UIcon name="i-lucide-tag" class="size-2.5 shrink-0" aria-hidden="true" />
                <span>{{ lbl }}</span>
              </span>
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
              <UBadge
                color="neutral"
                variant="subtle"
                size="xs"
                icon="i-lucide-calendar"
                class="rounded-full"
              >
                {{ tpl.defaultSessions.length }} {{ t('courses.sessions') }}
              </UBadge>
              <UBadge
                v-if="tpl.accessType === 'meeting_link'"
                color="info"
                variant="subtle"
                size="xs"
                icon="i-lucide-link"
                class="rounded-full"
              >
                {{ locale === 'en' ? 'Meeting Link' : 'Meeting-Link' }}
              </UBadge>
              <UBadge
                v-else
                :color="tpl.credentialsProvided ? 'success' : 'neutral'"
                variant="subtle"
                size="xs"
                icon="i-lucide-key-round"
                class="rounded-full"
              >
                {{
                  tpl.credentialsProvided
                    ? locale === 'en'
                      ? 'Credentials ready'
                      : 'Zugangsdaten bereit'
                    : locale === 'en'
                      ? 'Credentials'
                      : 'Zugangsdaten'
                }}
              </UBadge>
              <UBadge
                v-if="tpl.requiresExam"
                color="warning"
                variant="subtle"
                size="xs"
                icon="i-lucide-clipboard-check"
                class="rounded-full"
              >
                {{ locale === 'en' ? 'Exam' : 'Klausur' }}
              </UBadge>
              <UBadge
                v-if="tpl.requiresCertification"
                color="primary"
                variant="subtle"
                size="xs"
                icon="i-lucide-award"
                class="rounded-full"
              >
                {{ locale === 'en' ? 'Certificate' : 'Zertifikat' }}
              </UBadge>
            </div>
          </div>

          <div
            class="relative flex items-center justify-between gap-2 border-t border-[var(--lum-hairline)]/70 pt-3"
          >
            <UButton
              color="primary"
              variant="soft"
              size="sm"
              icon="i-lucide-plus"
              class="rounded-full"
              @click="useTemplate(tpl)"
            >
              {{ t('courses.useTemplate') }}
            </UButton>
            <div class="flex items-center gap-1">
              <UButton
                color="neutral"
                variant="ghost"
                size="sm"
                icon="i-lucide-pencil"
                class="rounded-full"
                :aria-label="locale === 'en' ? 'Edit template' : 'Vorlage bearbeiten'"
                @click="openEditTemplate(tpl)"
              />
              <UButton
                color="error"
                variant="ghost"
                size="sm"
                icon="i-lucide-trash-2"
                class="rounded-full"
                :aria-label="t('courses.deleteTemplate')"
                @click="confirmDeleteTemplate(tpl)"
              />
            </div>
          </div>
        </article>
      </div>
    </template>

    <!-- Courses Card Grid -->
    <CourseCardGrid
      v-else
      :courses="filteredCourses"
      :loading="loading"
      :label-tones="labelToneMap"
      @select="openCourse"
    >
      <template v-if="canManage" #emptyAction>
        <UButton color="primary" icon="i-lucide-plus" @click="openCreateWizard">
          {{ t('courses.newCourse') }}
        </UButton>
      </template>
    </CourseCardGrid>

    <CourseDetailModal
      v-model:open="detailOpen"
      :course="selectedCourse"
      :label-tones="labelToneMap"
      @updated="loadAll"
      @deleted="loadAll"
      @edit="openEditWizard"
      @template-saved="loadAll"
      @request-change="openChangeRequest"
    />

    <CourseWizardModal
      v-model:open="wizardOpen"
      :editing-course="editingCourse"
      :editing-template="editingTemplate"
      :template-only="templateOnlyModal"
      :initial-template="initialTemplate"
      :companies="companies"
      :lecturers="lecturers"
      :templates="templates"
      :available-labels="labels"
      @saved="loadAll"
      @template-saved="loadAll"
      @company-created="loadAll"
    />

    <!-- Labels Manager Modal -->
    <UModal
      v-model:open="labelsModalOpen"
      :title="t('courses.manageLabels')"
      :description="t('courses.labels')"
    >
      <template #body>
        <div class="space-y-4">
          <form
            class="lum-glass-panel space-y-3 rounded-2xl p-3.5"
            @submit.prevent="handleCreateLabel"
          >
            <div class="flex items-center gap-2">
              <UInput
                v-model="newLabelName"
                size="sm"
                class="flex-1"
                :placeholder="
                  locale === 'en' ? 'New label (e.g. Cloud, AI)…' : 'Neues Label (z. B. Cloud, KI)…'
                "
              />
              <UButton
                type="submit"
                color="primary"
                size="sm"
                icon="i-lucide-plus"
                class="rounded-full"
                :disabled="!newLabelName.trim()"
                :loading="creatingLabel"
              >
                {{ t('common.create') }}
              </UButton>
            </div>
            <div class="flex flex-wrap items-center gap-1.5">
              <button
                v-for="tone in LUMINOVIA_TONES"
                :key="tone"
                type="button"
                :aria-label="tone"
                :aria-pressed="newLabelTone === tone"
                :class="[
                  `tone-${tone}`,
                  newLabelTone === tone
                    ? 'ring-2 ring-[var(--tone)] ring-offset-1 ring-offset-[var(--lum-surface)]'
                    : 'opacity-70 hover:opacity-100',
                ]"
                class="lum-pill-tone inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2 text-xs font-semibold capitalize"
                @click="newLabelTone = tone"
              >
                <span class="size-2 rounded-full bg-[var(--tone)]" aria-hidden="true" />
                {{ tone }}
              </button>
            </div>
          </form>

          <p v-if="labels.length === 0" class="py-4 text-center text-xs text-[var(--lum-muted)]">
            {{ t('common.noResults') }}
          </p>
          <div v-else class="flex flex-wrap items-center gap-2">
            <span
              v-for="lbl in labels"
              :key="lbl.id"
              :class="`tone-${lbl.tone}`"
              class="lum-pill-tone inline-flex items-center gap-1.5 rounded-full py-1 pr-2 pl-3 text-xs font-semibold"
            >
              <UIcon name="i-lucide-tag" class="size-3 shrink-0" aria-hidden="true" />
              <span>{{ lbl.name }}</span>
              <button
                v-if="canDeleteLabel(lbl)"
                type="button"
                :aria-label="`${t('common.delete')} ${lbl.name}`"
                :disabled="deletingLabelId === lbl.id"
                class="grid size-4.5 cursor-pointer place-items-center rounded-full opacity-75 hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/15"
                @click="handleDeleteLabel(lbl.id)"
              >
                <UIcon name="i-lucide-x" class="size-3" aria-hidden="true" />
              </button>
            </span>
          </div>
        </div>
      </template>
      <template #footer>
        <div class="flex w-full justify-end">
          <UButton color="neutral" variant="outline" @click="labelsModalOpen = false">
            {{ t('common.close') }}
          </UButton>
        </div>
      </template>
    </UModal>

    <ConfirmActionModal
      v-model:open="deleteTplOpen"
      :title="t('courses.deleteTemplate')"
      :description="deleteTplTarget?.title"
      danger
      :loading="deletingTpl"
      @confirm="handleDeleteTemplate"
    />
  </div>
</template>
