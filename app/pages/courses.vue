<script setup lang="ts">
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'
import type {
  WizardCompanyOption,
  WizardLecturerOption,
  WizardTemplateOption,
} from '~/components/organisms/CourseWizardModal.vue'

const route = useRoute()
const { locale, t } = useLocale()
const { isAdmin, isCompany, isLecturer } = useAuthSession()
const toast = useToast()

const activeTab = ref<'current' | 'upcoming' | 'past' | 'draft' | 'all' | 'templates'>('all')
const search = ref('')
const selectedCompanyId = ref<string>('all')

const courses = ref<CourseItem[]>([])
const templates = ref<WizardTemplateOption[]>([])
const companies = ref<WizardCompanyOption[]>([])
const lecturers = ref<WizardLecturerOption[]>([])
const loading = ref(true)

const selectedCourse = ref<CourseItem | null>(null)
const detailOpen = ref(false)

const wizardOpen = ref(false)
const editingCourse = ref<CourseItem | null>(null)
const editingTemplate = ref<WizardTemplateOption | null>(null)
const templateOnlyModal = ref(false)
const initialTemplate = ref<WizardTemplateOption | null>(null)

const deleteTplOpen = ref(false)
const deleteTplTarget = ref<WizardTemplateOption | null>(null)
const deletingTpl = ref(false)

const canManage = computed(() => isAdmin.value || isCompany.value)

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

async function loadAll() {
  loading.value = true
  try {
    const courseQuery = isLecturer.value ? { scope: 'mine' } : undefined
    const reqs: Promise<unknown>[] = [$fetch<CourseItem[]>('/api/courses', { query: courseQuery })]
    if (canManage.value) {
      reqs.push(
        $fetch<WizardTemplateOption[]>('/api/templates').catch(() => []),
        $fetch<WizardCompanyOption[]>('/api/companies').catch(() => []),
        $fetch<WizardLecturerOption[]>('/api/lecturers').catch(() => []),
      )
    }
    const [cRes, tRes, coRes, lRes] = await Promise.all(reqs)
    courses.value = Array.isArray(cRes) ? (cRes as CourseItem[]) : []
    if (canManage.value) {
      templates.value = Array.isArray(tRes) ? (tRes as WizardTemplateOption[]) : []
      companies.value = Array.isArray(coRes) ? (coRes as WizardCompanyOption[]) : []
      lecturers.value = Array.isArray(lRes) ? (lRes as WizardLecturerOption[]) : []
    }
  } catch {
    courses.value = []
  } finally {
    loading.value = false
  }
}

onMounted(async () => {
  await loadAll()
  if (route.query.new === '1' && canManage.value) {
    openCreateWizard()
  }
})

