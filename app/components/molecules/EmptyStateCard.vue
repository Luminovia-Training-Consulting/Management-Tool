<script setup lang="ts">
import { LUMINOVIA_TONES, type LuminoviaTone } from '#shared/schemas/common'

const props = withDefaults(
  defineProps<{
    icon: string
    title: string
    description?: string
    tone?: LuminoviaTone
  }>(),
  {
    description: undefined,
    tone: 'slate',
  },
)

const safeTone = computed<LuminoviaTone>(() =>
  LUMINOVIA_TONES.includes(props.tone) ? props.tone : 'slate',
)
</script>

<template>
  <div
    :class="`tone-${safeTone}`"
    class="lum-card flex flex-col items-center justify-center gap-3 rounded-2xl p-8 text-center sm:p-10"
  >
    <div class="lum-pill-tone grid size-12 place-items-center rounded-2xl" aria-hidden="true">
      <UIcon :name="icon" class="size-6" />
    </div>

    <div class="space-y-1">
      <h2 class="font-display text-base font-bold text-[var(--lum-fg)] sm:text-lg">{{ title }}</h2>
      <p v-if="description" class="mx-auto max-w-md text-sm text-[var(--lum-muted)]">
        {{ description }}
      </p>
    </div>

    <div v-if="$slots.action" class="pt-1">
      <slot name="action" />
    </div>
  </div>
</template>
