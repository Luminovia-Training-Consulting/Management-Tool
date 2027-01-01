import { CHANGELOG_RELEASES, LATEST_CHANGELOG_VERSION } from '#shared/data/changelog'

export function useChangelog() {
  const changelogOpen = useState<boolean>('lum_changelog_open', () => false)
  const seenVersion = useCookie<string>('lum_seen_changelog', {
    default: () => '',
    maxAge: 60 * 60 * 24 * 365,
    sameSite: 'lax',
    path: '/',
  })

  const hasUnseenChangelog = computed(() => seenVersion.value !== LATEST_CHANGELOG_VERSION)

  function openChangelog() {
    changelogOpen.value = true
    seenVersion.value = LATEST_CHANGELOG_VERSION
  }

  function closeChangelog() {
    changelogOpen.value = false
  }

  return {
    changelogOpen,
    hasUnseenChangelog,
    latestVersion: LATEST_CHANGELOG_VERSION,
    releases: CHANGELOG_RELEASES,
    openChangelog,
    closeChangelog,
  }
}
