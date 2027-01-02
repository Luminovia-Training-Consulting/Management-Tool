<script setup lang="ts">
import { formatBytes } from '#shared/utils/money'
import type { PreviewableFile } from '~/components/molecules/FilePreviewModal.vue'
import { formatApiError } from '~/utils/error'

interface CourseMaterialFile {
  id: string
  ownerUserId: string
  ownerName: string
  ownerAvatarFileId?: string | null
  courseId: string | null
  courseCode: string | null
  courseTitle: string | null
  templateId?: string | null
  category: string
  label: string
  originalName: string
  mimeType: string
  sizeBytes: number
  canDelete: boolean
  createdAt: string
}

const props = defineProps<{
  courseId?: string | null
  templateId?: string | null
  active: boolean
  canUpload: boolean
}>()

const emit = defineEmits<{
  navigateOverview: []
}>()

const { locale, t } = useLocale()
const toast = useToast()

const courseMaterials = ref<CourseMaterialFile[]>([])
const loadingMaterials = ref(false)
const materialLabel = ref('')
const materialFileObj = ref<File | null>(null)
const materialInputRef = ref<HTMLInputElement | null>(null)
const uploadingMaterial = ref(false)
const previewOpen = ref(false)
const previewFile = ref<PreviewableFile | null>(null)
const deleteConfirmOpen = ref(false)
const deleteTarget = ref<CourseMaterialFile | null>(null)
const deletingMaterial = ref(false)

function openPreview(file: PreviewableFile) {
  previewFile.value = file
  previewOpen.value = true
}

async function loadCourseMaterials() {
  if ((!props.courseId && !props.templateId) || !props.active) {
    courseMaterials.value = []
    return
  }
  loadingMaterials.value = true
  try {
    const query = props.courseId
      ? { category: 'material', sameCourseForId: props.courseId }
      : { category: 'material', templateId: props.templateId }
    const res = await $fetch<CourseMaterialFile[]>('/api/files', { query })
    courseMaterials.value = Array.isArray(res) ? res : []
  } catch {
    courseMaterials.value = []
  } finally {
    loadingMaterials.value = false
  }
}

watch(
  () => [props.active, props.courseId, props.templateId],
  () => {
    materialLabel.value = ''
    materialFileObj.value = null
    if (materialInputRef.value) materialInputRef.value.value = ''
    if (props.active && (props.courseId || props.templateId)) loadCourseMaterials()
    else courseMaterials.value = []
  },
  { immediate: true },
)

function onMaterialFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  materialFileObj.value = input.files?.[0] ?? null
}

async function uploadCourseMaterial() {
  if ((!props.courseId && !props.templateId) || !materialFileObj.value) return
  uploadingMaterial.value = true
  try {
    const fd = new FormData()
    fd.append('file', materialFileObj.value)
    fd.append('category', 'material')
    if (props.courseId) fd.append('courseId', props.courseId)
    else if (props.templateId) fd.append('templateId', props.templateId)
    if (materialLabel.value.trim()) fd.append('label', materialLabel.value.trim())
    const uploaded = await $fetch<CourseMaterialFile>('/api/files/upload', {
      method: 'POST',
      body: fd,
    })
    materialLabel.value = ''
    materialFileObj.value = null
    if (materialInputRef.value) materialInputRef.value.value = ''
    toast.add({ color: 'success', title: t('materials.uploaded') })
    if (uploaded?.id) {
      courseMaterials.value = [uploaded, ...courseMaterials.value]
    } else {
      await loadCourseMaterials()
    }
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    uploadingMaterial.value = false
  }
}

function promptDeleteMaterial(file: CourseMaterialFile) {
  deleteTarget.value = file
  deleteConfirmOpen.value = true
}

async function confirmDeleteMaterial() {
  if (!deleteTarget.value) return
  const fileId = deleteTarget.value.id
  deletingMaterial.value = true
  try {
    await $fetch(`/api/files/${fileId}`, { method: 'DELETE' })
    toast.add({ color: 'success', title: t('materials.deleted') })
    courseMaterials.value = courseMaterials.value.filter((f) => f.id !== fileId)
    deleteConfirmOpen.value = false
    deleteTarget.value = null
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    deletingMaterial.value = false
  }
}
</script>

