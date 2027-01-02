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

export function isShortSessionExpired(session: SessionStateLike): boolean {
  if (session.rememberMe !== false || !session.loggedInAt) return false
  const loggedInMs = Date.parse(String(session.loggedInAt))
  return (
    Number.isFinite(loggedInMs) && Date.now() - loggedInMs >= SHORT_SESSION_MAX_AGE_SECONDS * 1000
  )
}

function remainingShortSessionConfig(
  rememberMe: boolean,
  loggedInAt: string | undefined,
): { maxAge: number } {
  let config = sessionConfigFor(rememberMe)
  if (!rememberMe && loggedInAt) {
    const loggedInMs = Date.parse(String(loggedInAt))
    if (Number.isFinite(loggedInMs)) {
      const elapsedSec = Math.floor((Date.now() - loggedInMs) / 1000)
      config = { maxAge: Math.max(1, SHORT_SESSION_MAX_AGE_SECONDS - elapsedSec) }
    }
  }
  return config
}

export async function establishUserSession(
  event: Parameters<typeof replaceUserSession>[0],
  user: Parameters<typeof buildSessionUserPayload>[0],
  rememberMe: boolean,
): Promise<ReturnType<typeof buildSessionUserPayload>> {
  const nowIso = new Date().toISOString()
  const payload = buildSessionUserPayload(user)
  await replaceUserSession(
    event,
    {
      user: payload,
      loggedInAt: nowIso,
      refreshedAt: nowIso,
      rememberMe,
    } as Parameters<typeof replaceUserSession>[1],
    sessionConfigFor(rememberMe),
  )
  return payload
}

export async function refreshCurrentActorSession(
  event: Parameters<typeof replaceUserSession>[0],
  freshUser: Parameters<typeof buildSessionUserPayload>[0],
): Promise<void> {
  if (typeof getUserSession !== 'function' || typeof replaceUserSession !== 'function') return
  const currentSession = (await getUserSession(event).catch(() => ({}))) as SessionStateLike
  if (!currentSession.user || currentSession.user.id !== freshUser.id) return
  const rememberMe = currentSession.rememberMe !== false
  const nowIso = new Date().toISOString()
  const loggedInAt = currentSession.loggedInAt || nowIso
  await replaceUserSession(
    event,
    {
      user: buildSessionUserPayload(freshUser),
      loggedInAt,
      refreshedAt: nowIso,
      rememberMe,
    } as Parameters<typeof replaceUserSession>[1],
    remainingShortSessionConfig(rememberMe, loggedInAt),
  )
  const ctx = (event as { context?: { _verifiedSessionUser?: VerifiedSessionUser } }).context
  if (ctx) delete ctx._verifiedSessionUser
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
  const loggedInAt = sessionState.loggedInAt || nowIso
  await replaceUserSession(
    event,
    {
      user: freshUser,
      loggedInAt,
      refreshedAt: nowIso,
      rememberMe,
    } as Parameters<typeof replaceUserSession>[1],
    remainingShortSessionConfig(rememberMe, sessionState.loggedInAt),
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
      data: { code: 'UNAUTHORIZED' },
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
      data: { code: 'UNAUTHORIZED' },
    })
  }

  // Enforce hard 12h expiry on non-persistent (rememberMe === false) sessions
  if (isShortSessionExpired(session)) {
    await clearUserSession(event).catch(() => {})
    throw createError({
      statusCode: 401,
      statusMessage: 'Session expired',
      message: 'Session expired',
      data: { code: 'UNAUTHORIZED' },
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
      data: { code: 'UNAUTHORIZED' },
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
      data: { code: 'FORBIDDEN' },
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
      data: { code: 'FORBIDDEN' },
    })
  }
  return actor
}

