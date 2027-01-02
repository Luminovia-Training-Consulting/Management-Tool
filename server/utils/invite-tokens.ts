import { randomBytes } from 'node:crypto'

interface InviteTokenEntry {
  token: string
  userId: string
  email: string
  name: string
  createdAt: number
  expiresAt: number
}

const DEFAULT_TTL_MS = 72 * 60 * 60 * 1000
const MAX_ENTRIES = 2000

const globalForInvites = globalThis as typeof globalThis & {
  __luminoviaInviteTokens?: Map<string, InviteTokenEntry>
  __luminoviaInviteRevokedAt?: Map<string, number>
  __luminoviaInviteClearedAt?: number
}

function getStore(): Map<string, InviteTokenEntry> {
  if (!globalForInvites.__luminoviaInviteTokens) {
    globalForInvites.__luminoviaInviteTokens = new Map<string, InviteTokenEntry>()
  }
  return globalForInvites.__luminoviaInviteTokens
}

function getRevokedMap(): Map<string, number> {
  if (!globalForInvites.__luminoviaInviteRevokedAt) {
    globalForInvites.__luminoviaInviteRevokedAt = new Map<string, number>()
  }
  return globalForInvites.__luminoviaInviteRevokedAt
}

export function isInviteEntryRevoked(
  entry: Pick<InviteTokenEntry, 'userId' | 'createdAt'>,
): boolean {
  const clearedAt = globalForInvites.__luminoviaInviteClearedAt ?? 0
  if (entry.createdAt <= clearedAt) return true
  const userRevokedAt = getRevokedMap().get(entry.userId) ?? 0
  return entry.createdAt <= userRevokedAt
}

function pruneExpired(store: Map<string, InviteTokenEntry>, now = Date.now()): void {
  for (const [key, entry] of store.entries()) {
    if (entry.expiresAt <= now) {
      store.delete(key)
    }
  }
}

export function issueInviteToken(
  userId: string,
  email: string,
  name: string,
  ttlMs: number = DEFAULT_TTL_MS,
): InviteTokenEntry {
  const store = getStore()
  const now = Date.now()
  pruneExpired(store, now)

  for (const [key, existing] of store.entries()) {
    if (existing.userId === userId) {
      store.delete(key)
    }
  }

  if (store.size >= MAX_ENTRIES) {
    const overflow = store.size - MAX_ENTRIES + 1
    let removed = 0
    for (const key of store.keys()) {
      store.delete(key)
      removed += 1
      if (removed >= overflow) break
    }
  }

  const effectiveTtl = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : DEFAULT_TTL_MS
  const token = randomBytes(32).toString('base64url')
  const entry: InviteTokenEntry = {
    token,
    userId,
    email,
    name,
    createdAt: now,
    expiresAt: now + effectiveTtl,
  }
  store.set(token, entry)
  return entry
}

export function peekInviteToken(token: string): InviteTokenEntry | null {
  const cleaned = token.trim()
  if (!cleaned) return null
  const store = getStore()
  pruneExpired(store)
  return store.get(cleaned) ?? null
}

export function consumeInviteToken(token: string): InviteTokenEntry | null {
  const cleaned = token.trim()
  if (!cleaned) return null
  const store = getStore()
  pruneExpired(store)
  const entry = store.get(cleaned)
  if (!entry) return null
  store.delete(cleaned)
  return entry
}

export function restoreInviteToken(entry: InviteTokenEntry): void {
  if (entry.expiresAt <= Date.now() || isInviteEntryRevoked(entry)) return
  const store = getStore()
  pruneExpired(store)
  for (const existing of store.values()) {
    if (existing.userId === entry.userId) return
  }
  store.set(entry.token, entry)
}

export function revokeInviteTokensForUsers(userIds: readonly string[]): number {
  if (userIds.length === 0) return 0
  const now = Date.now()
  const idSet = new Set(userIds)
  const revokedMap = getRevokedMap()
  for (const id of idSet) revokedMap.set(id, now)
  const store = getStore()
  let removed = 0
  for (const [token, entry] of store.entries()) {
    if (idSet.has(entry.userId)) {
      store.delete(token)
      removed += 1
    }
  }
  return removed
}

export function clearAllInviteTokens(): void {
  globalForInvites.__luminoviaInviteClearedAt = Date.now()
  getRevokedMap().clear()
  getStore().clear()
}
