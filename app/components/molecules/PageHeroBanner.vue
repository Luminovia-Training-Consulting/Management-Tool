<script setup lang="ts">
import { safeTone as normalizeTone, type LuminoviaTone } from '#shared/schemas/common'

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

const safeTone = computed<LuminoviaTone>(() => normalizeTone(props.tone, 'blue'))
</script>

<template>
  <section
    :class="`tone-${safeTone}`"
    class="surface-hero relative flex flex-col gap-4 overflow-hidden p-4 sm:p-6 @2xl:flex-row @2xl:flex-wrap @2xl:items-center @2xl:justify-between lg:p-7"
  >
    <div class="relative min-w-[16rem] flex-1 space-y-2">
      <span
        v-if="eyebrow"
        class="lum-pill-tone inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold tracking-wider uppercase"
      >
        <span class="size-1.5 rounded-full bg-[var(--tone-vivid,var(--tone))]" aria-hidden="true" />
        {{ eyebrow }}
      </span>
      <h1 class="font-display text-2xl font-bold tracking-tight text-[var(--lum-fg)] sm:text-3xl">
        {{ title }}
      </h1>
      <p
        v-if="subtitle"
        class="max-w-2xl text-sm leading-relaxed text-[var(--lum-muted)] sm:text-base"
      >
        {{ subtitle }}
      </p>
    </div>

    <div
      v-if="$slots.actions"
      class="relative flex max-w-full flex-wrap items-center gap-2 @2xl:justify-end"
    >
      <slot name="actions" />
    </div>
  </section>
</template>
