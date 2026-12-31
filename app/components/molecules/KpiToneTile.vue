<script setup lang="ts">
import { safeTone as normalizeTone, type LuminoviaTone } from '#shared/schemas/common'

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

const safeTone = computed<LuminoviaTone>(() => normalizeTone(props.tone, 'blue'))
</script>

<template>
  <div
    :class="`tone-${safeTone}`"
    class="surface-tile surface-tile-interactive relative flex h-full flex-col justify-between gap-4 overflow-hidden p-5 sm:p-6"
  >
    <div class="relative flex items-start justify-between gap-3">
      <p class="text-sm font-semibold text-[var(--lum-muted)]">{{ label }}</p>
      <span class="lum-orb grid size-11 shrink-0 place-items-center rounded-2xl" aria-hidden="true">
        <UIcon :name="icon" class="size-5" />
      </span>
    </div>

    <div class="relative min-w-0 space-y-2">
      <p
        class="truncate text-2xl font-bold tracking-tight text-[var(--lum-fg)] sm:text-3xl"
        :class="mono ? 'font-mono-num' : 'font-display'"
      >
        {{ value }}
      </p>
      <span
        v-if="sub"
        class="lum-pill-tone inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold"
      >
        <span
          class="size-1.5 shrink-0 rounded-full bg-[var(--tone-vivid,var(--tone))]"
          aria-hidden="true"
        />
        {{ sub }}
      </span>
    </div>
  </div>
</template>
