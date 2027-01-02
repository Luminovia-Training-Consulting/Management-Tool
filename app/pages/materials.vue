<script setup lang="ts">
import { formatBytes as formatSize } from '#shared/utils/money'
import type { PreviewableFile } from '~/components/molecules/FilePreviewModal.vue'
import type { FilterChipItem } from '~/components/molecules/GlassFilterBar.vue'
import type { LuminoviaTone } from '#shared/schemas/common'
import { formatApiError } from '~/utils/error'

interface MaterialFileRow {
  id: string
  ownerUserId: string
  ownerName: string
  courseId: string | null
  courseCode: string | null
  courseTitle: string | null
  templateId: string | null
  templateTitle: string | null
  companyId: string | null
  companyName: string | null
  category: 'material'
  label: string
  originalName: string
  mimeType: string
  sizeBytes: number
  canDelete: boolean
  createdAt: string
}

interface CourseOptionRow {
  id: string
  courseCode: string
  title: string
  companyName: string
  status?: string
  templateId?: string | null
}

interface TemplateOptionRow {
  id: string
  title: string
  companyName: string
}

type MaterialFormatCategory = '__all__' | 'pdf' | 'office' | 'text' | 'image' | 'archive'

const { locale, t } = useLocale()
const { isManagement, isCompany, isLecturer } = useAuthSession()
const toast = useToast()

const loading = ref(true)
const files = ref<MaterialFileRow[]>([])
const courses = ref<CourseOptionRow[]>([])
const templates = ref<TemplateOptionRow[]>([])
const search = ref('')
const selectedCourseFilter = ref('__all__')
const selectedCategoryFilter = ref<MaterialFormatCategory>('__all__')

const uploadTarget = ref('')
const uploadLabel = ref('')
const uploadFileObj = ref<File | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)
const uploading = ref(false)

const previewOpen = ref(false)
const previewFile = ref<PreviewableFile | null>(null)

const deleteTarget = ref<MaterialFileRow | null>(null)
const deleteOpen = ref(false)
const deleting = ref(false)

const courseFilterItems = computed(() => [
  { label: t('materials.allCourses'), value: '__all__' },
  ...courses.value.map((c) => ({ label: `${c.courseCode} · ${c.title}`, value: c.id })),
  ...templates.value.map((tpl) => ({
    label: `${locale.value === 'en' ? 'Template' : 'Vorlage'} · ${tpl.title}`,
    value: `tpl:${tpl.id}`,
  })),
])

watch(courseFilterItems, (items) => {
  if (loading.value || selectedCourseFilter.value === '__all__') return
  if (!items.some((i) => i.value === selectedCourseFilter.value)) {
    selectedCourseFilter.value = '__all__'
  }
})

const categoryFilterItems = computed<Array<{ label: string; value: MaterialFormatCategory }>>(
  () => [
    {
      label: locale.value === 'en' ? 'All document categories' : 'Alle Dokumentkategorien',
      value: '__all__',
    },
    { label: 'PDF', value: 'pdf' },
    {
      label: locale.value === 'en' ? 'Slides & Office' : 'Präsentationen & Office',
      value: 'office',
    },
    { label: locale.value === 'en' ? 'Markdown & Text' : 'Markdown & Text', value: 'text' },
    { label: locale.value === 'en' ? 'Images' : 'Bilder & Grafiken', value: 'image' },
    { label: locale.value === 'en' ? 'ZIP Archives' : 'ZIP-Archive', value: 'archive' },
  ],
)

function classifyMaterialFormat(file: MaterialFileRow): MaterialFormatCategory {
  const mime = file.mimeType.toLowerCase()
  const name = file.originalName.toLowerCase()
  if (mime.includes('pdf') || name.endsWith('.pdf')) return 'pdf'
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/.test(name)) return 'image'
  if (mime.includes('zip') || /\.(zip|tar|gz)$/.test(name)) return 'archive'
  if (mime.startsWith('text/') || /\.(md|txt|csv|json)$/.test(name)) return 'text'
  return 'office'
}

