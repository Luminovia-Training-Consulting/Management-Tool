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
      .catch(() => {
        // Service worker registration failure should not interrupt app usage.
      })
  }

  // Automatically upgrade stale browser tabs & installed PWAs when a new commit is live
  const clientVersion = String(useRuntimeConfig().public.commitHash || 'dev000').slice(0, 6)
  const AUTO_UPDATE_KEY = 'lum_auto_updated_version'
  const CHECK_COOLDOWN_MS = 15_000
  let checkingUpdate = false
  let lastCheckAt = 0

  function isUserActivelyEditing(): boolean {
    if (document.querySelector('[role="dialog"]')) return true
    const active = document.activeElement as HTMLElement | null
    if (!active) return false
    const tag = active.tagName
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || active.isContentEditable
  }

  async function checkLiveVersionAndAutoUpdate(force = false): Promise<void> {
    if (checkingUpdate || !clientVersion || clientVersion === 'dev000') return
    if (document.visibilityState === 'hidden') return
    const now = Date.now()
    if (!force && now - lastCheckAt < CHECK_COOLDOWN_MS) return
    lastCheckAt = now
    checkingUpdate = true
    try {
      const res = await $fetch<{ version?: string }>('/api/health', {
        headers: { 'cache-control': 'no-cache' },
      })
      const liveVersion = String(res?.version || '').slice(0, 6)
      if (!liveVersion || liveVersion === clientVersion) return
      if (isUserActivelyEditing()) return
      try {
        if (sessionStorage.getItem(AUTO_UPDATE_KEY) === liveVersion) return
      } catch {
        // Ignore sessionStorage errors in restricted contexts.
      }
      if ('caches' in window) {
        const keys = await caches.keys().catch(() => [] as string[])
        await Promise.all(
          keys
            .filter((k) => k.startsWith('luminovia-pwa-') && k !== `luminovia-pwa-${liveVersion}`)
            .map((k) => caches.delete(k).catch(() => false)),
        )
      }
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration().catch(() => undefined)
        if (reg?.waiting) reg.waiting.postMessage('SKIP_WAITING')
        await reg?.update().catch(() => undefined)
      }
      try {
        sessionStorage.setItem(AUTO_UPDATE_KEY, liveVersion)
      } catch {
        // Ignore sessionStorage errors.
      }
      window.location.reload()
    } catch {
      // Ignore transient network errors during background version checks.
    } finally {
      checkingUpdate = false
    }
  }

  window.setTimeout(() => {
    void checkLiveVersionAndAutoUpdate(true)
  }, 2500)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void checkLiveVersionAndAutoUpdate()
    }
  })
  window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      void checkLiveVersionAndAutoUpdate(true)
    }
  }, 60_000)
})
