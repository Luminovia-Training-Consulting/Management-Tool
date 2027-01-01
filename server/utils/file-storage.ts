import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'

const LECTURER_FOLDER_CATEGORIES = new Set(['cv', 'qualification', 'invoice', 'avatar', 'material'])
const CANONICAL_FILE_ROOTS = ['lecturers', 'companies', 'users'] as const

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

export function buildCanonicalStoredPath(opts: {
  ownerUserId: string
  isLecturerOwner: boolean
  companyId?: string | null
  category: string
  fileName: string
}): string {
  const cat = sanitizeSegment(opts.category.toLowerCase())
  const baseName = basename(opts.fileName.replaceAll('\\', '/')) || randomUUID()
  if (opts.isLecturerOwner && LECTURER_FOLDER_CATEGORIES.has(cat)) {
    return `lecturers/${sanitizeSegment(opts.ownerUserId)}/${cat}/${baseName}`
  }
  if (opts.companyId) {
    return `companies/${sanitizeSegment(opts.companyId)}/${cat}/${baseName}`
  }
  return `users/${sanitizeSegment(opts.ownerUserId)}/${cat}/${baseName}`
}

export function buildStoredRelativePath(opts: {
  ownerUserId: string
  isLecturerOwner: boolean
  companyId?: string | null
  category: string
  ext: string
}): string {
  const safeExt = /^\.[a-z0-9]{1,10}$/i.test(opts.ext) ? opts.ext.toLowerCase() : ''
  return buildCanonicalStoredPath({ ...opts, fileName: `${randomUUID()}${safeExt}` })
}

export function resolveSafeStoredFilePath(filesDir: string, storedName: string): string {
  const normalized = storedName.replaceAll('\\', '/').replace(/^\/+/, '')
  return ensurePathInsideDir(filesDir, join(filesDir, normalized))
}

export function writeStoredFile(filesDir: string, storedName: string, data: Uint8Array): string {
  const fullPath = resolveSafeStoredFilePath(filesDir, storedName)
  mkdirSync(dirname(fullPath), { recursive: true })
  const tmpPath = `${fullPath}.${randomUUID()}.tmp`
  try {
    writeFileSync(tmpPath, data)
    renameSync(tmpPath, fullPath)
  } catch (error) {
    try {
      rmSync(tmpPath, { force: true })
    } catch {}
    throw error
  }
  return fullPath
}

function pruneEmptyParents(baseDir: string, startDir: string): void {
  const resolvedBase = resolve(baseDir)
  const protectedRoots = new Set(
    CANONICAL_FILE_ROOTS.map((root) => resolve(join(resolvedBase, root))),
  )
  let current = resolve(startDir)
  while (
    current !== resolvedBase &&
    !protectedRoots.has(current) &&
    current.startsWith(`${resolvedBase}${sep}`)
  ) {
    try {
      if (readdirSync(current).length > 0) break
      rmSync(current, { recursive: true, force: true })
      current = dirname(current)
    } catch {
      break
    }
  }
}

export function relocateStoredFile(
  filesDir: string,
  fromStoredName: string,
  toStoredName: string,
): boolean {
  if (!fromStoredName || !toStoredName || fromStoredName === toStoredName) return false
  try {
    const fromPath = resolveSafeStoredFilePath(filesDir, fromStoredName)
    const toPath = resolveSafeStoredFilePath(filesDir, toStoredName)
    if (!existsSync(fromPath)) return false
    mkdirSync(dirname(toPath), { recursive: true })
    if (!existsSync(toPath)) {
      renameSync(fromPath, toPath)
    } else {
      rmSync(fromPath, { force: true })
    }
    pruneEmptyParents(filesDir, dirname(fromPath))
    return true
  } catch {
    return false
  }
}

function pruneEmptyLeafDirs(dir: string, isRoot: boolean): number {
  if (!existsSync(dir)) return 0
  let pruned = 0
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return 0
  }
  for (const entry of entries) {
    const full = join(dir, entry)
    try {
      if (statSync(full).isDirectory()) {
        pruned += pruneEmptyLeafDirs(full, false)
      }
    } catch {
      // Skip entries removed concurrently.
    }
  }
  if (!isRoot) {
    try {
      if (readdirSync(dir).length === 0) {
        rmSync(dir, { recursive: true, force: true })
        return pruned + 1
      }
    } catch {
      // Ignore cleanup errors.
    }
  }
  return pruned
}

export function ensureCanonicalDataDirectories(dataRootDir: string, filesDir: string): number {
  mkdirSync(join(dataRootDir, 'logs'), { recursive: true })
  mkdirSync(join(dataRootDir, 'imports', 'processed'), { recursive: true })
  let pruned = 0
  for (const sub of CANONICAL_FILE_ROOTS) {
    const subDir = join(filesDir, sub)
    mkdirSync(subDir, { recursive: true })
    pruned += pruneEmptyLeafDirs(subDir, true)
  }
  return pruned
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
  for (const sub of CANONICAL_FILE_ROOTS) {
    mkdirSync(join(filesDir, sub), { recursive: true })
  }
}