const activeChips = computed<FilterChipItem[]>(() => {
  const list: FilterChipItem[] = []
  if (selectedCourseFilter.value !== '__all__') {
    if (selectedCourseFilter.value.startsWith('tpl:')) {
      const tpl = templates.value.find((x) => `tpl:${x.id}` === selectedCourseFilter.value)
      list.push({
        key: 'course',
        label: tpl
          ? `${locale.value === 'en' ? 'Template' : 'Vorlage'} · ${tpl.title}`
          : selectedCourseFilter.value,
        tone: 'slate',
        icon: 'i-lucide-bookmark',
      })
    } else {
      const course = courses.value.find((c) => c.id === selectedCourseFilter.value)
      list.push({
        key: 'course',
        label: course ? `${course.courseCode} · ${course.title}` : selectedCourseFilter.value,
        tone: 'slate',
        icon: 'i-lucide-book-open',
      })
    }
  }
  if (selectedCategoryFilter.value !== '__all__') {
    const cat = categoryFilterItems.value.find((c) => c.value === selectedCategoryFilter.value)
    if (cat) {
      list.push({
        key: 'category',
        label: cat.label,
        tone: 'slate',
        icon: 'i-lucide-file-text',
      })
    }
  }
  return list
})

function resetFilters() {
  selectedCourseFilter.value = '__all__'
  selectedCategoryFilter.value = '__all__'
}

function removeFilterChip(key: string) {
  if (key === 'course') selectedCourseFilter.value = '__all__'
  if (key === 'category') selectedCategoryFilter.value = '__all__'
}

const uploadableCourses = computed(() =>
  !isManagement.value && isLecturer.value
    ? courses.value.filter((c) => c.status === 'assigned' || c.status === 'completed')
    : courses.value,
)

const uploadCourseItems = computed(() => [
  ...(isManagement.value
    ? [
        {
          label:
            locale.value === 'en'
              ? '— General / Cross-course —'
              : '— Allgemein / Kursübergreifend —',
          value: '__general__',
        },
      ]
    : []),
  ...uploadableCourses.value.map((c) => ({
    label: `${c.courseCode} · ${c.title}`,
    value: `course:${c.id}`,
  })),
  ...templates.value.map((tpl) => ({
    label: `${locale.value === 'en' ? 'Template' : 'Vorlage'} · ${tpl.title}`,
    value: `tpl:${tpl.id}`,
  })),
])

const filteredFiles = computed(() => {
  const q = search.value.trim().toLowerCase()
  return files.value.filter((f) => {
    if (selectedCourseFilter.value !== '__all__') {
      if (selectedCourseFilter.value.startsWith('tpl:')) {
        if (f.templateId !== selectedCourseFilter.value.slice(4)) return false
      } else {
        const selectedCourse = courses.value.find((c) => c.id === selectedCourseFilter.value)
        const inheritedFromTemplate =
          !f.courseId &&
          Boolean(selectedCourse?.templateId && f.templateId === selectedCourse.templateId)
        if (f.courseId !== selectedCourseFilter.value && !inheritedFromTemplate) return false
      }
    }
    if (
      selectedCategoryFilter.value !== '__all__' &&
      classifyMaterialFormat(f) !== selectedCategoryFilter.value
    ) {
      return false
    }
    if (!q) return true
    return (
      f.label.toLowerCase().includes(q) ||
      f.originalName.toLowerCase().includes(q) ||
      (f.courseCode ?? '').toLowerCase().includes(q) ||
      (f.courseTitle ?? '').toLowerCase().includes(q) ||
      (f.templateTitle ?? '').toLowerCase().includes(q) ||
      f.ownerName.toLowerCase().includes(q)
    )
  })
})

function fileFormatTone(file: MaterialFileRow): LuminoviaTone {
  const cat = classifyMaterialFormat(file)
  if (cat === 'pdf') return 'blue'
  if (cat === 'office' || cat === 'image') return 'sky'
  return 'slate'
}

async function loadMaterials() {
  loading.value = true
  try {
    const [filesRes, coursesRes, templatesRes] = await Promise.all([
      $fetch<MaterialFileRow[]>('/api/files', { query: { category: 'material' } }),
      $fetch<CourseOptionRow[]>('/api/courses', {
        query: !isManagement.value && isLecturer.value ? { scope: 'mine' } : undefined,
      }).catch(() => []),
      isManagement.value || isCompany.value
        ? $fetch<TemplateOptionRow[]>('/api/templates').catch(() => [])
        : Promise.resolve([]),
    ])
    files.value = Array.isArray(filesRes) ? filesRes : []
    courses.value = Array.isArray(coursesRes) ? coursesRes : []
    templates.value = Array.isArray(templatesRes) ? templatesRes : []
    if (!uploadTarget.value) {
      if (uploadableCourses.value[0]) uploadTarget.value = `course:${uploadableCourses.value[0].id}`
      else if (templates.value[0]) uploadTarget.value = `tpl:${templates.value[0].id}`
      else if (isManagement.value) uploadTarget.value = '__general__'
    }
  } catch (err) {
    files.value = []
    courses.value = []
    templates.value = []
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    loading.value = false
  }
}

