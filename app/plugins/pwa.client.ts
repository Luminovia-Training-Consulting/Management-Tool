import {
  PWA_DISMISS_STORAGE_KEY,
  type BeforeInstallPromptEvent,
  type PwaPlatform,
} from '../composables/usePwaInstall'

function detectPwaPlatform(): PwaPlatform {
  const ua = navigator.userAgent || ''
  const isIos =
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  if (isIos) return 'ios'
  if (/Chrome|Chromium|Edg|Brave|SamsungBrowser/i.test(ua)) return 'chromium'
  return 'other'
}

function detectIsMobile(): boolean {
  const ua = navigator.userAgent || ''
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true
  return window.matchMedia('(max-width: 768px) and (pointer: coarse)').matches
}

function checkIsInstalled(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean }
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: window-controls-overlay)').matches ||
    nav.standalone === true
  )
}

export default defineNuxtPlugin(() => {
  if (!import.meta.client) return

  const { deferredPrompt, isInstalled, platform, isMobile, dismissed } = usePwaInstall()

  platform.value = detectPwaPlatform()
  isMobile.value = detectIsMobile()
  isInstalled.value = checkIsInstalled()

  try {
    const rawUntil = localStorage.getItem(PWA_DISMISS_STORAGE_KEY)
    const until = rawUntil ? Number(rawUntil) : 0
    if (Number.isFinite(until) && until > Date.now()) {
      dismissed.value = true
    } else if (rawUntil) {
      localStorage.removeItem(PWA_DISMISS_STORAGE_KEY)
    }
  } catch {
    // Ignore storage access errors.
  }

  const standaloneMq = window.matchMedia('(display-mode: standalone)')
  const handleDisplayModeChange = (event: MediaQueryListEvent) => {
    if (event.matches) isInstalled.value = true
  }
  standaloneMq.addEventListener?.('change', handleDisplayModeChange)

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    deferredPrompt.value = event as BeforeInstallPromptEvent
  })

  window.addEventListener('appinstalled', () => {
    deferredPrompt.value = null
    isInstalled.value = true
  })

  if ('serviceWorker' in navigator) {
    const swVersion = encodeURIComponent(String(useRuntimeConfig().public.commitHash || 'dev000'))
    navigator.serviceWorker
      .register(`/sw.js?v=${swVersion}`, { scope: '/', updateViaCache: 'none' })
      .then((reg) => reg.update().catch(() => undefined))
      .catch(() => {
        // Service worker registration failure should not interrupt app usage.
      })
  }
})
