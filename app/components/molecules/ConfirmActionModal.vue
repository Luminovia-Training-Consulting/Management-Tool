<script setup lang="ts">
const open = defineModel<boolean>('open', { default: false })

const props = withDefaults(
  defineProps<{
    title: string
    description?: string
    danger?: boolean
    loading?: boolean
  }>(),
  {
    description: undefined,
    danger: false,
    loading: false,
  },
)

const emit = defineEmits<{
  confirm: []
}>()

const { t } = useLocale()

const resolvedConfirmLabel = computed(() =>
  props.danger ? t('common.confirmDeleteAction') : t('common.confirm'),
)

const resolvedDescription = computed(
  () => props.description ?? (props.danger ? t('common.confirmDeleteDesc') : undefined),
)
</script>

<template>
  <UModal
    v-model:open="open"
    :title="title"
    :description="danger ? undefined : resolvedDescription"
    :ui="{ overlay: 'z-[90]', content: 'lum-glass-popover z-[90] rounded-3xl' }"
  >
    <template v-if="(danger && resolvedDescription) || $slots.default" #body>
      <div class="space-y-3">
        <div
          v-if="danger && resolvedDescription"
          class="flex items-start gap-2.5 rounded-xl border border-rose-500/25 bg-rose-500/8 p-3 text-sm text-rose-800 dark:text-rose-200"
        >
          <UIcon
            name="i-lucide-alert-triangle"
            class="mt-0.5 size-4 shrink-0 text-rose-600 dark:text-rose-300"
            aria-hidden="true"
          />
          <span class="leading-relaxed">{{ resolvedDescription }}</span>
        </div>
        <slot />
      </div>
    </template>

    <template #footer>
      <div class="flex w-full items-center justify-end gap-2.5">
        <UButton color="neutral" variant="outline" :disabled="loading" @click="open = false">
          {{ t('common.cancel') }}
        </UButton>
        <UButton :color="danger ? 'error' : 'primary'" :loading="loading" @click="emit('confirm')">
          {{ resolvedConfirmLabel }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>
