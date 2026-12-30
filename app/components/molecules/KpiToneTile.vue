<script setup lang="ts">
import { LUMINOVIA_TONES, type LuminoviaTone } from '#shared/schemas/common'

const props = withDefaults(
  defineProps<{
    label: string
    value: string | number
    sub?: string
    icon: string
    tone?: LuminoviaTone
    mono?: boolean
  }>(),
  {
    sub: undefined,
    tone: 'blue',
    mono: false,
  },
)

const safeTone = computed<LuminoviaTone>(() =>
  LUMINOVIA_TONES.includes(props.tone) ? props.tone : 'blue',
)
</script>

<template>
  <div
    :class="`tone-${safeTone}`"
    class="surface-tile flex h-full flex-col justify-between gap-3 rounded-2xl p-4 sm:p-5"
  >
    <div class="flex items-start justify-between gap-3">
      <p class="text-xs font-semibold tracking-wide text-[var(--lum-muted)]">{{ label }}</p>
      <span
        class="grid size-9 shrink-0 place-items-center rounded-xl border border-[var(--lum-hairline)]/70 bg-[var(--lum-surface)]/80 text-[var(--tone)]"
        aria-hidden="true"
      >
        <UIcon :name="icon" class="size-4" />
      </span>
    </div>

    <div class="space-y-1">
      <p
        class="text-2xl font-bold tracking-tight text-[var(--lum-fg)] sm:text-3xl"
        :class="mono ? 'font-mono-num' : 'font-display'"
      >
        {{ value }}
      </p>
      <p v-if="sub" class="text-xs text-[var(--lum-muted)]">{{ sub }}</p>
    </div>
  </div>
</template>
