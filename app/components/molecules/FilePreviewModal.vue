<script setup lang="ts">
export interface PreviewableFile {
  id: string
  originalName: string
  label?: string
  mimeType: string
}

const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{
  file: PreviewableFile | null
}>()

const { locale, t } = useLocale()

const inlineUrl = computed(() =>
  props.file ? `/api/files/${encodeURIComponent(props.file.id)}?inline=1` : '',
)
const downloadUrl = computed(() =>
  props.file ? `/api/files/${encodeURIComponent(props.file.id)}` : '',
)

const isImage = computed(() => Boolean(props.file?.mimeType.startsWith('image/')))
const isIframeSafe = computed(() => {
  const mime = props.file?.mimeType ?? ''
  return (
    mime === 'application/pdf' ||
    mime === 'text/plain' ||
    mime === 'text/markdown' ||
    mime === 'text/csv'
  )
})
</script>

<template>
  <UModal
    v-model:open="open"
    :title="
      file?.label || file?.originalName || (locale === 'en' ? 'File preview' : 'Dateivorschau')
    "
    :description="file?.label ? file.originalName : undefined"
    :ui="{ overlay: 'z-[80]', content: 'lum-glass-popover z-[80] max-w-4xl rounded-3xl' }"
  >
    <template #body>
      <div v-if="file" class="space-y-4">
        <div
          class="flex max-h-[68vh] min-h-[280px] items-center justify-center overflow-auto rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] p-3"
        >
          <img
            v-if="isImage"
            :src="inlineUrl"
            :alt="file.originalName"
            referrerpolicy="no-referrer"
            class="max-h-[64vh] w-auto rounded-xl object-contain"
          />
          <iframe
            v-else-if="isIframeSafe"
            :src="inlineUrl"
            :title="file.originalName"
            :sandbox="file.mimeType === 'application/pdf' ? undefined : ''"
            referrerpolicy="no-referrer"
            class="h-[64vh] w-full rounded-xl bg-white"
          />
          <div v-else class="space-y-2 py-12 text-center">
            <UIcon
              name="i-lucide-file-text"
              class="mx-auto size-10 text-[var(--lum-muted)]"
              aria-hidden="true"
            />
            <p class="text-sm font-medium text-[var(--lum-fg)]">
              {{
                locale === 'en'
                  ? 'Direct browser preview is not available for this file format.'
                  : 'Für dieses Dateiformat ist keine direkte Browser-Vorschau verfügbar.'
              }}
            </p>
            <p class="font-mono-num text-xs text-[var(--lum-muted)]">{{ file.mimeType }}</p>
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-end gap-2">
          <UButton
            v-if="isImage || isIframeSafe"
            :to="inlineUrl"
            external
            target="_blank"
            color="neutral"
            variant="outline"
            icon="i-lucide-arrow-up-right"
          >
            {{ locale === 'en' ? 'Open in tab' : 'In Tab öffnen' }}
          </UButton>
          <UButton :to="downloadUrl" external color="primary" icon="i-lucide-download">
            {{ t('common.download') }}
          </UButton>
        </div>
      </div>
    </template>
  </UModal>
</template>
