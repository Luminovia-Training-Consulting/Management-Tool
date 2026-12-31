<script setup lang="ts">
import { safeTone as normalizeTone, type LuminoviaTone } from '#shared/schemas/common'

const props = withDefaults(
  defineProps<{
    name: string
    tone?: LuminoviaTone
    code?: string
  }>(),
  {
    tone: 'slate',
    code: undefined,
  },
)

const safeTone = computed<LuminoviaTone>(() => normalizeTone(props.tone, 'slate'))
</script>

<template>
  <span
    :class="`tone-${safeTone}`"
    class="lum-pill-tone inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold"
  >
    <span class="size-1.5 shrink-0 rounded-full bg-[var(--tone)]" aria-hidden="true" />
    <span v-if="code" class="font-mono-num shrink-0">{{ code }}</span>
    <span class="truncate">{{ name }}</span>
  </span>
</template>