onMounted(loadMaterials)

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  uploadFileObj.value = input.files?.[0] ?? null
}

async function uploadMaterial() {
  if (!uploadFileObj.value) return
  if (!isManagement.value && (!uploadTarget.value || uploadTarget.value === '__general__')) {
    toast.add({
      color: 'error',
      title:
        locale.value === 'en'
          ? 'Please select a course or template.'
          : 'Bitte zuerst Kurs oder Vorlage wählen.',
    })
    return
  }
  uploading.value = true
  try {
    const fd = new FormData()
    fd.append('file', uploadFileObj.value)
    fd.append('category', 'material')
    if (uploadTarget.value.startsWith('tpl:')) fd.append('templateId', uploadTarget.value.slice(4))
    else if (uploadTarget.value.startsWith('course:'))
      fd.append('courseId', uploadTarget.value.slice(7))
    if (uploadLabel.value.trim()) fd.append('label', uploadLabel.value.trim())
    const uploaded = await $fetch<MaterialFileRow>('/api/files/upload', {
      method: 'POST',
      body: fd,
    })
    uploadLabel.value = ''
    uploadFileObj.value = null
    if (fileInputRef.value) fileInputRef.value.value = ''
    if (uploaded?.id) files.value = [uploaded, ...files.value]
    else await loadMaterials()
    toast.add({ color: 'success', title: t('materials.uploaded') })
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    uploading.value = false
  }
}

function openPreview(file: MaterialFileRow) {
  previewFile.value = file
  previewOpen.value = true
}

function promptDelete(file: MaterialFileRow) {
  deleteTarget.value = file
  deleteOpen.value = true
}

async function confirmDelete() {
  if (!deleteTarget.value) return
  const targetId = deleteTarget.value.id
  deleting.value = true
  try {
    await $fetch(`/api/files/${targetId}`, { method: 'DELETE' })
    files.value = files.value.filter((f) => f.id !== targetId)
    toast.add({ color: 'success', title: t('materials.deleted') })
    deleteOpen.value = false
    deleteTarget.value = null
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    deleting.value = false
  }
}
</script>

