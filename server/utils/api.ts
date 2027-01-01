import type { H3Event } from 'h3'
import type { ZodType } from 'zod'
import { formatZodIssue, isLecturerRole, isManagementRole } from '../../shared/schemas/common'
import { DaoError } from '../dao/audit.dao'
import type { SessionActor } from '../dao/audit.dao'
import { verifySessionUser } from '../dao/users.dao'
import type { VerifiedSessionUser } from '../dao/users.dao'
import { ensureFilesDir as getStorageSafeFilesDir } from './file-storage'

const SLIDING_SESSION_REFRESH_MS = 60 * 60 * 1000
const PERSISTENT_SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30
const SHORT_SESSION_MAX_AGE_SECONDS = 60 * 60 * 12
const USER_SESSION_COOKIE_NAME = 'nuxt-auth-session'

export interface SessionStateLike {
  user?: {
    id: string
    email: string
    name: string
    role: string
    companyId: string | null
    isLecturer?: boolean
    canBookCourses?: boolean
    avatarFileId?: string | null
    sessionVersion: number
  }
  loggedInAt?: string
  refreshedAt?: string
  rememberMe?: boolean
}

export function sessionConfigFor(rememberMe: boolean): { maxAge: number } {
  return {
    maxAge: rememberMe ? PERSISTENT_SESSION_MAX_AGE_SECONDS : SHORT_SESSION_MAX_AGE_SECONDS,
  }
}

export function buildSessionUserPayload(verified: VerifiedSessionUser) {
  return {
    id: verified.id,
    email: verified.email,
    name: verified.name,
    role: verified.role,
    companyId: verified.companyId ?? null,
    isLecturer: Boolean(isLecturerRole(verified.role) || verified.isLecturer),
    canBookCourses: Boolean(verified.canBookCourses),
    avatarFileId: verified.avatarFileId,
    sessionVersion: verified.sessionVersion,
  }
}

function shouldResealSession(session: SessionStateLike, verified: VerifiedSessionUser): boolean {
  const user = session.user
  const fresh = buildSessionUserPayload(verified)

  if (!user) {
    return true
  }

  const claimsChanged =
    user.email !== fresh.email ||
    user.name !== fresh.name ||
    user.role !== fresh.role ||
    (user.companyId ?? null) !== fresh.companyId ||
    Boolean(user.isLecturer) !== fresh.isLecturer ||
    Boolean(user.canBookCourses) !== fresh.canBookCourses ||
    (user.avatarFileId ?? null) !== (fresh.avatarFileId ?? null) ||
    user.sessionVersion !== fresh.sessionVersion

  if (claimsChanged) {
    return true
  }

  if (session.rememberMe !== false) {
    const timestamp = Date.parse(String(session.refreshedAt || session.loggedInAt || ''))
    if (!Number.isFinite(timestamp) || Date.now() - timestamp > SLIDING_SESSION_REFRESH_MS) {
      return true
    }
  }

  return false
}

export function toHttpStatusMessage(raw: string, fallback = 'Request Error'): string {
  const ascii = raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/Ä/g, 'Ae')
    .replace(/Ö/g, 'Oe')
    .replace(/Ü/g, 'Ue')
    .replace(/ß/g, 'ss')
    .replace(/€/g, 'EUR')
    .replace(/[–—]/g, '-')
    .replace(/[“”„]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[^\u0020-\u007E]/g, '')
    .trim()
  return ascii || fallback
}

export async function resealSessionIfNeeded(
  event: Parameters<typeof replaceUserSession>[0],
  sessionState: SessionStateLike,
  verified: VerifiedSessionUser,
): Promise<boolean> {
  const needsReseal = shouldResealSession(sessionState, verified)
  if (!needsReseal) return false
  const nowIso = new Date().toISOString()
  const rememberMe = sessionState.rememberMe !== false
  const freshUser = buildSessionUserPayload(verified)
  await replaceUserSession(
    event,
    {
      user: freshUser,
      loggedInAt: sessionState.loggedInAt || nowIso,
      refreshedAt: nowIso,
      rememberMe,
    } as Parameters<typeof replaceUserSession>[1],
    sessionConfigFor(rememberMe),
  )
  sessionState.user = freshUser
  sessionState.refreshedAt = nowIso
  sessionState.rememberMe = rememberMe
  return true
}

