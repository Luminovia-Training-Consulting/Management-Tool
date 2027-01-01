import { formatApiError } from '~/utils/error'

/**
 * Shared client composable for personal read-only calendar (.ics) subscription links.
 * Fetches the existing token non-destructively via GET /api/profile before falling back
 * to rotation, preventing accidental invalidation of active external calendar subscriptions.
 */
export function useIcsFeed() {
  const { user } = useAuthSession()
  const { locale, tr } = useLocale()
  const toast = useToast()
  const config = useRuntimeConfig()

  const icsToken = useState<string | null>('user-ics-token', () => null)
  const rotatingIcs = useState<boolean>('user-ics-rotating', () => false)

  watch(
    () => user.value?.id,
    () => {
      icsToken.value = null
    },
  )

  const icsFeedUrl = computed(() => {
    if (!icsToken.value) return ''
    const origin = import.meta.client ? window.location.origin : config.public.appUrl || ''
    return `${origin}/api/calendar/ics?token=${encodeURIComponent(icsToken.value)}`
  })

  function setIcsToken(token: string | null | undefined): void {
    icsToken.value = token ?? null
  }

  async function ensureIcsToken(): Promise<string | null> {
    if (icsToken.value) return icsToken.value
    rotatingIcs.value = true
    try {
      const profile = await $fetch<{ user?: { icsToken?: string | null } }>('/api/profile')
      const existing = profile?.user?.icsToken ?? null
      if (existing) {
        icsToken.value = existing
        return existing
      }
      const created = await $fetch<{ icsToken?: string; token?: string }>(
        '/api/calendar/ics-token',
        { method: 'POST' },
      )
      const next = created?.icsToken ?? created?.token ?? null
      icsToken.value = next
      return next
    } catch (err) {
      toast.add({ color: 'error', title: formatApiError(err, locale.value) })
      return null
    } finally {
      rotatingIcs.value = false
    }
  }

  async function rotateIcsToken(): Promise<string | null> {
    rotatingIcs.value = true
    try {
      const res = await $fetch<{ icsToken?: string; token?: string }>('/api/calendar/ics-token', {
        method: 'POST',
      })
      const next = res?.icsToken ?? res?.token ?? null
      icsToken.value = next
      toast.add({
        color: 'success',
        title: tr('ICS-Token erneuert.', 'ICS token rotated.'),
      })
      return next
    } catch (err) {
      toast.add({ color: 'error', title: formatApiError(err, locale.value) })
      return null
    } finally {
      rotatingIcs.value = false
    }
  }

  async function copyIcsUrl(): Promise<void> {
    if (!icsFeedUrl.value) await ensureIcsToken()
    if (!icsFeedUrl.value) return
    try {
      await navigator.clipboard.writeText(icsFeedUrl.value)
      toast.add({
        color: 'success',
        title: tr('ICS-Abo-URL kopiert.', 'ICS subscription URL copied.'),
      })
    } catch {
      toast.add({ color: 'info', title: icsFeedUrl.value })
    }
  }

  return {
    icsToken,
    rotatingIcs,
    icsFeedUrl,
    setIcsToken,
    ensureIcsToken,
    rotateIcsToken,
    copyIcsUrl,
  }
}
