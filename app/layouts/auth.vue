<script setup lang="ts">
const { locale, toggleLocale, t } = useLocale()
const colorMode = useColorMode()
const runtimeConfig = useRuntimeConfig()

const commitHash = computed(() => String(runtimeConfig.public.commitHash || 'dev000').slice(0, 6))

const colorModeAriaLabel = computed(() =>
  colorMode.value === 'dark' ? t('common.lightMode') : t('common.darkMode'),
)
</script>

<template>
  <div class="lum-app-canvas relative flex min-h-dvh flex-col overflow-x-clip text-[var(--lum-fg)]">
    <div
      aria-hidden="true"
      class="pointer-events-none absolute inset-x-0 top-0 h-88 bg-[radial-gradient(48%_95%_at_25%_0%,rgba(29,78,216,0.08),transparent_68%),radial-gradient(44%_85%_at_78%_8%,rgba(16,185,129,0.06),transparent_66%)] dark:bg-[radial-gradient(48%_95%_at_25%_0%,rgba(59,130,246,0.13),transparent_68%),radial-gradient(44%_85%_at_78%_8%,rgba(20,184,166,0.08),transparent_66%)]"
    />

    <header
      class="relative z-10 flex items-center justify-end px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2 sm:px-8 sm:pt-5"
    >
      <div class="lum-glass-pill inline-flex items-center gap-1 rounded-full p-1">
        <UButton
          color="neutral"
          variant="ghost"
          size="xs"
          icon="i-lucide-languages"
          class="min-h-7 rounded-full px-2.5 text-[var(--lum-fg)] hover:bg-[var(--lum-accent)]/70"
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
          class="min-h-7 min-w-7 rounded-full text-[var(--lum-fg)] hover:bg-[var(--lum-accent)]/70"
          :aria-label="colorModeAriaLabel"
        />
      </div>
    </header>

    <main
      class="relative z-10 flex flex-1 flex-col items-center justify-center px-4 py-3 sm:px-6 sm:py-8"
    >
      <slot />
    </main>

    <footer
      class="relative z-10 px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] text-center text-[11px] text-[var(--lum-muted)]/75"
    >
      {{ t('brand.version') }}
      <code class="font-mono-num tracking-wider text-[var(--lum-muted)]">{{ commitHash }}</code>
    </footer>
  </div>
</template>
