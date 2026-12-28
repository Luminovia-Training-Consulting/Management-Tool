export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  devtools: { enabled: !process.env.PLAYWRIGHT },
  ssr: false,
  modules: ['@nuxt/ui', 'nuxt-auth-utils'],
  css: ['~/assets/css/main.css'],
  icon: {
    serverBundle: 'local',
    clientBundle: {
      scan: true,
      icons: [
        'lucide:check-circle',
        'lucide:clock',
        'lucide:alert-triangle',
        'lucide:x-circle',
        'lucide:calendar',
        'lucide:file-text',
        'lucide:building-2',
        'lucide:graduation-cap',
        'lucide:shield',
        'lucide:sun',
        'lucide:moon',
      ],
    },
  },
  runtimeConfig: {
    databasePath: process.env.DATABASE_PATH || './.data/luminovia.db',
    filesDir: process.env.FILES_DIR || './.data/files',
    smtpHost: process.env.SMTP_HOST || '',
    smtpPort: Number(process.env.SMTP_PORT || 587),
    smtpSecure: process.env.SMTP_SECURE === 'true',
    smtpUser: process.env.SMTP_USER || '',
    smtpPass: process.env.SMTP_PASS || '',
    smtpFrom: process.env.SMTP_FROM || 'noreply@luminovia.example',
    public: {
      appUrl: process.env.APP_URL || 'http://localhost:3000',
      timezone: 'Europe/Berlin',
    },
  },
  nitro: {
    preset: 'bun',
    experimental: {
      tasks: true,
    },
    scheduledTasks: {
      '* * * * *': ['jobs:flush'],
    },
  },
})
