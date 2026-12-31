import { mkdirSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import type { H3Event } from 'h3'
import type { ZodType } from 'zod'
import { DaoError } from '../dao/audit.dao'
import type { SessionActor } from '../dao/audit.dao'

export async function requireActor(event: H3Event): Promise<SessionActor> {
  const session = await requireUserSession(event)
  const user = session.user
  if (!user) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Authentication required',
    })
  }

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    companyId: user.companyId ?? null,
  }
}

export async function requireAdminActor(event: H3Event): Promise<SessionActor> {
  const actor = await requireActor(event)
  if (actor.role !== 'admin') {
    throw createError({
      statusCode: 403,
      statusMessage: 'Admin privileges are required for this action',
    })
  }
  return actor
}

export function handleApiError(error: unknown): never {
  if (error instanceof DaoError) {
    throw createError({
      statusCode: error.statusCode,
      statusMessage: error.message,
      data: { code: error.code },
    })
  }

  if (
    error &&
    typeof error === 'object' &&
    'statusCode' in error &&
    typeof (error as { statusCode?: unknown }).statusCode === 'number'
  ) {
    throw error
  }

  console.error('[api-error]', error)
  throw createError({
    statusCode: 500,
    statusMessage: 'Internal server error',
  })
}

export function parseWithSchema<T>(schema: ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    const field = first?.path.join('.') ?? ''
    const statusMessage = first
      ? field
        ? `${field}: ${first.message}`
        : first.message
      : 'Validation failed'
    throw createError({
      statusCode: 400,
      statusMessage,
      data: {
        code: 'VALIDATION_ERROR',
        field,
        ...parsed.error.flatten(),
      },
    })
  }
  return parsed.data
}

export function requireRouteParam(event: H3Event, name: string): string {
  const value = getRouterParam(event, name)?.trim()
  if (!value) {
    throw createError({
      statusCode: 400,
      statusMessage: `Missing route parameter: ${name}`,
    })
  }
  return value
}

export function getSafeFilesDir(): string {
  const config = useRuntimeConfig()
  const resolvedDir = resolve(config.filesDir || './.data/files')
  mkdirSync(resolvedDir, { recursive: true })
  return resolvedDir
}

export function assertPathInsideDir(baseDir: string, targetPath: string): string {
  const resolvedBase = resolve(baseDir)
  const resolvedTarget = resolve(targetPath)
  const baseWithSep = resolvedBase.endsWith(sep) ? resolvedBase : `${resolvedBase}${sep}`
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(baseWithSep)) {
    throw createError({
      statusCode: 403,
      statusMessage: 'Invalid file path',
    })
  }
  return resolvedTarget
}

export function safeFilename(raw: string): string {
  // Strip path separators, ASCII control characters, quotes, and semicolons for safe storage & headers.
  const withoutPaths = raw.replaceAll('\\', '/').split('/').pop() ?? ''
  let withoutControls = ''
  for (const ch of withoutPaths) {
    const code = ch.charCodeAt(0)
    if (code >= 0x20 && code !== 0x7f) {
      withoutControls += ch
    }
  }
  const cleaned = withoutControls
    .replace(/["';<>|:*?]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/\.+$/, '')
    .slice(0, 180)
  return cleaned || 'file'
}
