<script setup lang="ts">
import type { PreviewableFile } from '~/components/molecules/FilePreviewModal.vue'
import type { LuminoviaTone } from '#shared/schemas/common'

interface MaterialFileRow {
  id: string
  ownerUserId: string
  ownerName: string
  courseId: string | null
  courseCode: string | null
  courseTitle: string | null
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
}

const { locale, t } = useLocale()
const { isAdmin, isCompany, isLecturer } = useAuthSession()
const toast = useToast()

const loading = ref(true)
const files = ref<MaterialFileRow[]>([])
const courses = ref<CourseOptionRow[]>([])
const search = ref('')
const selectedCourseFilter = ref('__all__')

const uploadCourseId = ref('')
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
])

const uploadCourseItems = computed(() =>
  courses.value.map((c) => ({ label: `${c.courseCode} · ${c.title}`, value: c.id })),
)

const filteredFiles = computed(() => {
  const q = search.value.trim().toLowerCase()
  return files.value.filter((f) => {
    if (selectedCourseFilter.value !== '__all__' && f.courseId !== selectedCourseFilter.value) {
      return false
    }
    if (!q) return true
    return (
      f.label.toLowerCase().includes(q) ||
      f.originalName.toLowerCase().includes(q) ||
      (f.courseCode ?? '').toLowerCase().includes(q) ||
      (f.courseTitle ?? '').toLowerCase().includes(q) ||
      f.ownerName.toLowerCase().includes(q)
    )
  })
})

