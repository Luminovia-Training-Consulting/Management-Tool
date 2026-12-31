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
    class="surface-hero relative flex flex-col gap-5 overflow-hidden rounded-3xl p-6 sm:flex-row sm:items-center sm:justify-between sm:p-8"
  >
    <span
      class="pointer-events-none absolute -top-16 -right-12 size-56 rounded-full opacity-22 blur-3xl"
      style="background: var(--tone)"
      aria-hidden="true"
    />
    <span
      class="pointer-events-none absolute -bottom-20 left-1/3 size-44 rounded-full opacity-10 blur-3xl"
      style="background: color-mix(in oklab, var(--tone, var(--lum-primary)) 50%, var(--lum-brand))"
      aria-hidden="true"
    />

    <div class="relative min-w-0 space-y-2.5">
      <span
        v-if="eyebrow"
        class="lum-pill-tone inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold tracking-wider uppercase"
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

    <div v-if="$slots.actions" class="relative flex shrink-0 flex-wrap items-center gap-2.5">
      <slot name="actions" />
    </div>
  </section>
</template>
