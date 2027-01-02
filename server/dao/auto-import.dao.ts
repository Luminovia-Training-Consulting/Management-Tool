import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  utimesSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { and, eq } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { users } from '../db/schema'
import { getRegisteredDbPath } from '../utils/audit-file'
import { isPlainObject } from '../../shared/schemas/common'
import { nowUtcIso } from '../../shared/utils/dates'
import { insertAuditLogInTx } from './audit.dao'
import type { SessionActor } from './audit.dao'
import { importEntityEnvelope } from './universal-import.dao'

interface AutoImportTickResult {
  importsDir: string | null
  processed: number
  failed: number
  prunedFiles: number
}

const MAX_FILES_PER_TICK = 20

function resolveImportsDir(db: AppDatabase): string | null {
  if (process.env.AUTO_IMPORT_DIR?.trim()) {
    return resolve(process.env.AUTO_IMPORT_DIR.trim())
  }
  const dbPath = getRegisteredDbPath(db)
  if (dbPath === ':memory:') return null
  return resolve(join(dirname(dbPath), 'imports'))
}

function normalizeAutoImportPayload(raw: unknown): unknown {
  if (Array.isArray(raw)) {
    return { schemaVersion: 'luminovia.v1', entity: 'courses', items: raw }
  }
  if (!isPlainObject(raw)) return raw
  if (typeof raw.entity === 'string' && raw.entity.trim().length > 0) {
    const schemaVersion = typeof raw.schemaVersion === 'string' ? raw.schemaVersion : 'luminovia.v1'
    if (raw.entity.trim().toLowerCase() === 'course') {
      return Array.isArray(raw.items) || raw.data !== undefined
        ? { schemaVersion, ...raw, entity: 'courses' }
        : { schemaVersion, entity: 'courses', items: [raw] }
    }
    return { schemaVersion, ...raw }
  }
  if (Array.isArray(raw.courses)) {
    return { schemaVersion: 'luminovia.v1', entity: 'courses', items: raw.courses }
  }
  if (Array.isArray(raw.items)) {
    return { schemaVersion: 'luminovia.v1', entity: 'courses', items: raw.items }
  }
  if (typeof raw.title === 'string' && Array.isArray(raw.sessions)) {
    return { schemaVersion: 'luminovia.v1', entity: 'courses', items: [raw] }
  }
  return raw
}

function findActiveAdminActor(db: AppDatabase): SessionActor | null {
  const row = db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      companyId: users.companyId,
      isLecturer: users.isLecturer,
      canBookCourses: users.canBookCourses,
    })
    .from(users)
    .where(and(eq(users.role, 'admin'), eq(users.isActive, true)))
    .get()
  if (!row) return null
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    companyId: row.companyId,
    isLecturer: row.isLecturer,
    canBookCourses: row.canBookCourses,
  }
}

function moveProcessedFile(
  sourcePath: string,
  processedDir: string,
  safeTs: string,
  failed: boolean,
  nowMs: number,
): string {
  const fileName = basename(sourcePath).replace(/[^a-zA-Z0-9._-]/g, '_')
  const suffix = failed ? '.failed' : ''
  const baseName = `${safeTs}-${fileName}`
  let targetName = `${baseName}${suffix}`
  let targetPath = join(processedDir, targetName)
  let seq = 2
  while (existsSync(targetPath)) {
    targetName = `${safeTs}-${seq}-${fileName}${suffix}`
    targetPath = join(processedDir, targetName)
    seq += 1
  }
  renameSync(sourcePath, targetPath)
  try {
    const touchDate = new Date(Number.isFinite(nowMs) ? nowMs : Date.now())
    utimesSync(targetPath, touchDate, touchDate)
  } catch {
    // Ignore utimes failures on read-only/restricted filesystems
  }
  return targetName
}

function pruneProcessedFiles(processedDir: string, cutoffMs: number): number {
  if (!existsSync(processedDir)) return 0
  let pruned = 0
  for (const entry of readdirSync(processedDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue
    const fullPath = join(processedDir, entry.name)
    try {
      const stats = statSync(fullPath)
      if (stats.mtimeMs < cutoffMs) {
        unlinkSync(fullPath)
        pruned += 1
      }
    } catch {
      // Ignore files removed concurrently
    }
  }
  return pruned
}

export function processAutoImportDirectory(
  nowIso = nowUtcIso(),
  retentionDays = 30,
  db: AppDatabase = getDb().db,
): AutoImportTickResult {
  const importsDir = resolveImportsDir(db)
  if (!importsDir) {
    return { importsDir: null, processed: 0, failed: 0, prunedFiles: 0 }
  }

  const processedDir = join(importsDir, 'processed')
  mkdirSync(importsDir, { recursive: true })
  mkdirSync(processedDir, { recursive: true })

  const safeDays = Math.max(1, Math.floor(retentionDays))
  const nowMs = new Date(nowIso).getTime()
  const cutoffMs = nowMs - safeDays * 86_400_000
  const prunedFiles = pruneProcessedFiles(processedDir, cutoffMs)

  const candidates = readdirSync(importsDir, { withFileTypes: true })
    .filter((entry) => {
      if (!entry.isFile()) return false
      const name = entry.name
      if (name.startsWith('.') || name.endsWith('.tmp')) return false
      return name.toLowerCase().endsWith('.json')
    })
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b))
    .slice(0, MAX_FILES_PER_TICK)

  if (candidates.length === 0) {
    return { importsDir, processed: 0, failed: 0, prunedFiles }
  }

  const adminActor = findActiveAdminActor(db)
  if (!adminActor) {
    return { importsDir, processed: 0, failed: 0, prunedFiles }
  }

  const safeTs = nowIso.replace(/[:.]/g, '-')
  let processed = 0
  let failed = 0

  for (const name of candidates) {
    const sourcePath = join(importsDir, name)
    try {
      const sizeBytes = statSync(sourcePath).size
      if (sizeBytes > 20 * 1024 * 1024) {
        throw new Error('Auto-import file exceeds 20 MB limit')
      }
      const text = readFileSync(sourcePath, 'utf8').replace(/^\uFEFF/, '')
      const parsed = JSON.parse(text) as unknown
      const normalized = normalizeAutoImportPayload(parsed)
      const result = importEntityEnvelope(adminActor, normalized, db)
      const archiveName = moveProcessedFile(sourcePath, processedDir, safeTs, false, nowMs)
      insertAuditLogInTx(db, {
        actor: adminActor,
        action: 'auto_import.processed',
        entityType: 'import',
        entityId: name,
        summary: `Auto-Import "${name}" verarbeitet (${result.importedCount} Einträge, entity=${result.entity})`,
        details: {
          sourceFile: name,
          archiveFile: archiveName,
          entity: result.entity,
          importedCount: result.importedCount,
        },
        nowIso,
      })
      processed += 1
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      try {
        const archiveName = moveProcessedFile(sourcePath, processedDir, safeTs, true, nowMs)
        insertAuditLogInTx(db, {
          actor: adminActor,
          action: 'auto_import.failed',
          entityType: 'import',
          entityId: name,
          summary: `Auto-Import "${name}" fehlgeschlagen: ${message}`,
          details: { sourceFile: name, archiveFile: archiveName, error: message },
          nowIso,
        })
      } catch {
        // Keep loop resilient if move fails
      }
      failed += 1
    }
  }

  return { importsDir, processed, failed, prunedFiles }
}
