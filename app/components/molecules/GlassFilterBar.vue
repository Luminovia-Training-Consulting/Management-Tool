<script setup lang="ts">
import type { LuminoviaTone } from '#shared/schemas/common'

export interface FilterChipItem {
  key: string
  label: string
  tone?: LuminoviaTone
  icon?: string
}

const search = defineModel<string>('search', { default: '' })

const props = withDefaults(
  defineProps<{
    placeholder?: string
    activeCount?: number
    chips?: FilterChipItem[]
    toolbarLabel?: string
  }>(),
  {
    placeholder: undefined,
    activeCount: 0,
    chips: () => [],
    toolbarLabel: undefined,
  },
)

const emit = defineEmits<{
  reset: []
  removeChip: [key: string]
}>()

const { locale, t } = useLocale()
const popoverOpen = ref(false)

const resetLabel = computed(() => (locale.value === 'en' ? 'Reset filters' : 'Filter zurücksetzen'))

const hasChipsRow = computed(() => props.chips.length > 0)
</script>

<template>
  <div class="space-y-2">
    <div
      role="search"
      :aria-label="toolbarLabel ?? t('common.filter')"
      class="lum-glass-panel flex flex-wrap items-center justify-between gap-2 rounded-2xl p-2 sm:rounded-full sm:px-2.5 sm:py-1.5"
    >
      <!-- Optional inline primary segmented tabs -->
      <div
        v-if="$slots.tabs"
        class="lum-scrollbar flex max-w-full min-w-0 items-center gap-1 overflow-x-auto py-0.5"
      >
        <slot name="tabs" />
      </div>

      <!-- Translucent search input + optional actions + sleek Filter popover trigger -->
      <div
        class="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2"
        :class="$slots.tabs ? 'sm:flex-initial' : 'w-full justify-between'"
      >
        <div
          class="lum-glass-pill flex h-9 min-w-[12rem] flex-1 items-center gap-2 rounded-full px-3 focus-within:border-[var(--lum-primary)] focus-within:ring-2 focus-within:ring-[var(--lum-primary)]/25"
          :class="$slots.tabs ? 'sm:w-60 sm:flex-initial lg:w-72' : 'sm:max-w-sm'"
        >
          <UIcon
            name="i-lucide-search"
            class="size-4 shrink-0 text-[var(--lum-muted)]"
            aria-hidden="true"
          />
          <input
            v-model="search"
            type="search"
            :placeholder="placeholder ?? t('common.search')"
            :aria-label="placeholder ?? t('common.search')"
            class="h-full w-full min-w-0 bg-transparent text-xs font-medium text-[var(--lum-fg)] placeholder:text-[var(--lum-muted)]/75 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
          />
          <button
            v-if="search"
            type="button"
            :aria-label="t('common.reset')"
            class="grid size-5 shrink-0 cursor-pointer place-items-center rounded-full text-[var(--lum-muted)] transition-colors hover:bg-[var(--lum-surface-muted)] hover:text-[var(--lum-fg)] focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none"
            @click="search = ''"
          >
            <UIcon name="i-lucide-x" class="size-3.5" aria-hidden="true" />
          </button>
        </div>

        <div class="flex flex-wrap items-center gap-1.5">
          <slot name="actions" />

          <UPopover
            v-if="$slots.filters"
            v-model:open="popoverOpen"
            :content="{ align: 'end', sideOffset: 8 }"
            :ui="{
              content: 'lum-glass-popover z-[70] w-[min(23rem,calc(100vw-1.5rem))] rounded-2xl p-4',
            }"
          >
            <button
              type="button"
              :aria-expanded="popoverOpen"
              class="lum-glass-pill inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition-all focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none"
              :class="
                activeCount > 0 || popoverOpen
                  ? 'border-[var(--lum-primary)]/50 bg-[var(--lum-accent)]/75 text-[var(--lum-primary)]'
                  : 'text-[var(--lum-fg)]'
              "
            >
              <UIcon name="i-lucide-sliders-horizontal" class="size-3.5" aria-hidden="true" />
              <span>{{ t('common.filter') }}</span>
              <span
                v-if="activeCount > 0"
                class="font-mono-num grid size-4.5 place-items-center rounded-full bg-[var(--lum-primary)] px-1 text-[10px] font-bold text-[var(--lum-primary-fg)]"
              >
                {{ activeCount }}
              </span>
            </button>

            <template #content="{ close }">
              <div class="space-y-3.5 text-[var(--lum-fg)]">
                <div
                  class="flex items-center justify-between gap-2 border-b border-[var(--lum-hairline)] pb-2.5"
                >
                  <div class="flex items-center gap-1.5 text-xs font-bold">
                    <UIcon
                      name="i-lucide-sliders-horizontal"
                      class="size-3.5 text-[var(--lum-primary)]"
                      aria-hidden="true"
                    />
                    <span>{{ t('common.filter') }}</span>
                  </div>
                  <button
                    v-if="activeCount > 0"
                    type="button"
                    class="cursor-pointer rounded-full px-2 py-0.5 text-[11px] font-semibold text-[var(--lum-primary)] transition-colors hover:bg-[var(--lum-accent)] focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none"
                    @click="emit('reset')"
                  >
                    {{ resetLabel }}
                  </button>
                </div>

                <div class="space-y-3">
                  <slot name="filters" :close="close" />
                </div>
              </div>
            </template>
          </UPopover>
        </div>
      </div>
    </div>

    <!-- Subtle horizontal row of dismissible active-filter micro-chips -->
    <div
      v-if="hasChipsRow || $slots.chips"
      class="flex flex-wrap items-center gap-1.5 px-1"
      aria-live="polite"
    >
      <span
        v-for="chip in chips"
        :key="chip.key"
        :class="
          chip.tone ? `tone-${chip.tone} lum-pill-tone` : 'lum-glass-pill text-[var(--lum-fg)]'
        "
        class="inline-flex items-center gap-1.5 rounded-full py-0.5 pr-1.5 pl-2.5 text-[11px] font-semibold"
      >
        <UIcon v-if="chip.icon" :name="chip.icon" class="size-3 shrink-0" aria-hidden="true" />
        <span class="max-w-48 truncate">{{ chip.label }}</span>
        <button
          type="button"
          :aria-label="`${t('common.delete')} ${chip.label}`"
          class="grid size-4 shrink-0 cursor-pointer place-items-center rounded-full opacity-75 transition-opacity hover:bg-black/10 hover:opacity-100 focus-visible:ring-1 focus-visible:ring-current focus-visible:outline-none dark:hover:bg-white/15"
          @click="emit('removeChip', chip.key)"
        >
          <UIcon name="i-lucide-x" class="size-2.5" aria-hidden="true" />
        </button>
      </span>

      <slot name="chips" />

      <button
        v-if="activeCount > 1"
        type="button"
        class="cursor-pointer rounded-full px-2.5 py-0.5 text-[11px] font-semibold text-[var(--lum-muted)] underline-offset-2 transition-colors hover:text-[var(--lum-primary)] hover:underline focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none"
        @click="emit('reset')"
      >
        {{ resetLabel }}
      </button>
    </div>
  </div>
</template>
