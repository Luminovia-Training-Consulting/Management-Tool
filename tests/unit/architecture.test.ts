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
})
