import { randomUUID } from 'node:crypto'
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export interface AuditLogRecord {
  id: string
  actorUserId: string | null
  actorEmail: string
  actorRole: string
  action: string
  entityType: string
  entityId: string
  summary: string
  detailsJson: string
  createdAt: string
}

type StagedAuditOp =
  | { type: 'append'; entry: AuditLogRecord }
  | { type: 'clear' }
  | { type: 'upsert'; entries: AuditLogRecord[] }

interface AuditFileStore {
  readonly filePath: string | null
  beginTx: () => void
  commitTx: () => void
  rollbackTx: () => void
  recordEntry: (entry: AuditLogRecord) => void
  clear: () => void
  readEntries: (limit?: number) => AuditLogRecord[]
  upsertEntries: (entries: AuditLogRecord[]) => number
  pruneOlderThan: (cutoffIso: string) => number
}

const MAX_AUDIT_ENTRIES = 25_000

const storesByKey = new WeakMap<object, AuditFileStore>()
const dbPathByKey = new WeakMap<object, string>()
let defaultDbKey: object | null = null

function resolveAuditLogFilePath(dbPath: string): string | null {
  if (process.env.AUDIT_LOG_PATH) return resolve(process.env.AUDIT_LOG_PATH)
  if (dbPath === ':memory:') return null
  return resolve(join(dirname(dbPath), 'logs', 'audit.jsonl'))
}

function fileNeedsLeadingNewline(filePath: string): boolean {
  if (!existsSync(filePath)) return false
  let fd: number | null = null
  try {
    const size = statSync(filePath).size
    if (size === 0) return false
    fd = openSync(filePath, 'r')
    const buf = Buffer.alloc(1)
    readSync(fd, buf, 0, 1, size - 1)
    return buf[0] !== 0x0a
  } catch {
    return false
  } finally {
    if (fd !== null) closeSync(fd)
  }
}

function quarantineCorruptFile(filePath: string, error: unknown): void {
  const backupPath = `${filePath}.corrupt-${Date.now()}`
  try {
    if (existsSync(filePath)) renameSync(filePath, backupPath)
    console.warn(`[audit-file] Quarantined corrupt JSON file to ${backupPath}:`, error)
  } catch (renameErr) {
    console.error(`[audit-file] Failed to quarantine corrupt JSON file ${filePath}:`, renameErr)
  }
}

