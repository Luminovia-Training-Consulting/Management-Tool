<script setup lang="ts">
import AppGlassTopbar from '~/components/organisms/AppGlassTopbar.vue'
import AppNavySidebar from '~/components/organisms/AppNavySidebar.vue'
import ChangelogModal from '~/components/organisms/ChangelogModal.vue'
import PwaInstallBanner from '~/components/organisms/PwaInstallBanner.vue'

const VISIBILITY_REFRESH_THRESHOLD_MS = 15 * 60 * 1000
const INTERVAL_REFRESH_MS = 30 * 60 * 1000

const mobileOpen = ref(false)
const { loggedIn, refreshSession } = useAuthSession()

let lastRefreshAt = Date.now()
let refreshing = false
let keepAliveInterval: ReturnType<typeof setInterval> | null = null

async function keepSessionAlive() {
  if (refreshing) return
  refreshing = true
  try {
    await refreshSession()
    lastRefreshAt = Date.now()
    if (!loggedIn.value) {
      await navigateTo('/login')
    }
  } finally {
    refreshing = false
  }
}

function onVisibilityChange() {
  if (document.visibilityState !== 'visible') return
  if (Date.now() - lastRefreshAt > VISIBILITY_REFRESH_THRESHOLD_MS) {
    void keepSessionAlive()
  }
}

onMounted(() => {
  lastRefreshAt = Date.now()
  document.addEventListener('visibilitychange', onVisibilityChange)
  keepAliveInterval = setInterval(() => {
    if (document.visibilityState === 'visible') {
      void keepSessionAlive()
    }
  }, INTERVAL_REFRESH_MS)
})

onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onVisibilityChange)
  if (keepAliveInterval !== null) {
    clearInterval(keepAliveInterval)
    keepAliveInterval = null
  }
})
</script>

<template>
  <div class="lum-app-canvas relative flex min-h-dvh text-[var(--lum-fg)]">
    <AppNavySidebar v-model:mobile-open="mobileOpen" />

    <div class="relative flex min-w-0 flex-1 flex-col">
      <AppGlassTopbar @open-mobile-menu="mobileOpen = true" />
      <PwaInstallBanner />

      <main
        class="anim-page @container mx-auto w-full max-w-7xl flex-1 px-3.5 py-4 pb-[calc(5.75rem+env(safe-area-inset-bottom,0px))] sm:px-6 sm:py-5 sm:pb-[calc(6rem+env(safe-area-inset-bottom,0px))] lg:px-7 lg:py-6 lg:pb-10 xl:px-8 2xl:max-w-[92rem] 2xl:px-10"
      >
        <slot />
      </main>
    </div>

    <ChangelogModal />
  </div>
</template>
