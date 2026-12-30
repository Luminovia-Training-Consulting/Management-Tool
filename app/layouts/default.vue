<script setup lang="ts">
import AppGlassTopbar from '~/components/organisms/AppGlassTopbar.vue'
import AppNavySidebar from '~/components/organisms/AppNavySidebar.vue'

const mobileOpen = ref(false)
</script>

<template>
  <div class="flex min-h-dvh bg-[var(--lum-canvas)] text-[var(--lum-fg)]">
    <AppNavySidebar v-model:mobile-open="mobileOpen" />

    <div class="flex min-w-0 flex-1 flex-col">
      <AppGlassTopbar @open-mobile-menu="mobileOpen = true" />

      <main
        class="anim-page mx-auto w-full max-w-7xl flex-1 px-4 py-6 pb-24 sm:px-6 lg:px-8 lg:pb-8"
      >
        <slot />
      </main>
    </div>
  </div>
</template>