function writeFileAtomic(filePath: string, payload: string): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${randomUUID().slice(0, 8)}.tmp`
  try {
    writeFileSync(tmpPath, payload, 'utf8')
    renameSync(tmpPath, filePath)
  } catch (error) {
    rmSync(tmpPath, { force: true })
    throw error
  }
}

function writeJsonlAtomic(filePath: string, entries: AuditLogRecord[]): void {
  const payload = entries.length > 0 ? `${entries.map((e) => JSON.stringify(e)).join('\n')}\n` : ''
  writeFileAtomic(filePath, payload)
}

function readJsonlFile(filePath: string): AuditLogRecord[] {
  if (!existsSync(filePath)) return []
  const raw = readFileSync(filePath, 'utf8')
  if (!raw.trim()) return []
  const out: AuditLogRecord[] = []
  for (const line of raw.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      const parsed = JSON.parse(trimmed) as AuditLogRecord
      if (parsed && typeof parsed.id === 'string' && typeof parsed.createdAt === 'string') {
        out.push(parsed)
      }
    } catch {
      // Skip malformed line so audit view stays resilient
    }
  }
  return out
}

function mergeById(
  base: AuditLogRecord[],
  incoming: AuditLogRecord[],
): {
  merged: AuditLogRecord[]
  added: number
} {
  const byId = new Map<string, AuditLogRecord>()
  for (const existing of base) byId.set(existing.id, existing)
  let added = 0
  for (const entry of incoming) {
    if (byId.has(entry.id)) continue
    byId.set(entry.id, entry)
    added += 1
  }
  const merged = Array.from(byId.values()).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  return { merged, added }
}

function createStore(filePath: string | null): AuditFileStore {
  let memoryEntries: AuditLogRecord[] = []
  let txDepth = 0
  let stagedOps: StagedAuditOp[] = []
  let stagedFrames: number[] = []
  let failedOps: StagedAuditOp[] = []

  const applyOps = (ops: StagedAuditOp[]) => {
    if (ops.length === 0) return
    if (filePath === null) {
      for (const op of ops) {
        if (op.type === 'clear') {
          memoryEntries = []
        } else if (op.type === 'append') {
          memoryEntries.push(op.entry)
        } else {
          memoryEntries = mergeById(memoryEntries, op.entries).merged
        }
      }
      return
    }
    const hasClear = ops.some((op) => op.type === 'clear')
    const hasUpsert = ops.some((op) => op.type === 'upsert')
    if (!hasClear && !hasUpsert) {
      const lines = ops
        .filter((op): op is { type: 'append'; entry: AuditLogRecord } => op.type === 'append')
        .map((op) => `${JSON.stringify(op.entry)}\n`)
        .join('')
      if (!lines) return
      mkdirSync(dirname(filePath), { recursive: true })
      const prefix = fileNeedsLeadingNewline(filePath) ? '\n' : ''
      appendFileSync(filePath, `${prefix}${lines}`, 'utf8')
      return
    }
    let current = hasClear ? [] : readJsonlFile(filePath)
    const startIdx = hasClear ? ops.findLastIndex((op) => op.type === 'clear') + 1 : 0
    for (let i = startIdx; i < ops.length; i += 1) {
      const op = ops[i]!
      if (op.type === 'append') current.push(op.entry)
      else if (op.type === 'upsert') current = mergeById(current, op.entries).merged
    }
    writeJsonlAtomic(filePath, current)
  }

  const flushOpsResilient = (ops: StagedAuditOp[]) => {
    const combined = failedOps.length > 0 ? [...failedOps, ...ops] : ops
    if (combined.length === 0) return
    try {
      applyOps(combined)
      failedOps = []
    } catch (error) {
      // Keep bounded retry buffer so post-commit audit events are not silently lost or break committed DB writes.
      failedOps = combined.slice(-500)
      console.error('[audit-file] Failed to flush audit log ops; buffered for retry:', error)
    }
  }

  return {
    filePath,
    beginTx: () => {
      if (txDepth === 0) {
        stagedOps = []
        stagedFrames = []
      }
      stagedFrames.push(stagedOps.length)
      txDepth += 1
    },
    commitTx: () => {
      if (txDepth <= 0) return
      stagedFrames.pop()
      txDepth -= 1
      if (txDepth === 0) {
        const ops = stagedOps
        stagedOps = []
        stagedFrames = []
        flushOpsResilient(ops)
      }
    },
    rollbackTx: () => {
      if (txDepth <= 0) return
      const frameStart = stagedFrames.pop() ?? 0
      stagedOps.length = frameStart
      txDepth -= 1
      if (txDepth === 0) {
        stagedOps = []
        stagedFrames = []
      }
    },
    recordEntry: (entry) => {
      if (txDepth > 0) {
        stagedOps.push({ type: 'append', entry })
        return
      }
      flushOpsResilient([{ type: 'append', entry }])
    },
    clear: () => {
      if (txDepth > 0) {
        stagedOps.push({ type: 'clear' })
        return
      }
      failedOps = []
      applyOps([{ type: 'clear' }])
    },
    readEntries: (limit) => {
      const all = filePath === null ? [...memoryEntries] : readJsonlFile(filePath)
      all.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      if (limit === undefined) return all
      const bounded = Math.max(1, Math.min(10_000, Math.floor(limit)))
      return all.slice(0, bounded)
    },
    upsertEntries: (entries) => {
      if (entries.length === 0) return 0
      const base = filePath === null ? [...memoryEntries] : readJsonlFile(filePath)
      if (txDepth > 0) {
        const stagedIds = new Set<string>()
        const startIdx = stagedOps.findLastIndex((op) => op.type === 'clear')
        const effectiveBase = startIdx >= 0 ? [] : base
        for (let i = startIdx + 1; i < stagedOps.length; i += 1) {
          const op = stagedOps[i]!
          if (op.type === 'append') stagedIds.add(op.entry.id)
          else if (op.type === 'upsert') for (const e of op.entries) stagedIds.add(e.id)
        }
        const existingIds = new Set([...effectiveBase.map((e) => e.id), ...stagedIds])
        const fresh = entries.filter((e) => {
          if (existingIds.has(e.id)) return false
          existingIds.add(e.id)
          return true
        })
        if (fresh.length > 0) stagedOps.push({ type: 'upsert', entries: fresh })
        return fresh.length
      }
      const { merged, added } = mergeById(base, entries)
      if (added === 0) return 0
      if (filePath === null) memoryEntries = merged
      else writeJsonlAtomic(filePath, merged)
      return added
    },
    pruneOlderThan: (cutoffIso) => {
      if (txDepth > 0) return 0
      const cutoffMs = Date.parse(cutoffIso)
      if (!Number.isFinite(cutoffMs)) return 0
      const all = filePath === null ? [...memoryEntries] : readJsonlFile(filePath)
      const valid = all.filter((entry) => {
        const ts = Date.parse(entry.createdAt)
        return Number.isFinite(ts) && ts >= cutoffMs
      })
      const kept =
        valid.length > MAX_AUDIT_ENTRIES
          ? valid
              .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
              .slice(0, MAX_AUDIT_ENTRIES)
              .reverse()
          : valid
      const removed = all.length - kept.length
      if (removed === 0) return 0
      if (filePath === null) memoryEntries = kept
      else writeJsonlAtomic(filePath, kept)
      return removed
    },
  }
}

export function registerAuditStore(dbKey: object, dbPath: string): AuditFileStore {
  const store = createStore(resolveAuditLogFilePath(dbPath))
  storesByKey.set(dbKey, store)
  dbPathByKey.set(dbKey, dbPath)
  defaultDbKey = dbKey
  return store
}

export function aliasAuditStore(aliasKey: object, targetKey: object): void {
  const store = storesByKey.get(targetKey)
  if (store) storesByKey.set(aliasKey, store)
  const dbPath = dbPathByKey.get(targetKey)
  if (dbPath !== undefined) dbPathByKey.set(aliasKey, dbPath)
}

export function getAuditStore(dbOrTxKey: object): AuditFileStore {
  const direct = storesByKey.get(dbOrTxKey)
  if (direct) return direct
  if (defaultDbKey) {
    const fallback = storesByKey.get(defaultDbKey)
    if (fallback) return fallback
  }
  return createStore(resolveAuditLogFilePath(':memory:'))
}

export function getRegisteredDbPath(dbOrTxKey: object): string {
  const direct = dbPathByKey.get(dbOrTxKey)
  if (direct !== undefined) return direct
  if (defaultDbKey) {
    const fallback = dbPathByKey.get(defaultDbKey)
    if (fallback !== undefined) return fallback
  }
  return ':memory:'
}

const changeRequestMemoryStores = new WeakMap<object, unknown[]>()

function resolveChangeRequestsFilePath(dbKey: object): string | null {
  if (process.env.CHANGE_REQUESTS_PATH) return resolve(process.env.CHANGE_REQUESTS_PATH)
  const dbPath = getRegisteredDbPath(dbKey)
  if (dbPath === ':memory:') return null
  return resolve(join(dirname(dbPath), 'logs', 'change-requests.json'))
}

export function readChangeRequestsFile<T>(dbKey: object): T[] {
  const filePath = resolveChangeRequestsFilePath(dbKey)
  if (filePath === null)
    return [...((changeRequestMemoryStores.get(dbKey) as T[] | undefined) ?? [])]
  if (!existsSync(filePath)) return []
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is T => Boolean(item) && typeof item === 'object' && !Array.isArray(item),
    )
  } catch (error) {
    quarantineCorruptFile(filePath, error)
    return []
  }
}

export function writeChangeRequestsFile<T>(dbKey: object, items: T[]): void {
  const filePath = resolveChangeRequestsFilePath(dbKey)
  if (filePath === null) {
    if (items.length === 0) changeRequestMemoryStores.delete(dbKey)
    else changeRequestMemoryStores.set(dbKey, [...items])
    return
  }
  if (items.length === 0) {
    rmSync(filePath, { force: true })
    return
  }
  writeFileAtomic(filePath, JSON.stringify(items, null, 2))
}

export function updateChangeRequestsStore<T, R>(
  dbKey: object,
  mutator: (current: T[]) => { items: T[]; result: R },
): R {
  const current = readChangeRequestsFile<T>(dbKey)
  const { items, result } = mutator(current)
  writeChangeRequestsFile(dbKey, items)
  return result
}

export function clearChangeRequestsStore(dbKey: object): void {
  writeChangeRequestsFile(dbKey, [])
}

export interface AccessReminderRecord {
  courseId: string
  firstStartDate: string
  accessType: string
  sentAt: string
}

const accessReminderRamCache = new WeakMap<object, Map<string, AccessReminderRecord>>()

function resolveAccessRemindersFilePath(dbKey: object): string | null {
  if (process.env.ACCESS_REMINDERS_PATH) return resolve(process.env.ACCESS_REMINDERS_PATH)
  const dbPath = getRegisteredDbPath(dbKey)
  if (dbPath === ':memory:') return null
  return resolve(join(dirname(dbPath), 'logs', 'access-reminders.json'))
}

export function readAccessRemindersMap(dbKey: object): Map<string, AccessReminderRecord> {
  const cached = accessReminderRamCache.get(dbKey)
  if (cached) return new Map(cached)

  const filePath = resolveAccessRemindersFilePath(dbKey)
  const map = new Map<string, AccessReminderRecord>()
  if (filePath !== null && existsSync(filePath)) {
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
      if (Array.isArray(parsed)) {
        for (const item of parsed as AccessReminderRecord[]) {
          if (
            item &&
            typeof item === 'object' &&
            typeof item.courseId === 'string' &&
            item.courseId.length > 0 &&
            typeof item.firstStartDate === 'string' &&
            typeof item.accessType === 'string' &&
            typeof item.sentAt === 'string'
          ) {
            map.set(item.courseId, item)
          }
        }
      }
    } catch (error) {
      quarantineCorruptFile(filePath, error)
    }
  }
  accessReminderRamCache.set(dbKey, map)
  return new Map(map)
}

export function writeAccessRemindersMap(
  dbKey: object,
  map: Map<string, AccessReminderRecord>,
): void {
  const copy = new Map(map)
  accessReminderRamCache.set(dbKey, copy)

  const filePath = resolveAccessRemindersFilePath(dbKey)
  if (filePath === null) return
  if (copy.size === 0) {
    rmSync(filePath, { force: true })
    return
  }
  const sorted = Array.from(copy.values()).sort(
    (a, b) =>
      a.firstStartDate.localeCompare(b.firstStartDate) || a.courseId.localeCompare(b.courseId),
  )
  writeFileAtomic(filePath, JSON.stringify(sorted, null, 2))
}

export function purgeAccessRemindersForCourses(
  courseIds: readonly string[],
  dbKey: object,
): number {
  if (courseIds.length === 0) return 0
  const map = readAccessRemindersMap(dbKey)
  let removed = 0
  for (const id of courseIds) {
    if (map.delete(id)) removed += 1
  }
  if (removed > 0) writeAccessRemindersMap(dbKey, map)
  return removed
}

export function clearAccessRemindersStore(dbKey: object): void {
  accessReminderRamCache.set(dbKey, new Map())
  const filePath = resolveAccessRemindersFilePath(dbKey)
  if (filePath !== null) {
    rmSync(filePath, { force: true })
  }
}
