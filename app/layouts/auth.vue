<script setup lang="ts">
const { locale, toggleLocale, t } = useLocale()
const colorMode = useColorMode()

const colorModeAriaLabel = computed(() =>
  colorMode.value === 'dark' ? t('common.lightMode') : t('common.darkMode'),
)
</script>

<template>
  <div class="relative flex min-h-dvh flex-col overflow-x-clip bg-[var(--lum-canvas)]">
    <div
      aria-hidden="true"
      class="pointer-events-none absolute -top-32 -left-24 size-96 rounded-full bg-[var(--lum-blob-blue)]/10 blur-3xl"
    />
    <div
      aria-hidden="true"
      class="pointer-events-none absolute right-0 bottom-0 size-80 rounded-full bg-[var(--lum-blob-mint)]/15 blur-3xl"
    />

    <header class="relative z-10 flex items-center justify-end gap-2 px-4 py-4 sm:px-6 lg:px-8">
      <UButton
        color="neutral"
        variant="outline"
        size="sm"
        icon="i-lucide-languages"
        class="bg-[var(--lum-surface)]/85 backdrop-blur-sm"
        :aria-label="
          locale === 'de' ? 'Switch language to English' : 'Sprache auf Deutsch wechseln'
        "
        @click="toggleLocale"
      >
        <span class="font-mono-num text-xs font-semibold">{{ locale.toUpperCase() }}</span>
      </UButton>
      <UColorModeButton
        color="neutral"
        variant="outline"
        size="sm"
        class="bg-[var(--lum-surface)]/85 backdrop-blur-sm"
        :aria-label="colorModeAriaLabel"
      />
    </header>

    <main class="relative z-10 flex flex-1 flex-col">
      <slot />
    </main>
  </div>
</template>
