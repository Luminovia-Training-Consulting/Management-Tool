<script setup lang="ts">
import type { CurrencyCode } from '#shared/schemas/common'

const props = withDefaults(
  defineProps<{
    cents: number
    currency?: CurrencyCode
    showConverted?: boolean
    compact?: boolean
    muted?: boolean
  }>(),
  {
    currency: 'EUR',
    showConverted: true,
    compact: false,
    muted: false,
  },
)

const { formatAmount } = useCurrency()

const display = computed(() =>
  formatAmount(props.cents, props.currency, {
    compact: props.compact,
    showConverted: props.showConverted,
  }),
)
</script>

<template>
  <span
    class="font-mono-num inline-flex flex-wrap items-baseline gap-1 whitespace-nowrap"
    :class="muted ? 'text-[var(--lum-muted)]' : 'font-semibold text-[var(--lum-fg)]'"
    :title="display.converted ? `≈ ${display.converted}` : undefined"
  >
    <span>{{ display.primary }}</span>
    <span v-if="display.converted" class="text-[11px] font-medium text-[var(--lum-muted)]">
      (≈ {{ display.converted }})
    </span>
  </span>
</template>
