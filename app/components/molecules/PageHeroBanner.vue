<script setup lang="ts">
import { LUMINOVIA_TONES, type LuminoviaTone } from '#shared/schemas/common'

const props = withDefaults(
  defineProps<{
    eyebrow?: string
    title: string
    subtitle?: string
    tone?: LuminoviaTone
  }>(),
  {
    eyebrow: undefined,
    subtitle: undefined,
    tone: 'blue',
  },
)

const safeTone = computed<LuminoviaTone>(() =>
  LUMINOVIA_TONES.includes(props.tone) ? props.tone : 'blue',
)
</script>

<template>
  <section
    :class="`tone-${safeTone}`"
    class="surface-hero flex flex-col gap-4 rounded-2xl p-5 sm:flex-row sm:items-center sm:justify-between sm:p-7"
  >
    <div class="min-w-0 space-y-2">
      <span
        v-if="eyebrow"
        class="lum-pill-tone inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold tracking-wider uppercase"
      >
        <span class="size-1.5 rounded-full bg-[var(--tone)]" aria-hidden="true" />
        {{ eyebrow }}
      </span>
      <h1 class="font-display text-2xl font-bold tracking-tight text-[var(--lum-fg)] sm:text-3xl">
        {{ title }}
      </h1>
      <p v-if="subtitle" class="max-w-2xl text-sm leading-relaxed text-[var(--lum-muted)]">
        {{ subtitle }}
      </p>
    </div>

    <div v-if="$slots.actions" class="flex shrink-0 flex-wrap items-center gap-2.5">
      <slot name="actions" />
    </div>
  </section>
</template>
