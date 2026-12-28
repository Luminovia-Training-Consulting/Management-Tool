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
  test('server/api and server/plugins do not import server/db/client or server/db/schema', () => {
    const files = [...collectFiles('server/api'), ...collectFiles('server/plugins')]
    expect(files.length).toBeGreaterThan(0)

    const forbidden = /from\s+['"][^'"]*db\/(?:client|schema)(?:\.ts)?['"]/
    for (const file of files) {
      const source = readFileSync(file, 'utf8')
      expect(forbidden.test(source), `Forbidden DB import found in ${file}`).toBe(false)
    }
  })
})
