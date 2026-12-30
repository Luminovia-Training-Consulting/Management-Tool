export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[]
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
  prompt(): Promise<void>
}

export function usePwaInstall() {
  const deferredPrompt = useState<BeforeInstallPromptEvent | null>('pwa-install-prompt', () => null)
  const isInstalled = useState<boolean>('pwa-installed', () => false)

  const canInstall = computed(() => Boolean(deferredPrompt.value) && !isInstalled.value)

  async function promptInstall(): Promise<boolean> {
    const promptEvent = deferredPrompt.value
    if (!promptEvent) return false
    await promptEvent.prompt()
    const choice = await promptEvent.userChoice
    deferredPrompt.value = null
    if (choice.outcome === 'accepted') {
      isInstalled.value = true
      return true
    }
    return false
  }

  return {
    deferredPrompt,
    isInstalled,
    canInstall,
    promptInstall,
  }
}
