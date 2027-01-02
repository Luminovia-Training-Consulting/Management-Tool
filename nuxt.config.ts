import { execSync } from 'node:child_process'
import { DEV_COMMIT_HASH, normalizeCommitHash } from './shared/utils/version.js'

function resolveCommitHash(): string {
  const envCommit =
    process.env.NUXT_PUBLIC_COMMIT_HASH || process.env.BUILD_COMMIT || process.env.GITHUB_SHA || ''
  if (/^[0-9a-f]{6,40}$/i.test(envCommit)) {
    return normalizeCommitHash(envCommit)
  }
  try {
    const gitCommit = execSync('git rev-parse --short=6 HEAD', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    if (/^[0-9a-f]{6,40}$/i.test(gitCommit)) {
      return normalizeCommitHash(gitCommit)
    }
  } catch {
    // Fallback when git metadata is unavailable (e.g. clean container build).
  }
  return DEV_COMMIT_HASH
}

const COMMIT_HASH = resolveCommitHash()

export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  future: {
    compatibilityVersion: 5,
  },
  devtools: { enabled: !process.env.PLAYWRIGHT },
  ssr: false,
  modules: ['@nuxt/ui', 'nuxt-auth-utils'],
  colorMode: {
    preference: 'system',
    fallback: 'light',
  },
  components: [{ path: '~/components', pathPrefix: false }],
  css: ['~/assets/css/main.css'],
  app: {
    head: {
      title: 'Luminovia CMS',
      htmlAttrs: {
        lang: 'de',
      },
      meta: [
        { charset: 'utf-8' },
        { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
        { name: 'color-scheme', content: 'light dark' },
        { name: 'theme-color', content: '#1d4ed8' },
        { name: 'application-name', content: 'Luminovia CMS' },
        { name: 'mobile-web-app-capable', content: 'yes' },
        { name: 'apple-mobile-web-app-capable', content: 'yes' },
        { name: 'apple-mobile-web-app-title', content: 'Luminovia CMS' },
        { name: 'apple-mobile-web-app-status-bar-style', content: 'black-translucent' },
      ],
      link: [
        { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
        { rel: 'manifest', href: '/manifest.webmanifest' },
        { rel: 'apple-touch-icon', sizes: '180x180', href: '/apple-touch-icon.png' },
      ],
    },
  },
  ui: {
    fonts: false,
  },
  icon: {
    serverBundle: 'local',
    clientBundle: {
      scan: {
        globInclude: ['app/**/*.{vue,ts}'],
      },
    },
  },
  experimental: {
    nitroAutoImports: true,
    viewTransition: true,
  },
  routeRules: {
    '/**': {
      headers: {
        'cache-control': 'no-cache, no-store, must-revalidate',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'strict-origin-when-cross-origin',
        'permissions-policy': 'camera=(), microphone=(), geolocation=()',
      },
    },
    '/_nuxt/**': {
      headers: {
        'cache-control': 'public, max-age=31536000, immutable',
      },
    },
    '/sw.js': {
      headers: {
        'cache-control': 'no-cache, no-store, must-revalidate',
      },
    },
    '/manifest.webmanifest': {
      headers: {
        'cache-control': 'public, max-age=0, must-revalidate',
      },
    },
    '/api/**': {
      headers: {
        'x-content-type-options': 'nosniff',
        'cache-control': 'private, no-cache, no-store, must-revalidate',
      },
    },
  },
  runtimeConfig: {
    session: {
      name: 'nuxt-auth-session',
      maxAge: 60 * 60 * 24 * 30,
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: process.env.NUXT_SESSION_COOKIE_SECURE !== 'false',
      },
    },
    public: {
      appUrl: process.env.APP_URL || 'http://localhost:3000',
      timezone: 'Europe/Berlin',
      commitHash: COMMIT_HASH,
    },
  },
  nitro: {
    preset: 'bun',
    compressPublicAssets: {
      gzip: true,
      brotli: true,
    },
    experimental: {
      tasks: true,
    },
  },
})
