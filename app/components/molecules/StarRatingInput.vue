<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    modelValue: number
    readonly?: boolean
    size?: 'sm' | 'md'
  }>(),
  {
    readonly: false,
    size: 'md',
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: number]
}>()

const { locale, t } = useLocale()

const clampedValue = computed(() => {
  const num = Number(props.modelValue)
  if (!Number.isFinite(num)) return 0
  return Math.max(0, Math.min(5, num))
})

const hoverValue = ref<number | null>(null)
const inputEl = ref<HTMLInputElement | null>(null)

const displayValue = computed(() => {
  if (!props.readonly && hoverValue.value !== null) {
    return hoverValue.value
  }
  return clampedValue.value
})

const starSizePx = computed(() => (props.size === 'sm' ? '1.25rem' : '1.75rem'))

const ariaValueText = computed(() => {
  if (clampedValue.value === 0) {
    return locale.value === 'en' ? 'Not rated' : 'Nicht bewertet'
  }
  const formatted = Number.isInteger(clampedValue.value)
    ? String(clampedValue.value)
    : clampedValue.value.toFixed(1)
  return locale.value === 'en' ? `${formatted} out of 5 stars` : `${formatted} von 5 Sternen`
})

const groupAriaLabel = computed(() => t('directory.starsLabel'))

function onInput(event: Event) {
  const target = event.target as HTMLInputElement
  const next = Math.max(1, Math.min(5, Math.round(Number(target.value))))
  hoverValue.value = null
  emit('update:modelValue', next)
}

function onPointerMove(event: PointerEvent) {
  if (props.readonly || event.pointerType === 'touch' || !inputEl.value) return
  const rect = inputEl.value.getBoundingClientRect()
  if (rect.width <= 0) return
  const isRtl = getComputedStyle(inputEl.value).direction === 'rtl'
  const offsetX = isRtl ? rect.right - event.clientX : event.clientX - rect.left
  const raw = Math.ceil((offsetX / rect.width) * 5)
  hoverValue.value = Math.max(1, Math.min(5, raw))
}

function clearHover() {
  hoverValue.value = null
}

function onClickSelect(event: MouseEvent) {
  if (props.readonly || !inputEl.value) return
  // Handle clicking when modelValue is 0 (range defaults to midpoint visually in browsers unless snapped)
  if (clampedValue.value === 0) {
    const rect = inputEl.value.getBoundingClientRect()
    if (rect.width <= 0) return
    const isRtl = getComputedStyle(inputEl.value).direction === 'rtl'
    const offsetX = isRtl ? rect.right - event.clientX : event.clientX - rect.left
    const next = Math.max(1, Math.min(5, Math.ceil((offsetX / rect.width) * 5)))
    hoverValue.value = null
    emit('update:modelValue', next)
  }
}
</script>

<template>
  <div
    class="star-rating-wrapper inline-flex items-center gap-2"
    :style="{
      '--star-size': starSizePx,
      '--control-value': String(displayValue),
    }"
  >
    <meter
      v-if="readonly"
      class="lum-star-rating"
      min="0"
      max="5"
      :value="clampedValue"
      :aria-label="groupAriaLabel"
      :aria-valuetext="ariaValueText"
    >
      {{ ariaValueText }}
    </meter>

    <input
      v-else
      ref="inputEl"
      type="range"
      class="lum-star-rating"
      min="1"
      max="5"
      step="1"
      :value="clampedValue || 1"
      :aria-label="groupAriaLabel"
      :aria-valuetext="ariaValueText"
      @input="onInput"
      @pointermove="onPointerMove"
      @pointerleave="clearHover"
      @pointercancel="clearHover"
      @blur="clearHover"
      @click="onClickSelect"
    />

    <span
      v-if="clampedValue > 0 || !readonly"
      aria-hidden="true"
      class="font-mono-num text-xs font-medium text-[var(--lum-muted)]"
    >
      {{
        clampedValue > 0
          ? `${Number.isInteger(clampedValue) ? clampedValue : clampedValue.toFixed(1)}/5`
          : '–/5'
      }}
    </span>
  </div>
</template>

