<script setup lang="ts">
import {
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

const activeTab = ref<'current' | 'upcoming' | 'past' | 'draft' | 'all' | 'templates' | 'archived'>(
  'all',
)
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
const selectedCourseIds = ref<string[]>([])
const changeRequestsRef = ref<{ reload: () => Promise<void> } | null>(null)
const changeRequestPrefill = ref<{
  courseId?: string | null
  lecturerId?: string | null
  requestType?: ChangeRequestType
} | null>(null)

function onCoursesUpdated(updatedCourse?: CourseItem) {
  clearGlobalSearchCache()
  if (updatedCourse?.id) {
    const matchesArchiveTab = Boolean(updatedCourse.archivedAt) === (activeTab.value === 'archived')
    if (isManagement.value && !matchesArchiveTab) {
      courses.value = courses.value.filter((c) => c.id !== updatedCourse.id)
      selectedCourseIds.value = selectedCourseIds.value.filter((id) => id !== updatedCourse.id)
      if (selectedCourse.value?.id === updatedCourse.id) {
        selectedCourse.value = null
        detailOpen.value = false
      }
      return
    }
    const isMineScope =
      isLecturer.value ||
      (isManagement.value && isDualLecturer.value && managementScope.value === 'mine')
    const assignedToMe =
      updatedCourse.lecturerId === user.value?.id ||
      updatedCourse.sessions.some((s) => s.lecturerId === user.value?.id)
    if (isMineScope && !assignedToMe) {
      courses.value = courses.value.filter((c) => c.id !== updatedCourse.id)
      selectedCourseIds.value = selectedCourseIds.value.filter((id) => id !== updatedCourse.id)
      if (selectedCourse.value?.id === updatedCourse.id) selectedCourse.value = null
      return
    }
    const idx = courses.value.findIndex((c) => c.id === updatedCourse.id)
    if (idx >= 0) {
      courses.value.splice(idx, 1, updatedCourse)
      if (selectedCourse.value?.id === updatedCourse.id) selectedCourse.value = updatedCourse
      return
    }
  }
  void loadAll()
}

function onCourseDeleted(deletedId?: string) {
  clearGlobalSearchCache()
  if (deletedId) {
    courses.value = courses.value.filter((c) => c.id !== deletedId)
    selectedCourseIds.value = selectedCourseIds.value.filter((id) => id !== deletedId)
    if (selectedCourse.value?.id === deletedId) {
      selectedCourse.value = null
      detailOpen.value = false
    }
    void changeRequestsRef.value?.reload()
    return
  }
  void loadAll()
}

function onBulkPublished(updatedCourses: CourseItem[]) {
  clearGlobalSearchCache()
  const byId = new Map(updatedCourses.map((c) => [c.id, c]))
  courses.value = courses.value.map((c) => byId.get(c.id) ?? c)
}

function onBulkDeleted(ids: string[]) {
  clearGlobalSearchCache()
  const removed = new Set(ids)
  courses.value = courses.value.filter((c) => !removed.has(c.id))
  selectedCourseIds.value = selectedCourseIds.value.filter((id) => !removed.has(id))
  if (selectedCourse.value && removed.has(selectedCourse.value.id)) {
    selectedCourse.value = null
    detailOpen.value = false
  }
  void changeRequestsRef.value?.reload()
}

function openChangeRequest(payload: {
  courseId: string
  lecturerId: string | null
  requestType: 'remove_lecturer' | 'cancel_course' | 'update_course'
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
  if (isManagement.value) {
    base.push({ key: 'archived', label: locale.value === 'en' ? 'Archived' : 'Archiviert' })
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
    const baseQuery: Record<string, string> = {}
    if (
      isLecturer.value ||
      (isManagement.value && isDualLecturer.value && managementScope.value === 'mine')
    ) {
      baseQuery.scope = 'mine'
    }
    if (isManagement.value && activeTab.value === 'archived') {
      baseQuery.archivedOnly = 'true'
    }
    const courseQuery = Object.keys(baseQuery).length > 0 ? baseQuery : undefined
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
    const validIds = new Set(courses.value.map((c) => c.id))
    selectedCourseIds.value = selectedCourseIds.value.filter((id) => validIds.has(id))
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

watch(activeTab, (next, prev) => {
  selectedCourseIds.value = []
  if (isManagement.value && (next === 'archived' || prev === 'archived')) {
    void loadAll()
  }
})

async function applyRouteActions() {
  if (!canManage.value) return
  const router = useRouter()
  const stripConsumedQuery = () => {
    const nextQuery = { ...route.query }
    delete nextQuery.new
    delete nextQuery.edit
    delete nextQuery.requestChangeCourseId
    delete nextQuery.requestType
    void router.replace({ query: nextQuery })
  }
  if (route.query.new === '1') {
    openCreateWizard()
    stripConsumedQuery()
    return
  }
  const reqCourseId =
    typeof route.query.requestChangeCourseId === 'string' ? route.query.requestChangeCourseId : null
  if (isCompany.value && reqCourseId) {
    const target = courses.value.find((c) => c.id === reqCourseId)
    if (target) {
      const rt = route.query.requestType
      changeRequestPrefill.value = {
        courseId: target.id,
        lecturerId: target.lecturerId,
        requestType:
          (rt === 'remove_lecturer' || rt === 'block_lecturer') && target.lecturerId
            ? rt
            : rt === 'update_course'
              ? 'update_course'
              : 'cancel_course',
      }
      stripConsumedQuery()
      return
    }
  }
  const editId = typeof route.query.edit === 'string' ? route.query.edit : null
  if (!editId) return
  if (isManagement.value && isDualLecturer.value && managementScope.value === 'mine') {
    managementScope.value = 'all'
    await loadAll()
  }
  activeTab.value = 'all'
  const target = courses.value.find((c) => c.id === editId)
  if (target) {
    if (isCompany.value && target.status !== 'draft') {
      changeRequestPrefill.value = {
        courseId: target.id,
        lecturerId: target.lecturerId,
        requestType: 'update_course',
      }
    } else {
      openEditWizard(target)
    }
  }
  stripConsumedQuery()
}

watch(
  () => [route.query.new, route.query.edit, route.query.requestChangeCourseId],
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

watch([companyFilters, labelFilters, classFilters], () => {
  if (loading.value) return
  if (
    selectedCompanyId.value !== 'all' &&
    !companyFilters.value.some((c) => c.id === selectedCompanyId.value)
  ) {
    selectedCompanyId.value = 'all'
  }
  if (
    selectedLabel.value !== 'all' &&
    !labelFilters.value.some((l) => l.toLowerCase() === selectedLabel.value.toLowerCase())
  ) {
    selectedLabel.value = 'all'
  }
  if (
    selectedClassName.value !== 'all' &&
    !classFilters.value.some((cls) => cls === selectedClassName.value)
  ) {
    selectedClassName.value = 'all'
  }
})

const activeChips = computed<FilterChipItem[]>(() => {
  const list: FilterChipItem[] = []
  if (selectedCompanyId.value !== 'all') {
    const comp = companyFilters.value.find((c) => c.id === selectedCompanyId.value)
    list.push({
      key: 'company',
      label: comp ? `${comp.code} · ${comp.name}` : selectedCompanyId.value,
      tone: comp?.tone ?? 'slate',
      icon: 'i-lucide-building-2',
    })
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
      body: { name },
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

    <InfoDisclosureStrip
      icon="i-lucide-workflow"
      :title="
        locale === 'en'
          ? 'Course lifecycle, deadlines & change requests'
          : 'Kurs-Lebenszyklus, Fristen & Änderungsanträge'
      "
      :summary="
        locale === 'en'
          ? 'Draft → Published → Assigned → Completed, T-7/T-14 rules & post-publish lock'
          : 'Entwurf → Veröffentlicht → Vergeben → Abgeschlossen, T-7/T-14-Fristen & Edit-Lock'
      "
      :items="[
        {
          icon: 'i-lucide-lock',
          label: locale === 'en' ? 'Post-Publish Lock (T-7)' : 'Bearbeitungssperre (T-7)',
          text:
            locale === 'en'
              ? 'Published or assigned courses cannot be edited directly by companies — changes become audited change requests.'
              : 'Nach Veröffentlichung werden Unternehmensänderungen als Änderungsantrag protokolliert und vom Management geprüft.',
        },
        {
          icon: 'i-lucide-clock-alert',
          label: locale === 'en' ? 'Cancellation Rules (T-14)' : 'Absage- & Stornofristen (T-14)',
          text:
            locale === 'en'
              ? 'Lecturers may withdraw up to 14 days prior; free client cancellation dates stay auditable per course.'
              : 'Dozenten können bis 14 Tage vor Start absagen; kostenfreie Kundenstorno-Fristen werden je Kurs nachvollziehbar gespeichert.',
        },
        {
          icon: 'i-lucide-users-round',
          label: locale === 'en' ? 'Substitutions & Payout Splits' : 'Vertretung & Honorar-Splits',
          text:
            locale === 'en'
              ? 'Reassign individual sessions to a substitute lecturer and split payouts cleanly without corrupting invoices.'
              : 'Einzelne Kurstage lassen sich an Vertretungen übergeben; Honorare werden automatisch anteilig aufgeteilt.',
        },
      ]"
    />

    <ChangeRequestsPanel
      v-if="isManagement || isCompany"
      ref="changeRequestsRef"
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
    <CourseTemplatesGrid
      v-if="activeTab === 'templates' && canManage"
      :templates="filteredTemplates"
      :loading="loading"
      :label-tones="labelToneMap"
      @use="useTemplate"
      @edit="openEditTemplate"
      @delete="confirmDeleteTemplate"
    />

    <!-- Courses Multi-Select Bulk Action Bar + Card Grid -->
    <template v-else>
      <CourseBulkActionBar
        v-model:selected-ids="selectedCourseIds"
        :visible-courses="filteredCourses"
        @published="onBulkPublished"
        @deleted="onBulkDeleted"
      />
      <CourseCardGrid
        v-model:selected-ids="selectedCourseIds"
        :courses="filteredCourses"
        :loading="loading"
        :label-tones="labelToneMap"
        selectable
        @select="openCourse"
      >
        <template v-if="canManage" #emptyAction>
          <UButton color="primary" icon="i-lucide-plus" @click="openCreateWizard">
            {{ t('courses.newCourse') }}
          </UButton>
        </template>
      </CourseCardGrid>
    </template>

    <CourseDetailModal
      v-model:open="detailOpen"
      :course="selectedCourse"
      :label-tones="labelToneMap"
      @updated="onCoursesUpdated"
      @deleted="onCourseDeleted"
      @edit="openEditWizard"
      @template-saved="loadAll"
      @cloned="loadAll"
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