const companyFilters = computed(() => {
  const seen = new Map<string, { id: string; code: string; name: string; tone: string }>()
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
    .filter((c) => {
      if (!q) return true
      return (
        c.title.toLowerCase().includes(q) ||
        c.courseCode.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.companyName.toLowerCase().includes(q) ||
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
    .filter((tpl) => {
      if (!q) return true
      return (
        tpl.title.toLowerCase().includes(q) ||
        tpl.description.toLowerCase().includes(q) ||
        tpl.companyName.toLowerCase().includes(q)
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
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Delete failed' })
  } finally {
    deletingTpl.value = false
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
        <div v-if="canManage" class="flex flex-wrap items-center gap-2">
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
        </div>
      </template>
    </PageHeroBanner>

    <!-- Tabs -->
    <div
      class="inline-flex max-w-full flex-wrap items-center gap-1 rounded-full border border-[var(--lum-hairline)] bg-[var(--lum-surface)] p-1.5"
    >
      <button
        v-for="tab in tabs"
        :key="tab.key"
        type="button"
        class="cursor-pointer rounded-full px-4 py-2 text-xs font-semibold transition-all focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)]/40 focus-visible:outline-none"
        :class="
          activeTab === tab.key
            ? 'bg-[var(--lum-accent)] text-[var(--lum-primary)] shadow-xs'
            : 'text-[var(--lum-muted)] hover:bg-[var(--lum-surface-muted)] hover:text-[var(--lum-fg)]'
        "
        @click="activeTab = tab.key"
      >
        {{ tab.label }}
      </button>
    </div>

    <!-- Search & Company Filters -->
    <div
      class="lum-card flex flex-col gap-3 rounded-3xl p-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <UInput
        v-model="search"
        icon="i-lucide-search"
        :placeholder="t('common.search')"
        class="w-full sm:max-w-sm"
      />
      <div v-if="companyFilters.length > 1" class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          class="cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)]/40 focus-visible:outline-none"
          :class="
            selectedCompanyId === 'all'
              ? 'border-[var(--lum-primary)] bg-[var(--lum-accent)] text-[var(--lum-primary)]'
              : 'border-[var(--lum-hairline)] bg-[var(--lum-surface)] text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
          "
          @click="selectedCompanyId = 'all'"
        >
          {{ t('common.all') }}
        </button>
        <button
          v-for="comp in companyFilters"
          :key="comp.id"
          type="button"
          :class="[
            `tone-${comp.tone}`,
            selectedCompanyId === comp.id
              ? 'lum-pill-tone ring-2 ring-[var(--tone)]/40'
              : 'border-[var(--lum-hairline)] bg-[var(--lum-surface)] text-[var(--lum-muted)] hover:text-[var(--lum-fg)]',
          ]"
          class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)]/40 focus-visible:outline-none"
          @click="selectedCompanyId = comp.id"
        >
          <span class="size-1.5 shrink-0 rounded-full bg-[var(--tone)]" aria-hidden="true" />
          {{ comp.code }}
        </button>
      </div>
    </div>

    <!-- Templates Tab Grid -->
    <template v-if="activeTab === 'templates' && canManage">
      <div v-if="loading" class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        <div v-for="i in 6" :key="i" class="surface-bento tone-lilac space-y-4 rounded-3xl p-5">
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
        tone="lilac"
      />
      <div v-else class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        <article
          v-for="tpl in filteredTemplates"
          :key="tpl.id"
          :class="`tone-${tpl.companyTone}`"
          class="surface-tile surface-tile-interactive relative flex flex-col justify-between gap-4 overflow-hidden rounded-3xl p-5"
        >
          <span
            class="pointer-events-none absolute -top-8 -right-8 size-28 rounded-full opacity-22 blur-2xl"
            style="background: var(--tone)"
            aria-hidden="true"
          />

          <div class="relative space-y-3.5">
            <div class="flex items-center justify-between gap-2">
              <ToneAvatarOrb icon="i-lucide-bookmark-plus" :tone="tpl.companyTone" size="md" />
              <div class="lum-subtile rounded-full px-3 py-1">
                <MoneyText :cents="tpl.companyPriceCents" class="text-sm" />
              </div>
            </div>

            <div class="space-y-1.5">
              <h3 class="font-display text-base leading-snug font-bold text-[var(--lum-fg)]">
                {{ tpl.title }}
              </h3>
              <p class="line-clamp-2 text-xs leading-relaxed text-[var(--lum-muted)]">
                {{ tpl.description }}
              </p>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <CompanyToneBadge
                :name="tpl.companyName"
                :code="tpl.companyCode"
                :tone="tpl.companyTone"
              />
              <CourseStatusBadge status="template" />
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
    <CourseCardGrid v-else :courses="filteredCourses" :loading="loading" @select="openCourse">
      <template v-if="canManage" #emptyAction>
        <UButton color="primary" icon="i-lucide-plus" @click="openCreateWizard">
          {{ t('courses.newCourse') }}
        </UButton>
      </template>
    </CourseCardGrid>

    <CourseDetailModal
      v-model:open="detailOpen"
      :course="selectedCourse"
      @updated="loadAll"
      @deleted="loadAll"
      @edit="openEditWizard"
      @template-saved="loadAll"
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
      @saved="loadAll"
      @template-saved="loadAll"
    />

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
