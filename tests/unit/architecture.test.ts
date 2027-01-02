import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

function collectFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  const result: string[] = []
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry)
    if (statSync(fullPath).isDirectory()) {
      result.push(...collectFiles(fullPath))
    } else if (fullPath.endsWith('.ts') || fullPath.endsWith('.js')) {
      result.push(fullPath)
    }
  }
  return result
}

describe('AGENTS.md Invariant #2: strict DAO boundary', () => {
  test('server/api, server/plugins, and server/utils do not import server/db/client or server/db/schema', () => {
    const apiFiles = collectFiles('server/api')
    const pluginFiles = collectFiles('server/plugins')
    const utilFiles = collectFiles('server/utils')

    expect(apiFiles.length).toBeGreaterThan(0)
    expect(utilFiles.length).toBeGreaterThan(0)

    const files = [...apiFiles, ...pluginFiles, ...utilFiles]
    const forbidden =
      /from\s+['"][^'"]*db\/(?:client|schema)(?:\.ts)?['"]|import\s*\(\s*['"][^'"]*db\/(?:client|schema)(?:\.ts)?['"]\s*\)/
    for (const file of files) {
      const source = readFileSync(file, 'utf8')
      expect(forbidden.test(source), `Forbidden DB import found in ${file}`).toBe(false)
    }
  })

  test('server/dao/*.dao.ts contains zero raw sqlite.query or sqlite.exec calls', () => {
    const daoFiles = collectFiles('server/dao').filter((f) => f.endsWith('.dao.ts'))
    expect(daoFiles.length).toBeGreaterThan(0)

    const rawCall = /\.sqlite\.(?:query|exec)\s*\(/
    for (const file of daoFiles) {
      const source = readFileSync(file, 'utf8')
      expect(rawCall.test(source), `Forbidden raw SQLite call found in ${file}`).toBe(false)
    }
  })

  test('repository has zero SQL migration files and zero sql template literals in server/dao/*.dao.ts', () => {
    expect(existsSync('drizzle')).toBe(false)
    expect(existsSync('migrations')).toBe(false)
    expect(existsSync('server/dao/migrate.dao.ts')).toBe(false)

    const findSqlFiles = (dir: string): string[] => {
      if (!existsSync(dir)) return []
      const skip = new Set(['node_modules', '.git', '.nuxt', '.output', '.data', 'data'])
      const out: string[] = []
      for (const entry of readdirSync(dir)) {
        if (skip.has(entry)) continue
        const fullPath = join(dir, entry)
        if (statSync(fullPath).isDirectory()) {
          out.push(...findSqlFiles(fullPath))
        } else if (fullPath.endsWith('.sql')) {
          out.push(fullPath)
        }
      }
      return out
    }

    expect(findSqlFiles('.')).toEqual([])

    const daoFiles = collectFiles('server/dao').filter((f) => f.endsWith('.dao.ts'))
    const rawSqlTag = /\bsql(?:<[^>]+>)?\s*`/
    for (const file of daoFiles) {
      const source = readFileSync(file, 'utf8')
      expect(rawSqlTag.test(source), `Forbidden raw sql template literal found in ${file}`).toBe(
        false,
      )
    }
  })

  test('enforces <=30 SQLite tables, no repo backup scripts, 100% TS sources, and compact files', () => {
    expect(existsSync('scripts/backup.sh')).toBe(false)

    const schemaSource = readFileSync('server/db/schema.ts', 'utf8')
    const tableDefs = schemaSource.match(/sqliteTable\s*\(/g) ?? []
    expect(tableDefs.length).toBeGreaterThan(0)
    expect(tableDefs.length).toBeLessThanOrEqual(30)

    const skip = new Set([
      'node_modules',
      '.git',
      '.nuxt',
      '.output',
      '.data',
      'data',
      'playwright-report',
      'test-results',
    ])
    const findJsFiles = (dir: string): string[] => {
      if (!existsSync(dir)) return []
      const out: string[] = []
      for (const entry of readdirSync(dir)) {
        if (skip.has(entry)) continue
        const fullPath = join(dir, entry)
        if (statSync(fullPath).isDirectory()) {
          out.push(...findJsFiles(fullPath))
        } else if (/\.(?:js|mjs|cjs)$/.test(fullPath)) {
          out.push(fullPath)
        }
      }
      return out
    }
    expect(findJsFiles('.')).toEqual([])

    const checkMaxLines = (dir: string) => {
      if (!existsSync(dir)) return
      for (const entry of readdirSync(dir)) {
        const fullPath = join(dir, entry)
        if (statSync(fullPath).isDirectory()) {
          checkMaxLines(fullPath)
        } else if (fullPath.endsWith('.ts') || fullPath.endsWith('.vue')) {
          const lineCount = readFileSync(fullPath, 'utf8').split('\n').length
          expect(
            lineCount,
            `File ${fullPath} exceeds 960 lines (${lineCount}); split into focused modules`,
          ).toBeLessThanOrEqual(960)
        }
      }
    }
    checkMaxLines('server')
    checkMaxLines('app')
    checkMaxLines('scripts')
  })

  test('dockerignore, app hygiene, and zero seedInitialDatabase in server/', () => {
    expect(existsSync('.dockerignore')).toBe(true)
    const dockerignore = readFileSync('.dockerignore', 'utf8')
      .split('\n')
      .map((line) => line.trim())
    expect(dockerignore).toContain('data')
    expect(dockerignore).toContain('.git')

    const findGitkeep = (dir: string): string[] => {
      if (!existsSync(dir)) return []
      const out: string[] = []
      for (const entry of readdirSync(dir)) {
        const fullPath = join(dir, entry)
        if (statSync(fullPath).isDirectory()) {
          out.push(...findGitkeep(fullPath))
        } else if (entry === '.gitkeep') {
          out.push(fullPath)
        }
      }
      return out
    }
    expect(findGitkeep('app')).toEqual([])

    const serverFiles = collectFiles('server')
    for (const file of serverFiles) {
      const source = readFileSync(file, 'utf8')
      expect(
        source.includes('seedInitialDatabase'),
        `Forbidden seedInitialDatabase reference found in ${file}`,
      ).toBe(false)
    }
  })
})
