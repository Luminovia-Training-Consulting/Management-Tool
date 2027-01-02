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
  const cfgCookieName =
    typeof useRuntimeConfig === 'function'
      ? (useRuntimeConfig(event) as { session?: { name?: string } })?.session?.name
      : undefined
  const cookieName = cfgCookieName || USER_SESSION_COOKIE_NAME
  if (!getCookie(event, cookieName)) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Authentication required',
      message: 'Authentication required',
    })
  }
  const session = (await getUserSession(event).catch(() => ({}))) as SessionStateLike
  const user = session.user
  if (!user) {
    await clearUserSession(event).catch(() => {})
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
    await clearUserSession(event).catch(() => {})
    throw createError({
      statusCode: 401,
      statusMessage: 'Authentication required',
      message: 'Authentication required',
    })
  }
  ctx._verifiedSessionUser = verified

  await resealSessionIfNeeded(event, session, verified)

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
  const withoutPaths = (raw.replaceAll('\\', '/').split('/').pop() ?? '').toWellFormed()
  let withoutControls = ''
  for (const ch of withoutPaths) {
    const cp = ch.codePointAt(0) ?? 0
    const isControl = cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f)
    const isBidi =
      cp === 0x200e ||
      cp === 0x200f ||
      (cp >= 0x202a && cp <= 0x202e) ||
      (cp >= 0x2066 && cp <= 0x2069)
    if (!isControl && !isBidi) withoutControls += ch
  }
  const cleaned = withoutControls
    .replace(/["';<>|:*?]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/\.+$/, '')
  if (!cleaned) return 'file'
  const dotIdx = cleaned.lastIndexOf('.')
  const hasExt = dotIdx > 0 && cleaned.length - dotIdx <= 15
  const ext = hasExt ? Array.from(cleaned.slice(dotIdx)).slice(0, 15).join('') : ''
  const stem = Array.from(hasExt ? cleaned.slice(0, dotIdx) : cleaned)
    .slice(0, 180 - ext.length)
    .join('')
    .replace(/\.+$/, '')
  return `${stem || 'file'}${ext}`
}

const rateBuckets = new Map<string, number[]>()

export function getRateLimitClientIp(event: H3Event): string {
  const fwd = getRequestHeader(event, 'x-forwarded-for')?.split(',')[0]?.trim()
  return fwd || event.node?.req?.socket?.remoteAddress || 'unknown'
}

export function assertRateLimit(key: string, maxFailures = 15, windowMs = 10 * 60 * 1000): void {
  const now = Date.now()
  const list = (rateBuckets.get(key) ?? []).filter((ts) => now - ts < windowMs)
  if (list.length === 0) {
    rateBuckets.delete(key)
    return
  }
  rateBuckets.set(key, list)
  if (list.length >= maxFailures) {
    throw createError({
      statusCode: 429,
      statusMessage: 'Too many requests',
      message: 'Zu viele Versuche. Bitte warten Sie einen Moment.',
    })
  }
}

export function recordRateLimitFailure(key: string, windowMs = 10 * 60 * 1000): void {
  const now = Date.now()
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets) {
      if (v.every((ts) => now - ts >= windowMs)) rateBuckets.delete(k)
    }
  }
  const list = (rateBuckets.get(key) ?? []).filter((ts) => now - ts < windowMs)
  list.push(now)
  rateBuckets.set(key, list)
}

export function assertMaxContentLength(event: H3Event, maxBytes: number): void {
  const rawLen = Number(getRequestHeader(event, 'content-length') ?? '')
  if (Number.isFinite(rawLen) && rawLen > maxBytes) {
    throw createError({
      statusCode: 413,
      statusMessage: 'Payload Too Large',
      message: `Request exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB)`,
    })
  }
}

export function resolvePublicAppBaseUrl(): string {
  const envAppUrl = process.env.APP_URL?.trim()
  if (envAppUrl) return envAppUrl.replace(/\/+$/, '')
  const firstDomain = process.env.SITE_DOMAIN?.split(',')[0]?.trim().replace(/^"|"$/g, '')
  if (firstDomain && !/^localhost(?::\d+)?$/i.test(firstDomain)) {
    return /^https?:\/\//i.test(firstDomain)
      ? firstDomain.replace(/\/+$/, '')
      : `https://${firstDomain.replace(/\/+$/, '')}`
  }
  const config = useRuntimeConfig()
  return String(config.public.appUrl || 'http://localhost:3000').replace(/\/+$/, '')
}
