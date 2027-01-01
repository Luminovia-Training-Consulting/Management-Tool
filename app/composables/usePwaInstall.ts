export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[]
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
  prompt(): Promise<void>
}

export type PwaPlatform = 'chromium' | 'ios' | 'other'

export const PWA_DISMISS_STORAGE_KEY = 'lum_pwa_install_dismissed_until'
const PWA_DISMISS_TTL_MS = 14 * 24 * 60 * 60 * 1000

const deferredPrompt = shallowRef<BeforeInstallPromptEvent | null>(null)

export function usePwaInstall() {
  const isInstalled = useState<boolean>('pwa-installed', () => false)
  const platform = useState<PwaPlatform>('pwa-platform', () => 'other')
  const isMobile = useState<boolean>('pwa-mobile', () => false)
  const dismissed = useState<boolean>('pwa-install-dismissed', () => false)
  const guideOpen = useState<boolean>('pwa-install-guide-open', () => false)

  const canInstall = computed(() => Boolean(deferredPrompt.value) && !isInstalled.value)
  const showBanner = computed(
    () =>
      !isInstalled.value &&
      !dismissed.value &&
      (canInstall.value || isMobile.value || platform.value === 'chromium'),
  )

  async function promptInstall(): Promise<boolean> {
    const promptEvent = deferredPrompt.value
    if (!promptEvent) return false
    try {
      await promptEvent.prompt()
      const choice = await promptEvent.userChoice
      if (choice.outcome === 'accepted') {
        isInstalled.value = true
        guideOpen.value = false
        return true
      }
      return false
    } catch {
      return false
    } finally {
      deferredPrompt.value = null
    }
  }

  async function triggerInstallOrGuide(): Promise<void> {
    if (canInstall.value) {
      await promptInstall()
      return
    }
    guideOpen.value = true
  }

  function dismissBanner(): void {
    dismissed.value = true
    if (!import.meta.client) return
    try {
      localStorage.setItem(PWA_DISMISS_STORAGE_KEY, String(Date.now() + PWA_DISMISS_TTL_MS))
    } catch {
      // Ignore storage errors in restricted browsing contexts.
    }
  }

  return {
    deferredPrompt,
    isInstalled,
    platform,
    isMobile,
    dismissed,
    guideOpen,
    canInstall,
    showBanner,
    promptInstall,
    triggerInstallOrGuide,
    dismissBanner,
  }
}
