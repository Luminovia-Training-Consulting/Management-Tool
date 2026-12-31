import { describe, expect, test } from 'bun:test'
import { readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { buildOpenApiSpec } from '../../server/utils/openapi'

const HTTP_METHOD_SUFFIX = /\.(get|post|put|patch|delete|head|options)\.ts$/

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
  return result.sort()
}

function nitroRouteToOpenApi(apiRoot: string, filePath: string): { path: string; method: string } {
  const rel = relative(apiRoot, filePath).split(sep).join('/')
  const match = rel.match(HTTP_METHOD_SUFFIX)
  if (!match || !match[1]) {
    throw new Error(`API route file does not follow Nitro HTTP method suffix convention: ${rel}`)
  }

  const method = match[1]
  let routeSegment = rel.replace(HTTP_METHOD_SUFFIX, '')
  routeSegment = routeSegment.replace(/\[([^\]]+)\]/g, '{$1}')
  if (routeSegment === 'index') {
    routeSegment = ''
  } else if (routeSegment.endsWith('/index')) {
    routeSegment = routeSegment.slice(0, -'/index'.length)
  }

  const path = routeSegment ? `/api/${routeSegment}` : '/api'
  return { path, method }
}

describe('OpenAPI 3.1.0 specification coverage', () => {
  test('spec exposes required OpenAPI 3.1.0 metadata, tags, and components', () => {
    const spec = buildOpenApiSpec() as {
      openapi: string
      info: { title?: string; version?: string; description?: string }
      tags: Array<{ name: string }>
      components: {
        securitySchemes: Record<string, unknown>
        schemas: Record<string, unknown>
      }
      paths: Record<string, Record<string, unknown>>
    }

    expect(spec.openapi).toBe('3.1.0')
    expect(spec.info.title).toBeTruthy()
    expect(spec.info.version).toBeTruthy()
    expect(spec.info.description).toBeTruthy()
    expect(Array.isArray(spec.tags)).toBe(true)
    expect(spec.tags.length).toBeGreaterThan(0)
    expect(Object.keys(spec.components.securitySchemes).length).toBeGreaterThan(0)
    expect(Object.keys(spec.components.schemas).length).toBeGreaterThan(0)
    expect(Object.keys(spec.paths).length).toBeGreaterThan(0)
  })

  test('100% of server/api route files are documented in spec.paths', () => {
    const apiRoot = 'server/api'
    const routeFiles = collectRouteFiles(apiRoot)
    expect(routeFiles.length).toBeGreaterThan(0)

    const spec = buildOpenApiSpec() as {
      paths: Record<string, Record<string, { responses?: Record<string, unknown> }>>
    }

    const missing: string[] = []
    for (const file of routeFiles) {
      const { path, method } = nitroRouteToOpenApi(apiRoot, file)
      const pathEntry = spec.paths[path]
      const operation = pathEntry?.[method]
      if (!operation) {
        missing.push(`${method.toUpperCase()} ${path} (${file})`)
        continue
      }
      expect(
        operation.responses && Object.keys(operation.responses).length > 0,
        `Missing responses for ${method.toUpperCase()} ${path}`,
      ).toBe(true)
    }

    expect(missing, `Undocumented API routes found:\n${missing.join('\n')}`).toEqual([])
  })

  test('spec documents sessionCookie name, /api/health version, and /api/auth/login rememberMe', () => {
    const spec = buildOpenApiSpec() as {
      components: {
        securitySchemes: {
          sessionCookie?: { name?: string }
        }
      }
      paths: {
        '/api/health': {
          get: {
            responses: {
              '200': {
                content: {
                  'application/json': {
                    schema: { properties?: Record<string, unknown> }
                  }
                }
              }
            }
          }
        }
        '/api/auth/login': {
          post: {
            requestBody: {
              content: {
                'application/json': {
                  schema: { properties?: Record<string, unknown> }
                }
              }
            }
          }
        }
      }
    }

    expect(spec.components.securitySchemes.sessionCookie?.name).toBe('nuxt-auth-session')

    const healthProps =
      spec.paths['/api/health'].get.responses['200'].content['application/json'].schema.properties
    expect(healthProps).toHaveProperty('version')

    const loginProps =
      spec.paths['/api/auth/login'].post.requestBody.content['application/json'].schema.properties
    expect(loginProps).toHaveProperty('rememberMe')
  })
})
