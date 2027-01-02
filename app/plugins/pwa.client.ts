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

  const { commitHash, checkForUpdate, handleSwActivatedVersion } = useAppUpdate()

  if (!import.meta.dev && 'serviceWorker' in navigator && commitHash.value !== 'dev000') {
    navigator.serviceWorker.addEventListener('message', (event) => {
      const data = event.data as { type?: string; version?: unknown } | null
      if (data?.type === 'SW_ACTIVATED') {
        handleSwActivatedVersion(data.version)
      }
    })

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      void checkForUpdate({ force: true })
    })

    navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((reg) => {
        reg.addEventListener('updatefound', () => {
          const installing = reg.installing
          if (!installing) return
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              void checkForUpdate({ force: true })
            }
          })
        })
      })
      .catch(() => {
        // Service worker registration failure should not interrupt app usage.
      })
  }

  window.setTimeout(() => {
    void checkForUpdate({ force: true })
  }, 1500)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void checkForUpdate()
    }
  })
  window.addEventListener('focus', () => {
    void checkForUpdate()
  })
  window.addEventListener('online', () => {
    void checkForUpdate({ force: true })
  })
  window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      void checkForUpdate({ force: true })
    }
  }, 60_000)
})