const CARD_TONES: readonly LuminoviaTone[] = ['sky', 'mint', 'blue', 'lilac', 'peach', 'yellow']
function cardTone(index: number): LuminoviaTone {
  return CARD_TONES[index % CARD_TONES.length] ?? 'sky'
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

async function loadMaterials() {
  loading.value = true
  try {
    const [filesRes, coursesRes] = await Promise.all([
      $fetch<MaterialFileRow[]>('/api/files', { query: { category: 'material' } }),
      $fetch<CourseOptionRow[]>('/api/courses', {
        query: isLecturer.value ? { scope: 'mine' } : undefined,
      }).catch(() => []),
    ])
    files.value = Array.isArray(filesRes) ? filesRes : []
    courses.value = Array.isArray(coursesRes) ? coursesRes : []
    if (!uploadCourseId.value && courses.value[0]) {
      uploadCourseId.value = courses.value[0].id
    }
  } catch {
    files.value = []
    courses.value = []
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
  if (!isAdmin.value && !uploadCourseId.value) {
    toast.add({
      color: 'error',
      title: locale.value === 'en' ? 'Please select a course.' : 'Bitte zuerst einen Kurs wählen.',
    })
    return
  }
  uploading.value = true
  try {
    const fd = new FormData()
    fd.append('file', uploadFileObj.value)
    fd.append('category', 'material')
    if (uploadCourseId.value) fd.append('courseId', uploadCourseId.value)
    if (uploadLabel.value.trim()) fd.append('label', uploadLabel.value.trim())
    await $fetch('/api/files/upload', { method: 'POST', body: fd })
    uploadLabel.value = ''
    uploadFileObj.value = null
    if (fileInputRef.value) fileInputRef.value.value = ''
    toast.add({ color: 'success', title: t('materials.uploaded') })
    await loadMaterials()
  } catch (err) {
    const e = err as { data?: { message?: string; statusMessage?: string }; message?: string }
    toast.add({
      color: 'error',
      title: e?.data?.message ?? e?.data?.statusMessage ?? e?.message ?? 'Upload failed',
    })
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
  deleting.value = true
  try {
    await $fetch(`/api/files/${deleteTarget.value.id}`, { method: 'DELETE' })
    toast.add({ color: 'success', title: t('materials.deleted') })
    deleteOpen.value = false
    deleteTarget.value = null
    await loadMaterials()
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Delete failed' })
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
      tone="sky"
    />

    <!-- Upload Card -->
    <section class="lum-card space-y-4 rounded-3xl p-6">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="font-display text-base font-bold text-[var(--lum-fg)]">
          {{ t('materials.uploadTitle') }}
        </h2>
        <span class="text-xs text-[var(--lum-muted)]">
          {{
            isLecturer
              ? locale === 'en'
                ? 'Visible only to lecturers assigned to the same course, company & management.'
                : 'Sichtbar nur für Dozenten desselben Kurses, Unternehmen & Management.'
              : isCompany
                ? locale === 'en'
                  ? 'Scoped to your company courses.'
                  : 'Auf Kurse deines Unternehmens begrenzt.'
                : locale === 'en'
                  ? 'Full visibility across all courses.'
                  : 'Volle Übersicht über alle Kurse.'
          }}
        </span>
      </div>

      <div class="lum-subtile grid grid-cols-1 gap-3 rounded-2xl p-4 md:grid-cols-3">
        <UFormField :label="t('materials.courseLabel')" :required="!isAdmin">
          <USelect
            v-model="uploadCourseId"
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
          :disabled="!uploadFileObj || (!isAdmin && !uploadCourseId)"
          :loading="uploading"
          @click="uploadMaterial"
        >
          {{ t('profile.uploadFile') }}
        </UButton>
      </div>
    </section>

    <!-- Filters -->
    <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <USelect
        v-model="selectedCourseFilter"
        :items="courseFilterItems"
        value-key="value"
        class="w-full sm:max-w-xs"
      />
      <UInput
        v-model="search"
        icon="i-lucide-search"
        :placeholder="t('common.search')"
        class="w-full sm:max-w-xs"
      />
    </div>

    <!-- Materials Bento Grid -->
    <div v-if="loading" class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
      <div v-for="n in 6" :key="n" class="tone-slate surface-bento space-y-3 rounded-3xl p-5">
        <div class="shimmer-bar h-5 w-2/3 rounded-full" />
        <div class="shimmer-bar h-12 rounded-2xl" />
      </div>
    </div>

    <EmptyStateCard
      v-else-if="filteredFiles.length === 0"
      icon="i-lucide-folder-open"
      :title="t('materials.noMaterials')"
      tone="sky"
    />

    <div v-else class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
      <article
        v-for="(file, idx) in filteredFiles"
        :key="file.id"
        :class="`tone-${cardTone(idx)}`"
        class="surface-tile surface-tile-interactive relative flex h-full flex-col justify-between gap-4 overflow-hidden rounded-3xl p-5"
      >
        <span
          class="pointer-events-none absolute -top-10 -right-10 size-28 rounded-full opacity-18 blur-2xl"
          style="background: var(--tone)"
          aria-hidden="true"
        />

        <div class="relative space-y-3">
          <div class="flex items-start justify-between gap-3">
            <div class="flex min-w-0 items-center gap-3">
              <ToneAvatarOrb icon="i-lucide-file-text" :tone="cardTone(idx)" size="md" />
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
          </div>

          <div class="grid grid-cols-2 gap-2">
            <div class="lum-subtile col-span-2 rounded-2xl p-2.5">
              <div
                class="text-[10px] font-semibold tracking-wide text-[var(--lum-muted)] uppercase"
              >
                {{ t('materials.courseLabel') }}
              </div>
              <div class="mt-0.5 truncate text-xs font-semibold text-[var(--lum-fg)]">
                {{ file.courseTitle || '—' }}
              </div>
            </div>
            <div class="lum-subtile rounded-2xl p-2.5">
              <div
                class="text-[10px] font-semibold tracking-wide text-[var(--lum-muted)] uppercase"
              >
                {{ locale === 'en' ? 'Uploaded by' : 'Von' }}
              </div>
              <div class="mt-0.5 truncate text-xs font-medium text-[var(--lum-fg)]">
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
