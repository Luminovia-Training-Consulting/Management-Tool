<script setup lang="ts">
import { formatEuroCents } from '#shared/utils/money'

const props = withDefaults(
  defineProps<{
    cents: number
    muted?: boolean
  }>(),
  {
    muted: false,
  },
)

const { locale } = useLocale()

const formatted = computed(() => formatEuroCents(props.cents, locale.value))
</script>

<template>
  <span
    class="font-mono-num whitespace-nowrap"
    :class="muted ? 'text-[var(--lum-muted)]' : 'font-semibold text-[var(--lum-fg)]'"
  >
    {{ formatted }}
  </span>
</template>
