import type { BeforeInstallPromptEvent } from '../composables/usePwaInstall'

export default defineNuxtPlugin(() => {
  if (!import.meta.client) return

  const { deferredPrompt, isInstalled } = usePwaInstall()

  if (window.matchMedia('(display-mode: standalone)').matches) {
    isInstalled.value = true
  }

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    deferredPrompt.value = event as BeforeInstallPromptEvent
  })

  window.addEventListener('appinstalled', () => {
    deferredPrompt.value = null
    isInstalled.value = true
  })

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // Service worker registration failure should not interrupt app usage.
    })
  }
})