<style scoped>
.star-rating-wrapper {
  --star-filled: #f59e0b;
  --star-empty: #cbd5e1;
  --icon-star: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath fill='%23000' d='M12 2.25l2.92 5.91 6.53.95-4.72 4.6 1.11 6.5L12 17.14l-5.84 3.07 1.11-6.5-4.72-4.6 6.53-.95L12 2.25z'/%3E%3C/svg%3E");
}

:global(.dark) .star-rating-wrapper {
  --star-filled: #fbbf24;
  --star-empty: #475569;
}

.lum-star-rating {
  --_fill-stop: calc((var(--control-value) / 5) * 100%);
  inline-size: calc(var(--star-size) * 5);
  block-size: var(--star-size);
  appearance: none;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
}

@media (forced-colors: active) {
  .star-rating-wrapper {
    --star-filled: Highlight;
    --star-empty: color-mix(in srgb, CanvasText 40%, Canvas);
  }

  .lum-star-rating,
  .lum-star-rating::-webkit-meter-bar,
  .lum-star-rating::-webkit-slider-runnable-track,
  .lum-star-rating::-webkit-slider-thumb,
  .lum-star-rating::-moz-meter-bar,
  .lum-star-rating::-moz-range-track,
  .lum-star-rating::-moz-range-thumb {
    forced-color-adjust: none;
  }
}

meter.lum-star-rating {
  display: block;
  background: linear-gradient(
    to right,
    var(--star-filled) var(--_fill-stop),
    var(--star-empty) var(--_fill-stop)
  );
  mask: var(--icon-star) 0 0 / var(--star-size) var(--star-size) repeat-x;
}

meter.lum-star-rating:dir(rtl) {
  background: linear-gradient(
    to left,
    var(--star-filled) var(--_fill-stop),
    var(--star-empty) var(--_fill-stop)
  );
}

meter.lum-star-rating::-moz-meter-bar {
  appearance: none;
  border: 0;
  background: none;
}

meter.lum-star-rating::-webkit-meter-bar,
meter.lum-star-rating::-webkit-meter-optimum-value,
meter.lum-star-rating::-webkit-meter-suboptimum-value,
meter.lum-star-rating::-webkit-meter-even-less-good-value {
  appearance: none;
  border: 0;
  background: none;
}

meter.lum-star-rating::-webkit-meter-bar {
  block-size: 100%;
  inline-size: 100%;
}

input[type='range'].lum-star-rating {
  cursor: pointer;
  border-radius: 0.375rem;
}

input[type='range'].lum-star-rating:focus-visible {
  outline: 2px solid var(--lum-primary);
  outline-offset: 3px;
}

input[type='range'].lum-star-rating::-webkit-slider-runnable-track {
  block-size: 100%;
  background: linear-gradient(
    to right,
    var(--star-filled) var(--_fill-stop),
    var(--star-empty) var(--_fill-stop)
  );
  mask: var(--icon-star) 0 0 / var(--star-size) var(--star-size) repeat-x;
}

input[type='range'].lum-star-rating:dir(rtl)::-webkit-slider-runnable-track {
  background: linear-gradient(
    to left,
    var(--star-filled) var(--_fill-stop),
    var(--star-empty) var(--_fill-stop)
  );
}

input[type='range'].lum-star-rating::-moz-range-track {
  block-size: 100%;
  background: linear-gradient(
    to right,
    var(--star-filled) var(--_fill-stop),
    var(--star-empty) var(--_fill-stop)
  );
  mask: var(--icon-star) 0 0 / var(--star-size) var(--star-size) repeat-x;
}

input[type='range'].lum-star-rating:dir(rtl)::-moz-range-track {
  background: linear-gradient(
    to left,
    var(--star-filled) var(--_fill-stop),
    var(--star-empty) var(--_fill-stop)
  );
}

input[type='range'].lum-star-rating::-webkit-slider-thumb {
  appearance: none;
  inline-size: var(--star-size);
  block-size: 100%;
  border: 0;
  background: transparent;
  box-shadow: none;
}

input[type='range'].lum-star-rating::-moz-range-thumb {
  inline-size: var(--star-size);
  block-size: 100%;
  border: 0;
  background: transparent;
}
</style>
