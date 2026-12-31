import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

function collectRouteFiles(dir: string): string[] {
  const result: string[] = []
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry)
    if (statSync(fullPath).isDirectory()) {
      result.push(...collectRouteFiles(fullPath))
    } else if (fullPath.endsWith('.ts')) {
      result.push(fullPath)
    }
  }
  return result
}

function getMarkdownFiles(): string[] {
  const roots = ['README.md', 'AGENTS.md', 'CONTRIBUTING.md', 'SECURITY.md'].filter((f) =>
    existsSync(f),
  )
  const docFiles = existsSync('docs')
    ? readdirSync('docs')
        .filter((f) => f.endsWith('.md'))
        .map((f) => join('docs', f))
    : []
  return [...roots, ...docFiles]
}

describe('Documentation integrity and codebase parity', () => {
  test('all relative markdown file links resolve to existing files on disk', () => {
    const mdFiles = getMarkdownFiles()
    expect(mdFiles.length).toBeGreaterThanOrEqual(5)

    const linkRegex = /\[[^\]]*\]\(([^)]+)\)/g
    const broken: string[] = []

    for (const mdFile of mdFiles) {
      const content = readFileSync(mdFile, 'utf8')
      const baseDir = dirname(mdFile)

      let match: RegExpExecArray | null
      while ((match = linkRegex.exec(content)) !== null) {
        const rawTarget = (match[1] ?? '').trim()
        if (
          !rawTarget ||
          rawTarget.startsWith('http://') ||
          rawTarget.startsWith('https://') ||
          rawTarget.startsWith('mailto:') ||
          rawTarget.startsWith('#') ||
          rawTarget.startsWith('file://')
        ) {
          continue
        }

        const withoutAnchor = rawTarget.split('#')[0]?.split('?')[0] ?? ''
        if (!withoutAnchor) continue

        if (
          !withoutAnchor.startsWith('./') &&
          !withoutAnchor.startsWith('../') &&
          !withoutAnchor.startsWith('docs/')
        ) {
          continue
        }

        const targetPath =
          withoutAnchor.startsWith('docs/') && mdFile.startsWith('docs/')
            ? resolve(baseDir, withoutAnchor.replace(/^docs\//, ''))
            : withoutAnchor.startsWith('docs/')
              ? resolve(withoutAnchor)
              : resolve(baseDir, withoutAnchor)

        if (!existsSync(targetPath)) {
          broken.push(`${mdFile} -> ${rawTarget} (resolved: ${targetPath})`)
        }
      }
    }

    expect(broken, `Broken relative markdown links:\n${broken.join('\n')}`).toEqual([])
  })

  test('AGENTS.md, README.md, docs/api.md, and docs/architecture.md match live table and endpoint counts', () => {
    const schemaSource = readFileSync('server/db/schema.ts', 'utf8')
    const tableCount = (schemaSource.match(/sqliteTable\s*\(/g) ?? []).length
    const routeCount = collectRouteFiles('server/api').length

    expect(tableCount).toBe(17)
    expect(routeCount).toBeGreaterThanOrEqual(89)

    const agents = readFileSync('AGENTS.md', 'utf8')
    expect(agents).toContain(`\`${tableCount}\``)

    const readme = readFileSync('README.md', 'utf8')
    expect(readme).toContain(`${routeCount} Endpunkte`)

    const apiDoc = readFileSync('docs/api.md', 'utf8')
    expect(apiDoc).toContain(`${routeCount} HTTP endpoints`)
    expect(apiDoc).toContain(`(${routeCount} Endpoints)`)

    const archDoc = readFileSync('docs/architecture.md', 'utf8')
    expect(archDoc).toContain(`${routeCount} Endpunkte`)
    expect(archDoc).toContain(`${routeCount} HTTP-Endpunkte`)
    expect(archDoc).toContain(`${tableCount} Tabellen`)
  })
})
