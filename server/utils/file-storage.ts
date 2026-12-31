import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'

const LECTURER_FOLDER_CATEGORIES = new Set(['cv', 'qualification', 'invoice', 'avatar', 'material'])

export function resolveFilesDir(): string {
  if (process.env.FILES_DIR) return resolve(process.env.FILES_DIR)
  if (process.env.DATA_DIR) return resolve(join(process.env.DATA_DIR, 'files'))
  return resolve('./.data/files')
}

export function ensureFilesDir(): string {
  const dir = resolveFilesDir()
  mkdirSync(dir, { recursive: true })
  return dir
}

export function ensurePathInsideDir(baseDir: string, targetPath: string): string {
  const resolvedBase = resolve(baseDir)
  const resolvedTarget = resolve(targetPath)
  const prefix = resolvedBase.endsWith(sep) ? resolvedBase : `${resolvedBase}${sep}`
  if (resolvedTarget === resolvedBase || !resolvedTarget.startsWith(prefix)) {
    throw new Error('Invalid file path')
  }
  return resolvedTarget
}

function sanitizeSegment(raw: string): string {
  return raw.trim().replaceAll(/[^a-zA-Z0-9_-]/g, '_') || 'unknown'
}

export function buildStoredRelativePath(opts: {
  ownerUserId: string
  isLecturerOwner: boolean
  companyId?: string | null
  category: string
  ext: string
}): string {
  const safeExt = /^\.[a-z0-9]{1,10}$/i.test(opts.ext) ? opts.ext.toLowerCase() : ''
  const cat = sanitizeSegment(opts.category.toLowerCase())
  const file = `${randomUUID()}${safeExt}`
  if (opts.isLecturerOwner && LECTURER_FOLDER_CATEGORIES.has(cat)) {
    return `lecturers/${sanitizeSegment(opts.ownerUserId)}/${cat}/${file}`
  }
  if (opts.companyId) {
    return `companies/${sanitizeSegment(opts.companyId)}/${cat}/${file}`
  }
  return `users/${sanitizeSegment(opts.ownerUserId)}/${cat}/${file}`
}

export function resolveSafeStoredFilePath(filesDir: string, storedName: string): string {
  const normalized = storedName.replaceAll('\\', '/').replace(/^\/+/, '')
  return ensurePathInsideDir(filesDir, join(filesDir, normalized))
}

export function writeStoredFile(filesDir: string, storedName: string, data: Uint8Array): string {
  const fullPath = resolveSafeStoredFilePath(filesDir, storedName)
  mkdirSync(dirname(fullPath), { recursive: true })
  writeFileSync(fullPath, data)
  return fullPath
}

export function readStoredFile(filesDir: string, storedName: string): Buffer | null {
  try {
    const fullPath = resolveSafeStoredFilePath(filesDir, storedName)
    if (!existsSync(fullPath)) return null
    return readFileSync(fullPath)
  } catch {
    return null
  }
}

function pruneEmptyParents(baseDir: string, startDir: string): void {
  const resolvedBase = resolve(baseDir)
  let current = resolve(startDir)
  while (current !== resolvedBase && current.startsWith(`${resolvedBase}${sep}`)) {
    try {
      if (readdirSync(current).length > 0) break
      rmSync(current, { recursive: true, force: true })
      current = dirname(current)
    } catch {
      break
    }
  }
}

export function removeStoredFiles(
  filesDir: string,
  storedNames: Iterable<string | null | undefined>,
  extraRelativeDirs: Iterable<string> = [],
): number {
  let removed = 0
  for (const name of storedNames) {
    if (!name) continue
    try {
      const fullPath = resolveSafeStoredFilePath(filesDir, name)
      if (existsSync(fullPath)) {
        unlinkSync(fullPath)
        removed += 1
      }
      pruneEmptyParents(filesDir, dirname(fullPath))
    } catch {
      // Ignore individual disk cleanup errors after committed DB mutation.
    }
  }
  for (const relDir of extraRelativeDirs) {
    if (!relDir) continue
    try {
      const targetDir = resolveSafeStoredFilePath(filesDir, relDir)
      if (existsSync(targetDir)) rmSync(targetDir, { recursive: true, force: true })
    } catch {
      // Ignore directory cleanup errors after committed DB mutation.
    }
  }
  return removed
}

export function clearFilesDirectory(filesDir: string): void {
  if (!existsSync(filesDir)) return
  for (const entry of readdirSync(filesDir)) {
    try {
      const fullPath = ensurePathInsideDir(filesDir, join(filesDir, entry))
      rmSync(fullPath, { recursive: true, force: true })
    } catch {
      // Ignore cleanup errors during dataset reset.
    }
  }
}
