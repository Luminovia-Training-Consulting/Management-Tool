export const DEV_COMMIT_HASH = 'dev000'

/**
 * Normalizes a build/commit hash into a safe 6-character lowercase identifier.
 * Falls back to `'dev000'` when empty or missing.
 */
export function normalizeCommitHash(raw: unknown): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^a-z0-9_-]/gi, '')
    .slice(0, 6)
    .toLowerCase()
  return cleaned || DEV_COMMIT_HASH
}

/**
 * Returns true when both versions are real (non-dev) 6-character identifiers
 * and the live server version differs from the running client bundle version.
 */
export function isNewerBuildAvailable(clientVersion: unknown, liveVersion: unknown): boolean {
  const client = normalizeCommitHash(clientVersion)
  const live = normalizeCommitHash(liveVersion)
  if (client === DEV_COMMIT_HASH || live === DEV_COMMIT_HASH) return false
  return client !== live
}
