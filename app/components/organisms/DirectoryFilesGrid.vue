<script setup lang="ts">
import type { FileCategory, LuminoviaTone } from '#shared/schemas/common'

export interface DirectoryFileRow {
  id: string
  ownerUserId: string
  ownerName: string
  ownerAvatarFileId?: string | null
  companyId: string | null
  courseId: string | null
  category: FileCategory
  label: string
  originalName: string
  mimeType: string
  sizeBytes: number
  createdAt: string
}

const props = defineProps<{
  files: DirectoryFileRow[]
  loading: boolean
}>()

const emit = defineEmits<{
  preview: [file: DirectoryFileRow]
  edit: [file: DirectoryFileRow]
  delete: [file: DirectoryFileRow]
}>()

const { locale, t } = useLocale()

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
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
      return 'Material'
    case 'avatar':
      return 'Avatar'
  }
}
</script>

<template>
  <div v-if="loading" class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
    <div v-for="n in 6" :key="n" class="tone-slate surface-bento space-y-3 rounded-3xl p-5">
      <div class="shimmer-bar h-10 rounded-2xl" />
      <div class="shimmer-bar h-12 rounded-2xl" />
    </div>
  </div>

  <EmptyStateCard
    v-else-if="props.files.length === 0"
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
      v-for="file in props.files"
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
        <div class="lum-subtile col-span-2 flex items-center gap-2.5 rounded-2xl p-2.5">
          <ToneAvatarOrb
            :name="file.ownerName"
            :avatar-file-id="file.ownerAvatarFileId ?? null"
            size="sm"
          />
          <div class="min-w-0">
            <div class="text-[10px] font-semibold tracking-wide text-[var(--lum-muted)] uppercase">
              {{ locale === 'en' ? 'Owner' : 'Eigentümer' }}
            </div>
            <div class="truncate text-xs font-semibold text-[var(--lum-fg)]">
              {{ file.ownerName }}
            </div>
          </div>
        </div>
        <div class="lum-subtile rounded-2xl p-2.5">
          <div class="text-[10px] font-semibold tracking-wide text-[var(--lum-muted)] uppercase">
            {{ locale === 'en' ? 'Size' : 'Größe' }}
          </div>
          <div class="font-mono-num mt-0.5 text-xs font-bold text-[var(--lum-fg)]">
            {{ formatSize(file.sizeBytes) }}
          </div>
        </div>
        <div class="lum-subtile rounded-2xl p-2.5">
          <div class="text-[10px] font-semibold tracking-wide text-[var(--lum-muted)] uppercase">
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
          @click="emit('preview', file)"
        />
        <UButton
          color="neutral"
          variant="soft"
          size="sm"
          icon="i-lucide-pencil"
          class="rounded-full"
          :aria-label="t('common.edit')"
          @click="emit('edit', file)"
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
          @click="emit('delete', file)"
        />
      </div>
    </article>
  </div>
</template>
