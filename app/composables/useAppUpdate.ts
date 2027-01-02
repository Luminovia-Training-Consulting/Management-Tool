import { isNewerBuildAvailable, normalizeCommitHash } from '#shared/utils/version'

export type UpdateCheckResult =
  | 'up-to-date'
  | 'update-available'
  | 'reloading'
  | 'skipped'
  | 'error'

export interface CheckForUpdateOptions {
  force?: boolean
  allowAutoReload?: boolean
  skipWhenDev?: boolean
}

const AUTO_UPDATE_KEY = 'lum_auto_updated_version'
const CHECK_COOLDOWN_MS = 15_000

function isUserActivelyEditing(): boolean {
  if (!import.meta.client) return false
  if (document.querySelector('[role="dialog"]')) return true
  const active = document.activeElement as HTMLElement | null
  if (!active) return false
  const tag = active.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || active.isContentEditable
}

function readAutoUpdatedVersion(): string | null {
  try {
    return sessionStorage.getItem(AUTO_UPDATE_KEY)
  } catch {
    return null
  }
}

function saveAutoUpdatedVersion(version: string): boolean {
  try {
    sessionStorage.setItem(AUTO_UPDATE_KEY, version)
    return true
  } catch {
    return false
  }
}

async function purgeStalePwaCaches(keepVersion: string): Promise<void> {
  if (!('caches' in window)) return
  const keepCacheName = `luminovia-pwa-${keepVersion}`
  const keys = await caches.keys().catch(() => [] as string[])
  await Promise.all(
    keys
      .filter((k) => k.startsWith('luminovia-pwa-') && k !== keepCacheName)
      .map((k) => caches.delete(k).catch(() => false)),
  )
}

export function useAppUpdate() {
  const runtimeConfig = useRuntimeConfig()
  const commitHash = computed(() => normalizeCommitHash(runtimeConfig.public.commitHash))

  const liveVersion = useState<string | null>('app-update-live-version', () => null)
  const updateAvailable = useState<boolean>('app-update-available', () => false)
  const checkingUpdate = useState<boolean>('app-update-checking', () => false)
  const applyingUpdate = useState<boolean>('app-update-applying', () => false)
  const lastCheckedAt = useState<number>('app-update-last-checked', () => 0)

  async function applyUpdate(targetVersion?: string, auto = false): Promise<boolean> {
    if (!import.meta.client) return false
    const target = normalizeCommitHash(targetVersion ?? liveVersion.value ?? commitHash.value)
    applyingUpdate.value = true
    let saved = false
    try {
      await purgeStalePwaCaches(target)
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration().catch(() => undefined)
        if (reg?.waiting) {
          const waited = new Promise<void>((resolve) => {
            const timer = window.setTimeout(resolve, 500)
            navigator.serviceWorker.addEventListener(
              'controllerchange',
              () => {
                window.clearTimeout(timer)
                resolve()
              },
              { once: true },
            )
          })
          reg.waiting.postMessage('SKIP_WAITING')
          await waited
        }
        await reg?.update().catch(() => undefined)
      }
      saved = saveAutoUpdatedVersion(target)
    } finally {
      if (!auto || saved) {
        window.location.reload()
      } else {
        applyingUpdate.value = false
      }
    }
    return saved
  }

  async function checkForUpdate(options: CheckForUpdateOptions = {}): Promise<UpdateCheckResult> {
    if (!import.meta.client || checkingUpdate.value) return 'skipped'
    const force = options.force === true
    const allowAutoReload = options.allowAutoReload !== false
    const skipWhenDev = options.skipWhenDev !== false

    if (skipWhenDev && commitHash.value === 'dev000') return 'skipped'
    if (!force && document.visibilityState === 'hidden') return 'skipped'

    const now = Date.now()
    if (!force && now - lastCheckedAt.value < CHECK_COOLDOWN_MS) return 'skipped'
    lastCheckedAt.value = now
    checkingUpdate.value = true

    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration().catch(() => undefined)
        void reg?.update().catch(() => undefined)
      }

      const res = await $fetch<{ version?: string }>(`/api/health?_t=${now}`, {
        cache: 'no-store',
        headers: { 'cache-control': 'no-cache' },
      })
      const live = normalizeCommitHash(res?.version)
      const hasUpdate = skipWhenDev
        ? isNewerBuildAvailable(commitHash.value, live)
        : live !== 'dev000' && live !== commitHash.value

      if (!hasUpdate) {
        updateAvailable.value = false
        liveVersion.value = live
        return 'up-to-date'
      }

      liveVersion.value = live
      updateAvailable.value = true

      if (allowAutoReload && !isUserActivelyEditing() && readAutoUpdatedVersion() !== live) {
        await applyUpdate(live, true)
        return 'reloading'
      }

      return 'update-available'
    } catch {
      return 'error'
    } finally {
      checkingUpdate.value = false
    }
  }

  function handleSwActivatedVersion(version: unknown): void {
    if (!import.meta.client) return
    const next = normalizeCommitHash(version)
    if (!isNewerBuildAvailable(commitHash.value, next)) return
    liveVersion.value = next
    updateAvailable.value = true
    if (!isUserActivelyEditing() && readAutoUpdatedVersion() !== next) {
      void applyUpdate(next, true)
    }
  }

  return {
    commitHash,
    liveVersion,
    updateAvailable,
    checkingUpdate,
    applyingUpdate,
    applyUpdate,
    checkForUpdate,
    handleSwActivatedVersion,
  }
}
