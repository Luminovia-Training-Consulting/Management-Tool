<script setup lang="ts">
const { locale, toggleLocale, t } = useLocale()
const colorMode = useColorMode()

const colorModeAriaLabel = computed(() =>
  colorMode.value === 'dark' ? t('common.lightMode') : t('common.darkMode'),
)
</script>

<template>
  <div class="lum-app-canvas relative flex min-h-dvh flex-col overflow-x-clip text-[var(--lum-fg)]">
    <header class="relative z-10 flex items-center justify-end px-4 py-4 sm:px-6 lg:px-8">
      <div class="lum-glass-pill inline-flex items-center gap-1 rounded-full p-1">
        <UButton
          color="neutral"
          variant="ghost"
          size="xs"
          icon="i-lucide-languages"
          class="rounded-full px-2.5 text-[var(--lum-fg)] hover:bg-[var(--lum-accent)]/70"
          :aria-label="
            locale === 'de' ? 'Switch language to English' : 'Sprache auf Deutsch wechseln'
          "
          @click="toggleLocale"
        >
          <span class="font-mono-num text-[11px] font-semibold">{{ locale.toUpperCase() }}</span>
        </UButton>
        <span class="h-4 w-px bg-[var(--lum-hairline)]" aria-hidden="true" />
        <UColorModeButton
          color="neutral"
          variant="ghost"
          size="xs"
          class="rounded-full text-[var(--lum-fg)] hover:bg-[var(--lum-accent)]/70"
          :aria-label="colorModeAriaLabel"
        />
      </div>
    </header>

    <main class="relative z-10 flex flex-1 flex-col">
      <slot />
    </main>
  </div>
</template>