function redactDiagText(raw: string): string {
  return raw
    .replace(/([?&](?:token|pwd|passcode|secret|key|auth)=)[^&\s"']+/gi, '$1[REDACTED]')
    .replace(/(password|smtpPass|secret|authorization|cookie)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .slice(0, 300)
}

export function handleApiError(error: unknown): never {
  if (error instanceof DaoError) {
    if (error.statusCode >= 500) {
      console.error(
        JSON.stringify({
          level: 'error',
          tag: 'dao-error',
          statusCode: error.statusCode,
          code: error.code,
          message: redactDiagText(error.message),
          ts: new Date().toISOString(),
        }),
      )
    }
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
      data?: unknown
    }
    if (h3Err.statusCode >= 500) {
      console.error(
        JSON.stringify({
          level: 'error',
          tag: 'http-error',
          statusCode: h3Err.statusCode,
          message: redactDiagText(String(h3Err.message || h3Err.statusMessage || '')),
          ts: new Date().toISOString(),
        }),
      )
      throw createError({
        statusCode: h3Err.statusCode,
        statusMessage: 'Internal server error',
        message: 'Internal server error',
      })
    }
    if (!h3Err.message && h3Err.statusMessage) {
      h3Err.message = h3Err.statusMessage
    }
    if (h3Err.statusMessage) {
      h3Err.statusMessage = toHttpStatusMessage(h3Err.statusMessage)
    }
    throw error
  }

  const rawMsg = error instanceof Error ? error.message : String(error)
  console.error(
    JSON.stringify({
      level: 'error',
      tag: 'api-error',
      statusCode: 500,
      message: redactDiagText(rawMsg),
      ts: new Date().toISOString(),
    }),
  )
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

const WINDOWS_RESERVED_STEM_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

export function safeFilename(raw: string): string {
  const withoutPaths = (raw.replaceAll('\\', '/').split('/').pop() ?? '').toWellFormed()
  let withoutControls = ''
  for (const ch of withoutPaths) {
    const cp = ch.codePointAt(0) ?? 0
    const isControl = cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f)
    const isZeroWidth = cp === 0x200b || cp === 0x200c || cp === 0x200d || cp === 0xfeff
    const isBidi =
      cp === 0x200e ||
      cp === 0x200f ||
      (cp >= 0x202a && cp <= 0x202e) ||
      (cp >= 0x2066 && cp <= 0x2069)
    if (!isControl && !isZeroWidth && !isBidi) withoutControls += ch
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
  let stem = Array.from(hasExt ? cleaned.slice(0, dotIdx) : cleaned)
    .slice(0, 180 - ext.length)
    .join('')
    .replace(/[.\s]+$/, '')
  if (!stem || WINDOWS_RESERVED_STEM_RE.test(stem)) {
    stem = stem ? `_${stem}` : 'file'
  }
  return `${stem}${ext}`
}

const MAX_RATE_BUCKETS = 10_000
const rateBuckets = new Map<string, number[]>()

function isPrivateOrLoopbackIp(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/i, '').trim()
  return (
    clean === '127.0.0.1' ||
    clean === '::1' ||
    clean === 'localhost' ||
    clean.startsWith('10.') ||
    clean.startsWith('192.168.') ||
    /^172\.(?:1[6-9]|2\d|3[01])\./.test(clean)
  )
}

export function getRateLimitClientIp(event: H3Event): string {
  const socketIp = event.node?.req?.socket?.remoteAddress?.trim() || ''
  if (!socketIp || isPrivateOrLoopbackIp(socketIp)) {
    const realIp = getRequestHeader(event, 'x-real-ip')?.trim()
    if (realIp) return realIp
    const fwdHeader = getRequestHeader(event, 'x-forwarded-for')
    if (fwdHeader) {
      const hops = fwdHeader
        .split(',')
        .map((h) => h.trim())
        .filter(Boolean)
      let selected: string | undefined
      for (let i = hops.length - 1; i >= 0; i--) {
        if (!isPrivateOrLoopbackIp(hops[i]!)) {
          selected = hops[i]
          break
        }
      }
      if (selected ?? hops[0]) return (selected ?? hops[0])!
    }
  }
  return socketIp || 'unknown'
}

export function assertRateLimit(key: string, maxFailures = 15, windowMs = 10 * 60 * 1000): void {
  const now = Date.now()
  const raw = rateBuckets.get(key)
  if (!raw) return
  const list = raw.filter((ts) => now - ts < windowMs)
  if (list.length === 0) {
    rateBuckets.delete(key)
    return
  }
  // Touch LRU insertion order
  rateBuckets.delete(key)
  rateBuckets.set(key, list)
  if (list.length >= maxFailures) {
    throw createError({
      statusCode: 429,
      statusMessage: 'Too many requests',
      message: 'Zu viele Versuche. Bitte warten Sie einen Moment.',
      data: { code: 'RATE_LIMITED' },
    })
  }
}

export function recordRateLimitFailure(key: string, windowMs = 10 * 60 * 1000): void {
  const now = Date.now()
  if (rateBuckets.size >= MAX_RATE_BUCKETS) {
    const oldest = rateBuckets.keys().next().value
    if (oldest !== undefined) rateBuckets.delete(oldest)
  }
  const existing = rateBuckets.get(key)
  const list = existing ? existing.filter((ts) => now - ts < windowMs) : []
  list.push(now)
  if (existing) rateBuckets.delete(key)
  rateBuckets.set(key, list)
}

export function clearRateLimit(key: string): void {
  rateBuckets.delete(key)
}

const H3_RAW_BODY_SYMBOL = Symbol.for('h3RawBody')

function toBufferSafe(raw: unknown): Buffer {
  if (!raw) return Buffer.alloc(0)
  if (Buffer.isBuffer(raw)) return raw
  if (raw instanceof ArrayBuffer) return Buffer.from(raw)
  if (ArrayBuffer.isView(raw)) return Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength)
  return Buffer.from(String(raw), 'utf8')
}

function throwPayloadTooLarge(maxBytes: number): never {
  throw createError({
    statusCode: 413,
    statusMessage: 'Payload Too Large',
    message: `Request exceeds maximum allowed size (${Math.max(1, Math.round(maxBytes / (1024 * 1024)))} MB)`,
    data: { code: 'PAYLOAD_TOO_LARGE' },
  })
}

export function assertMaxContentLength(event: H3Event, maxBytes: number): void {
  const rawLen = Number(getRequestHeader(event, 'content-length') ?? '')
  if (Number.isFinite(rawLen) && rawLen > maxBytes) {
    throwPayloadTooLarge(maxBytes)
  }
}

/**
 * Reads the request stream with an incremental byte ceiling (defends against chunked / spoofed Content-Length).
 */
export async function readBoundedRawBody(event: H3Event, maxBytes: number): Promise<Buffer> {
  assertMaxContentLength(event, maxBytes)
  const webBody = (event as unknown as { web?: { request?: Request } }).web?.request?.body
  if (webBody && typeof webBody.getReader === 'function' && !webBody.locked) {
    const reader = webBody.getReader()
    const chunks: Buffer[] = []
    let total = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      const buf = toBufferSafe(value)
      total += buf.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        throwPayloadTooLarge(maxBytes)
      }
      chunks.push(buf)
    }
    return Buffer.concat(chunks, total)
  }

  const req = event.node?.req as unknown as
    | (Record<PropertyKey, unknown> & NodeJS.ReadableStream & { destroy?: () => void })
    | undefined
  const isPrebufferedOrUnenv =
    !req ||
    typeof req[Symbol.asyncIterator] !== 'function' ||
    '__unenv__' in req ||
    H3_RAW_BODY_SYMBOL in req ||
    'rawBody' in req ||
    'body' in req ||
    '_requestBody' in (event as unknown as Record<string, unknown>)

  if (isPrebufferedOrUnenv) {
    const raw = await readRawBody(event, false)
    const buf = toBufferSafe(raw)
    if (buf.byteLength > maxBytes) {
      throwPayloadTooLarge(maxBytes)
    }
    return buf
  }

  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = toBufferSafe(chunk)
    total += buf.byteLength
    if (total > maxBytes) {
      req.destroy?.()
      throwPayloadTooLarge(maxBytes)
    }
    chunks.push(buf)
  }
  return Buffer.concat(chunks, total)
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
