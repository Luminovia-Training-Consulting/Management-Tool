import { execSync } from 'node:child_process'

function resolveCommitHash(): string {
  const envCommit =
    process.env.NUXT_PUBLIC_COMMIT_HASH || process.env.BUILD_COMMIT || process.env.GITHUB_SHA || ''
  if (/^[0-9a-f]{6,40}$/i.test(envCommit)) {
    return envCommit.slice(0, 6).toLowerCase()
  }
  try {
    const gitCommit = execSync('git rev-parse --short=6 HEAD', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .trim()
      .toLowerCase()
    if (/^[0-9a-f]{6,40}$/i.test(gitCommit)) {
      return gitCommit.slice(0, 6)
    }
  } catch {
    // Fallback when git metadata is unavailable (e.g. clean container build).
  }
  return 'dev000'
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
  icon: {
    serverBundle: 'local',
    clientBundle: {
      scan: true,
      icons: [
        'lucide:check-circle',
        'lucide:check',
        'lucide:clock',
        'lucide:alert-triangle',
        'lucide:x-circle',
        'lucide:x',
        'lucide:calendar',
        'lucide:calendar-days',
        'lucide:file-text',
        'lucide:file-up',
        'lucide:file-down',
        'lucide:building-2',
        'lucide:graduation-cap',
        'lucide:shield',
        'lucide:shield-alert',
        'lucide:sun',
        'lucide:moon',
        'lucide:layout-dashboard',
        'lucide:briefcase',
        'lucide:book-open',
        'lucide:users',
        'lucide:wallet',
        'lucide:arrow-left-right',
        'lucide:life-buoy',
        'lucide:scroll-text',
        'lucide:user',
        'lucide:log-out',
        'lucide:search',
        'lucide:plus',
        'lucide:trash-2',
        'lucide:pencil',
        'lucide:download',
        'lucide:upload',
        'lucide:star',
        'lucide:ban',
        'lucide:lock',
        'lucide:link',
        'lucide:key-round',
        'lucide:chevron-left',
        'lucide:chevron-right',
        'lucide:chevron-down',
        'lucide:chevron-up',
        'lucide:menu',
        'lucide:panel-left-close',
        'lucide:panel-left-open',
        'lucide:languages',
        'lucide:mail',
        'lucide:phone',
        'lucide:globe',
        'lucide:map-pin',
        'lucide:sparkles',
        'lucide:inbox',
        'lucide:copy',
        'lucide:send',
        'lucide:refresh-cw',
        'lucide:info',
        'lucide:award',
        'lucide:clipboard-check',
        'lucide:bookmark-plus',
        'lucide:bookmark',
        'lucide:archive',
        'lucide:trending-up',
        'lucide:more-horizontal',
        'lucide:save',
        'lucide:check-check',
        'lucide:check-circle-2',
        'lucide:folder-open',
        'lucide:file-code',
        'lucide:file-json-2',
        'lucide:arrow-up-right',
        'lucide:arrow-left',
        'lucide:layers',
        'lucide:activity',
        'lucide:database',
        'lucide:database-backup',
        'lucide:book-text',
        'lucide:alert-circle',
        'lucide:message-square',
        'lucide:badge-check',
        'lucide:eye',
        'lucide:eye-off',
        'lucide:camera',
        'lucide:lock-open',
        'lucide:smartphone',
        'lucide:settings',
        'lucide:bell',
        'lucide:bell-ring',
        'lucide:mail-open',
        'lucide:mail-check',
        'lucide:mail-warning',
        'lucide:sliders-horizontal',
        'lucide:tag',
        'lucide:tags',
        'lucide:calendar-plus',
        'lucide:calendar-check',
        'lucide:user-check',
        'lucide:percent',
        'lucide:shield-check',
        'lucide:shield-off',
        'lucide:monitor',
        'lucide:palette',
        'lucide:user-circle',
        'lucide:rotate-ccw',
        'lucide:git-pull-request',
        'lucide:server',
        'lucide:link-2-off',
        'lucide:book-marked',
        'lucide:briefcase-business',
        'lucide:folder-sync',
        'lucide:receipt-euro',
        'lucide:user-plus',
        'lucide:arrow-right',
        'lucide:receipt',
        'lucide:user-search',
        'lucide:check-square',
        'lucide:square',
      ],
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
  fonts: {
    provider: 'local',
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
