<script setup lang="ts">
import AppGlassTopbar from '~/components/organisms/AppGlassTopbar.vue'
import AppNavySidebar from '~/components/organisms/AppNavySidebar.vue'
import PwaInstallBanner from '~/components/molecules/PwaInstallBanner.vue'

const mobileOpen = ref(false)
</script>

<template>
  <div class="lum-app-canvas relative flex min-h-dvh text-[var(--lum-fg)]">
    <AppNavySidebar v-model:mobile-open="mobileOpen" />

    <div class="relative flex min-w-0 flex-1 flex-col">
      <AppGlassTopbar @open-mobile-menu="mobileOpen = true" />
      <PwaInstallBanner />

      <main
        class="anim-page mx-auto w-full max-w-7xl flex-1 px-4 py-5 pb-24 sm:px-6 lg:px-8 lg:py-6 lg:pb-10"
      >
        <slot />
      </main>
    </div>
  </div>
</template>
