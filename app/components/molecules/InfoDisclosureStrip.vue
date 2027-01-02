<script setup lang="ts">
export interface DisclosureItem {
  icon?: string
  label: string
  text: string
}

withDefaults(
  defineProps<{
    title: string
    summary: string
    items?: DisclosureItem[]
    defaultOpen?: boolean
    icon?: string
  }>(),
  {
    items: () => [],
    defaultOpen: false,
    icon: 'i-lucide-info',
  },
)
</script>

<template>
  <details
    class="lum-disclosure lum-card group rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] transition-colors"
    :open="defaultOpen || undefined"
  >
    <summary
      class="flex items-center justify-between gap-3 rounded-2xl px-4 py-3 text-left focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none"
    >
      <div class="flex min-w-0 items-center gap-3">
        <span
          class="grid size-8 shrink-0 place-items-center rounded-xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] text-[var(--lum-muted)]"
          aria-hidden="true"
        >
          <UIcon :name="icon" class="size-4" />
        </span>
        <div class="min-w-0">
          <div class="truncate text-sm font-semibold text-[var(--lum-fg)]">{{ title }}</div>
          <p class="truncate text-xs text-[var(--lum-muted)]">{{ summary }}</p>
        </div>
      </div>
      <UIcon
        name="i-lucide-chevron-down"
        class="lum-disclosure-chevron size-4 shrink-0 text-[var(--lum-muted)]"
        aria-hidden="true"
      />
    </summary>

    <div class="border-t border-[var(--lum-hairline)] px-4 pt-3 pb-4">
      <div
        v-if="items.length > 0"
        class="grid gap-3 sm:grid-cols-2"
        :class="items.length >= 3 ? 'lg:grid-cols-3' : ''"
      >
        <div
          v-for="(item, idx) in items"
          :key="`${item.label}-${idx}`"
          class="rounded-xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)]/60 p-3"
        >
          <div class="flex items-center gap-1.5 text-xs font-semibold text-[var(--lum-fg)]">
            <UIcon
              v-if="item.icon"
              :name="item.icon"
              class="size-3.5 shrink-0 text-[var(--lum-muted)]"
              aria-hidden="true"
            />
            <span>{{ item.label }}</span>
          </div>
          <p class="mt-1 text-xs leading-relaxed text-[var(--lum-muted)]">{{ item.text }}</p>
        </div>
      </div>
      <slot />
    </div>
  </details>
</template>
