import { createError, defineEventHandler, getRequestHeader, getRequestHost } from 'h3'

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

function parseOriginHost(rawOrigin: string): string | null {
  try {
    const parsed = new URL(rawOrigin)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed.host.toLowerCase()
  } catch {
    return null
  }
}

function getAllowedHosts(eventHost: string): Set<string> {
  const hosts = new Set<string>()
  if (eventHost) hosts.add(eventHost.toLowerCase())

  const rawSiteDomain = process.env.SITE_DOMAIN?.trim()
  if (rawSiteDomain) {
    for (const part of rawSiteDomain.split(',')) {
      const clean = part
        .trim()
        .replace(/^"|"$/g, '')
        .replace(/^https?:\/\//i, '')
        .replace(/\/.*$/, '')
        .toLowerCase()
      if (clean) hosts.add(clean)
    }
  }

  const appUrl = process.env.APP_URL?.trim()
  if (appUrl) {
    const h = parseOriginHost(appUrl)
    if (h) hosts.add(h)
  }

  hosts.add('cms.luminovia.org')
  hosts.add('portal.luminovia.org')
  return hosts
}

/**
 * Defense-in-depth CSRF middleware for state-changing /api/** requests.
 * Checks Fetch Metadata (Sec-Fetch-Site) and Origin when sent by browsers,
 * while permitting non-browser CLI/API clients that omit both headers.
 */
export default defineEventHandler((event) => {
  const method = (event.method || '').toUpperCase()
  if (!MUTATING_METHODS.has(method)) return

  const path = event.path || ''
  if (!path.startsWith('/api/')) return

  const secFetchSite = getRequestHeader(event, 'sec-fetch-site')?.trim().toLowerCase()
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    throw createError({
      statusCode: 403,
      statusMessage: 'Cross-site request blocked',
      message: 'Cross-site request blocked',
      data: { code: 'CSRF_REJECTED' },
    })
  }

  const origin = getRequestHeader(event, 'origin')?.trim()
  if (origin) {
    if (origin === 'null') {
      throw createError({
        statusCode: 403,
        statusMessage: 'Invalid request origin',
        message: 'Invalid request origin',
        data: { code: 'CSRF_REJECTED' },
      })
    }
    const originHost = parseOriginHost(origin)
    const requestHost = (getRequestHost(event, { xForwardedHost: true }) || '').toLowerCase()
    const allowedHosts = getAllowedHosts(requestHost)
    if (!originHost || !allowedHosts.has(originHost)) {
      throw createError({
        statusCode: 403,
        statusMessage: 'Cross-origin request blocked',
        message: 'Cross-origin request blocked',
        data: { code: 'CSRF_REJECTED' },
      })
    }
  }
})
