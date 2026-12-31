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
    class="surface-tile surface-tile-interactive relative flex h-full flex-col justify-between gap-4 overflow-hidden p-4 sm:p-5"
  >
    <div class="relative flex items-start justify-between gap-3">
      <p class="text-xs font-semibold tracking-wide text-[var(--lum-muted)]">{{ label }}</p>
      <span
        class="lum-orb grid size-10 shrink-0 place-items-center rounded-full"
        aria-hidden="true"
      >
        <UIcon :name="icon" class="size-4.5" />
      </span>
    </div>

    <div class="relative min-w-0 space-y-2">
      <p
        class="truncate text-xl font-bold tracking-tight text-[var(--lum-fg)] sm:text-2xl 2xl:text-3xl"
        :class="mono ? 'font-mono-num' : 'font-display'"
      >
        {{ value }}
      </p>
      <span
        v-if="sub"
        class="lum-pill-tone inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
      >
        <span class="size-1.5 shrink-0 rounded-full bg-[var(--tone)]" aria-hidden="true" />
        {{ sub }}
      </span>
    </div>
  </div>
</template>