<template>
  <div class="space-y-6">
    <PageHeroBanner
      :eyebrow="t('materials.eyebrow')"
      :title="t('materials.title')"
      :subtitle="t('materials.subtitle')"
      tone="slate"
    />

    <InfoDisclosureStrip
      icon="i-lucide-folder-lock"
      :title="
        locale === 'en'
          ? 'Course scripts, template materials & access scope'
          : 'Kursskripte, Vorlagen-Dateien & Zugriffsrechte'
      "
      :summary="
        locale === 'en'
          ? 'Inline preview, shared same-course scripts & role-scoped deletions'
          : 'Direktvorschau, geteilte Kursunterlagen & rollenbasierte Löschrechte'
      "
      :items="[
        {
          icon: 'i-lucide-share-2',
          label: locale === 'en' ? 'Shared Course Scripts' : 'Geteilte Kursskripte',
          text:
            locale === 'en'
              ? 'Lecturers see scripts uploaded for their assigned courses and linked templates only.'
              : 'Dozenten sehen ausschließlich Skripte ihrer übernommenen Kurse und zugehörigen Vorlagen.',
        },
        {
          icon: 'i-lucide-eye',
          label: locale === 'en' ? 'Inline Preview' : 'Direktvorschau & Download',
          text:
            locale === 'en'
              ? 'Preview PDFs, images, and Markdown/text directly in the browser without downloading first.'
              : 'PDFs, Bilder sowie Markdown-/Textdateien direkt im Browser prüfen oder herunterladen.',
        },
        {
          icon: 'i-lucide-shield-check',
          label: locale === 'en' ? 'Upload & Delete Rules' : 'Upload- & Löschregeln',
          text:
            locale === 'en'
              ? 'Management can upload general cross-course files. Owners and management can remove scripts safely.'
              : 'Das Management kann auch kursübergreifende Dateien hinterlegen; Eigentümer dürfen eigene löschen.',
        },
      ]"
    />

    <section class="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
      <KpiToneTile
        :label="locale === 'en' ? 'Documents & scripts' : 'Unterlagen & Skripte'"
        :value="files.length"
        icon="i-lucide-files"
        tone="slate"
        mono
      />
      <KpiToneTile
        :label="locale === 'en' ? 'Courses & templates' : 'Kurse & Vorlagen'"
        :value="courses.length + templates.length"
        icon="i-lucide-book-open"
        tone="slate"
        mono
      />
      <KpiToneTile
        :label="locale === 'en' ? 'Total size' : 'Gesamtvolumen'"
        :value="formatSize(files.reduce((acc, f) => acc + f.sizeBytes, 0))"
        icon="i-lucide-hard-drive"
        tone="slate"
        mono
      />
    </section>

    <!-- Upload Card -->
    <section class="lum-card space-y-4 rounded-3xl p-6">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">
          {{ t('materials.uploadTitle') }}
        </h2>
        <span class="text-sm text-[var(--lum-muted)]">
          {{
            isManagement
              ? locale === 'en'
                ? 'Full visibility across all courses.'
                : 'Volle Übersicht über alle Kurse.'
              : isLecturer
                ? locale === 'en'
                  ? 'Visible only to lecturers assigned to the same course, company & management.'
                  : 'Sichtbar nur für Dozenten desselben Kurses, Unternehmen & Management.'
                : locale === 'en'
                  ? 'Scoped to your company courses.'
                  : 'Auf Kurse deines Unternehmens begrenzt.'
          }}
        </span>
      </div>

      <div class="lum-subtile grid grid-cols-1 gap-3 rounded-2xl p-4 md:grid-cols-3">
        <UFormField
          :label="locale === 'en' ? 'Course or template' : 'Kurs oder Vorlage'"
          :required="!isManagement"
        >
          <USelect
            v-model="uploadTarget"
            :items="uploadCourseItems"
            value-key="value"
            :placeholder="t('materials.courseLabel')"
            class="w-full"
          />
        </UFormField>
        <UFormField :label="t('materials.labelLabel')">
          <UInput
            v-model="uploadLabel"
            :placeholder="locale === 'en' ? 'e.g. Slide Deck Day 1' : 'z. B. Skript Tag 1'"
            class="w-full"
          />
        </UFormField>
        <UFormField :label="t('common.upload')" required>
          <input
            ref="fileInputRef"
            type="file"
            :aria-label="t('common.upload')"
            accept=".pdf,.doc,.docx,.pptx,.xlsx,.md,.txt,.csv,.zip,.png,.jpg,.jpeg,.webp"
            class="block w-full rounded-xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-2.5 py-2 text-xs text-[var(--lum-fg)]"
            @change="onFileChange"
          />
        </UFormField>
      </div>

      <div class="flex justify-end">
        <UButton
          class="btn-brand-gradient rounded-full"
          icon="i-lucide-upload"
          :disabled="
            !uploadFileObj || (!isManagement && (!uploadTarget || uploadTarget === '__general__'))
          "
          :loading="uploading"
          @click="uploadMaterial"
        >
          {{ t('profile.uploadFile') }}
        </UButton>
      </div>
    </section>

    <!-- Sleek Frosted Glass Filter Toolbar -->
    <GlassFilterBar
      v-model:search="search"
      :active-count="activeChips.length"
      :chips="activeChips"
      @reset="resetFilters"
      @remove-chip="removeFilterChip"
    >
      <template #filters>
        <UFormField :label="locale === 'en' ? 'Course or template' : 'Kurs oder Vorlage'">
          <USelect
            v-model="selectedCourseFilter"
            :items="courseFilterItems"
            value-key="value"
            size="sm"
            class="w-full"
          />
        </UFormField>

        <UFormField :label="t('profile.fileCategory')">
          <USelect
            v-model="selectedCategoryFilter"
            :items="categoryFilterItems"
            value-key="value"
            size="sm"
            class="w-full"
          />
        </UFormField>
      </template>
    </GlassFilterBar>

    <!-- Materials Bento Grid -->
    <div v-if="loading" class="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3">
      <div v-for="n in 6" :key="n" class="lum-card space-y-3 rounded-3xl p-5">
        <div class="shimmer-bar h-5 w-2/3 rounded-full" />
        <div class="shimmer-bar h-12 rounded-2xl" />
      </div>
    </div>

    <EmptyStateCard
      v-else-if="filteredFiles.length === 0"
      icon="i-lucide-folder-open"
      :title="t('materials.noMaterials')"
      tone="slate"
    />

    <div v-else class="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3">
      <article
        v-for="file in filteredFiles"
        :key="file.id"
        class="lum-card lum-card-interactive relative flex h-full flex-col justify-between gap-4 overflow-hidden rounded-3xl p-5"
      >
        <div class="relative space-y-3">
          <div class="flex items-start justify-between gap-3">
            <div class="flex min-w-0 items-center gap-3">
              <ToneAvatarOrb icon="i-lucide-file-text" :tone="fileFormatTone(file)" size="md" />
              <div class="min-w-0">
                <div class="truncate text-sm font-bold text-[var(--lum-fg)]">
                  {{ file.label || file.originalName }}
                </div>
                <div class="font-mono-num truncate text-xs text-[var(--lum-muted)]">
                  {{ file.originalName }}
                </div>
              </div>
            </div>
            <UBadge
              v-if="file.courseCode"
              color="primary"
              variant="subtle"
              size="xs"
              class="font-mono-num shrink-0 rounded-full"
            >
              {{ file.courseCode }}
            </UBadge>
            <UBadge
              v-else-if="file.templateId"
              color="neutral"
              variant="subtle"
              size="xs"
              class="shrink-0 rounded-full"
            >
              {{ locale === 'en' ? 'Template' : 'Vorlage' }}
            </UBadge>
          </div>

          <div class="grid grid-cols-2 gap-2">
            <div class="lum-subtile col-span-2 rounded-2xl p-2.5">
              <div class="text-xs font-semibold tracking-wide text-[var(--lum-muted)] uppercase">
                {{
                  file.templateId && !file.courseId
                    ? locale === 'en'
                      ? 'Template'
                      : 'Vorlage'
                    : t('materials.courseLabel')
                }}
              </div>
              <div class="mt-0.5 truncate text-xs font-semibold text-[var(--lum-fg)]">
                {{ file.courseTitle || file.templateTitle || '—' }}
              </div>
            </div>
            <div class="lum-subtile rounded-2xl p-2.5">
              <div class="text-xs font-semibold tracking-wide text-[var(--lum-muted)] uppercase">
                {{ locale === 'en' ? 'Uploaded by' : 'Von' }}
              </div>
              <div class="mt-0.5 truncate text-xs font-medium text-[var(--lum-fg)]">
                {{ file.ownerName }}
              </div>
            </div>
            <div class="lum-subtile rounded-2xl p-2.5">
              <div class="text-xs font-semibold tracking-wide text-[var(--lum-muted)] uppercase">
                {{ locale === 'en' ? 'Size' : 'Größe' }}
              </div>
              <div class="font-mono-num mt-0.5 text-xs font-bold text-[var(--lum-fg)]">
                {{ formatSize(file.sizeBytes) }}
              </div>
            </div>
          </div>
        </div>

        <div
          class="relative flex items-center justify-end gap-1.5 border-t border-[var(--lum-hairline)] pt-3"
        >
          <UButton
            color="primary"
            variant="soft"
            size="xs"
            icon="i-lucide-eye"
            class="rounded-full"
            :aria-label="t('materials.preview')"
            @click="openPreview(file)"
          >
            {{ t('materials.preview') }}
          </UButton>
          <UButton
            :to="`/api/files/${file.id}`"
            external
            color="neutral"
            variant="soft"
            size="xs"
            icon="i-lucide-download"
            class="rounded-full"
            :aria-label="t('common.download')"
          />
          <UButton
            v-if="file.canDelete"
            color="error"
            variant="soft"
            size="xs"
            icon="i-lucide-trash-2"
            class="rounded-full"
            :aria-label="t('common.delete')"
            @click="promptDelete(file)"
          />
        </div>
      </article>
    </div>

    <FilePreviewModal v-model:open="previewOpen" :file="previewFile" />

    <ConfirmActionModal
      v-model:open="deleteOpen"
      :title="t('common.confirmDeleteTitle')"
      :description="
        deleteTarget
          ? `${deleteTarget.label || deleteTarget.originalName} — ${t('common.confirmDeleteDesc')}`
          : t('common.confirmDeleteDesc')
      "
      danger
      :loading="deleting"
      @confirm="confirmDelete"
    />
  </div>
</template>