export async function requireActor(event: H3Event): Promise<SessionActor> {
  if (!getCookie(event, USER_SESSION_COOKIE_NAME)) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Authentication required',
      message: 'Authentication required',
    })
  }
  const session = await requireUserSession(event)
  const user = session.user
  if (!user) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Authentication required',
      message: 'Authentication required',
    })
  }

  const ctx = event.context as { _verifiedSessionUser?: VerifiedSessionUser }
  const cached = ctx._verifiedSessionUser
  const verified =
    cached && cached.id === user.id && cached.sessionVersion === user.sessionVersion
      ? cached
      : verifySessionUser(user.id, user.sessionVersion)
  if (!verified) {
    delete ctx._verifiedSessionUser
    await clearUserSession(event)
    throw createError({
      statusCode: 401,
      statusMessage: 'Authentication required',
      message: 'Authentication required',
    })
  }
  ctx._verifiedSessionUser = verified

  await resealSessionIfNeeded(event, session as SessionStateLike, verified)

  return {
    id: verified.id,
    email: verified.email,
    name: verified.name,
    role: verified.role,
    companyId: verified.companyId ?? null,
    isLecturer: Boolean(isLecturerRole(verified.role) || verified.isLecturer),
    canBookCourses: Boolean(verified.canBookCourses),
  }
}

export async function requireManagementActor(event: H3Event): Promise<SessionActor> {
  const actor = await requireActor(event)
  if (!isManagementRole(actor.role)) {
    const message = 'Management privileges are required for this action'
    throw createError({
      statusCode: 403,
      statusMessage: message,
      message,
    })
  }
  return actor
}

export async function requireAdminActor(event: H3Event): Promise<SessionActor> {
  const actor = await requireActor(event)
  if (actor.role !== 'admin') {
    const message = 'Admin privileges are required for this action'
    throw createError({
      statusCode: 403,
      statusMessage: message,
      message,
    })
  }
  return actor
}

export function handleApiError(error: unknown): never {
  if (error instanceof DaoError) {
    throw createError({
      statusCode: error.statusCode,
      statusMessage: toHttpStatusMessage(error.message),
      message: error.message,
      data: { code: error.code },
    })
  }

  if (
    error &&
    typeof error === 'object' &&
    'statusCode' in error &&
    typeof (error as { statusCode?: unknown }).statusCode === 'number'
  ) {
    const h3Err = error as {
      statusCode: number
      statusMessage?: string
      message?: string
    }
    if (!h3Err.message && h3Err.statusMessage) {
      h3Err.message = h3Err.statusMessage
    }
    if (h3Err.statusMessage) {
      h3Err.statusMessage = toHttpStatusMessage(h3Err.statusMessage)
    }
    throw error
  }

  console.error('[api-error]', error)
  throw createError({
    statusCode: 500,
    statusMessage: 'Internal server error',
    message: 'Internal server error',
  })
}

export function parseWithSchema<T>(schema: ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    const { field, message } = formatZodIssue(parsed.error)
    throw createError({
      statusCode: 400,
      statusMessage: toHttpStatusMessage(message, 'Validation failed'),
      message,
      data: {
        code: 'VALIDATION_ERROR',
        field,
        ...parsed.error.flatten(),
      },
    })
  }
  return parsed.data
}

export function queryStringParam(raw: unknown): string | undefined {
  if (typeof raw === 'string' && raw.trim()) return raw.trim()
  if (Array.isArray(raw) && typeof raw[0] === 'string' && raw[0].trim()) return raw[0].trim()
  return undefined
}

export function requireRouteParam(event: H3Event, name: string): string {
  const value = getRouterParam(event, name)?.trim()
  if (!value) {
    const message = `Missing route parameter: ${name}`
    throw createError({
      statusCode: 400,
      statusMessage: toHttpStatusMessage(message, 'Bad Request'),
      message,
    })
  }
  return value
}

export function getSafeFilesDir(): string {
  return getStorageSafeFilesDir()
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