<template>
  <div
    class="space-y-3 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] p-4"
  >
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-2 text-xs font-bold text-[var(--lum-fg)]">
        <UIcon name="i-lucide-folder-open" class="size-4 text-[var(--lum-primary)]" />
        <span>{{ t('materials.title') }}</span>
        <span class="font-mono-num text-[var(--lum-muted)]">({{ courseMaterials.length }})</span>
      </div>
      <NuxtLink
        to="/materials"
        class="text-xs font-semibold text-[var(--lum-primary)] hover:underline"
        @click="emit('navigateOverview')"
      >
        {{ locale === 'en' ? 'Open overview' : 'Zur Übersicht' }}
      </NuxtLink>
    </div>

    <div v-if="canUpload" class="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto]">
      <UInput
        v-model="materialLabel"
        size="sm"
        :placeholder="t('materials.labelLabel')"
        class="w-full"
      />
      <input
        ref="materialInputRef"
        type="file"
        accept=".pdf,.doc,.docx,.pptx,.xlsx,.md,.txt,.csv,.zip,.png,.jpg,.jpeg,.webp"
        :aria-label="t('common.upload')"
        class="block w-full rounded-xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-2 py-1.5 text-xs text-[var(--lum-fg)]"
        @change="onMaterialFileChange"
      />
      <UButton
        color="primary"
        variant="soft"
        size="sm"
        icon="i-lucide-upload"
        :disabled="!materialFileObj"
        :loading="uploadingMaterial"
        @click="uploadCourseMaterial"
      >
        {{ t('common.upload') }}
      </UButton>
    </div>

    <div v-if="loadingMaterials" class="shimmer-bar h-10 rounded-xl" />
    <p v-else-if="courseMaterials.length === 0" class="text-xs text-[var(--lum-muted)]">
      {{ t('materials.noMaterials') }}
    </p>
    <div v-else class="space-y-2">
      <div
        v-for="file in courseMaterials"
        :key="file.id"
        class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-3 py-2"
      >
        <div class="flex min-w-0 items-center gap-2.5">
          <ToneAvatarOrb
            :name="file.ownerName"
            :avatar-file-id="file.ownerAvatarFileId ?? null"
            size="sm"
          />
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="truncate text-xs font-semibold text-[var(--lum-fg)]">
                {{ file.label || file.originalName }}
              </span>
              <UBadge
                v-if="props.courseId && file.templateId && !file.courseId"
                color="neutral"
                variant="subtle"
                size="xs"
                class="rounded-full"
              >
                {{ locale === 'en' ? 'From template' : 'Aus Vorlage' }}
              </UBadge>
              <UBadge
                v-else-if="props.courseId && file.courseId && file.courseId !== props.courseId"
                color="info"
                variant="subtle"
                size="xs"
                class="rounded-full"
              >
                {{ t('materials.sharedFromSameCourse') }}
              </UBadge>
            </div>
            <div class="font-mono-num text-xs text-[var(--lum-muted)]">
              {{ file.ownerName }} · {{ formatBytes(file.sizeBytes) }}
            </div>
          </div>
        </div>
        <div class="flex shrink-0 items-center gap-1">
          <UButton
            color="primary"
            variant="ghost"
            size="xs"
            icon="i-lucide-eye"
            :aria-label="t('materials.preview')"
            @click="openPreview(file)"
          />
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
            v-if="file.canDelete"
            color="error"
            variant="ghost"
            size="xs"
            icon="i-lucide-trash-2"
            :aria-label="t('common.delete')"
            @click="promptDeleteMaterial(file)"
          />
        </div>
      </div>
    </div>

    <FilePreviewModal v-model:open="previewOpen" :file="previewFile" />

    <ConfirmActionModal
      v-model:open="deleteConfirmOpen"
      :title="t('common.confirmDeleteTitle')"
      :description="
        deleteTarget
          ? `${deleteTarget.label || deleteTarget.originalName} — ${t('common.confirmDeleteDesc')}`
          : t('common.confirmDeleteDesc')
      "
      danger
      :loading="deletingMaterial"
      @confirm="confirmDeleteMaterial"
    />
  </div>
</template>
