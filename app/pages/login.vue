<script setup lang="ts">
definePageMeta({
  layout: 'auth',
})

const { locale, t } = useLocale()
const { refreshSession } = useAuthSession()
const runtimeConfig = useRuntimeConfig()
const showDemoAccounts = computed(() => Boolean(runtimeConfig.public.showDemoAccounts))

const email = ref('')
const password = ref('')
const loading = ref(false)
const errorMsg = ref<string | null>(null)

const DEMO_ACCOUNTS = computed(() => [
  {
    email: 'admin@luminovia.de',
    label: t('auth.demoAdmin'),
    role: 'admin' as const,
    tone: 'blue' as const,
    icon: 'i-lucide-shield',
  },
  {
    email: 'dozent@luminovia.de',
    label: t('auth.demoLecturer'),
    role: 'lecturer' as const,
    tone: 'mint' as const,
    icon: 'i-lucide-graduation-cap',
  },
  {
    email: 'cbw@luminovia.de',
    label: t('auth.demoCompany'),
    role: 'company' as const,
    tone: 'lilac' as const,
    icon: 'i-lucide-building-2',
  },
])

async function submitLogin() {
  if (!email.value.trim() || !password.value) return
  loading.value = true
  errorMsg.value = null
  try {
    await $fetch('/api/auth/login', {
      method: 'POST',
      body: {
        email: email.value.trim(),
        password: password.value,
      },
    })
    await refreshSession()
    await navigateTo('/')
  } catch (err) {
    const e = err as {
      statusCode?: number
      data?: { message?: string; statusMessage?: string; data?: { code?: string } }
    }
    if (e?.statusCode === 403 || e?.data?.data?.code === 'ACCOUNT_LOCKED') {
      errorMsg.value = t('auth.accountLocked')
    } else if (e?.statusCode === 401) {
      errorMsg.value = t('auth.invalidCredentials')
    } else {
      errorMsg.value = e?.data?.message ?? e?.data?.statusMessage ?? t('auth.invalidCredentials')
    }
  } finally {
    loading.value = false
  }
}

async function quickLogin(demoEmail: string) {
  email.value = demoEmail
  password.value = 'Luminovia2027!'
  await submitLogin()
}
</script>

<template>
  <div class="mx-auto flex w-full max-w-6xl flex-1 items-center px-4 py-6 sm:px-6 lg:px-8">
    <div class="lum-card grid w-full overflow-hidden rounded-3xl shadow-xl lg:grid-cols-2">
      <!-- Left: Signature Navy Brand Panel -->
      <section
        class="sidebar-surface relative flex flex-col justify-between gap-8 p-8 text-white sm:p-10 lg:p-12"
      >
        <div class="flex items-center gap-3">
          <LuminoviaLogo size="lg" />
          <div>
            <div class="font-display text-xl leading-tight font-bold tracking-tight">
              {{ t('brand.name') }}
            </div>
            <div class="text-xs font-medium text-white/70">
              {{ t('brand.subtitle') }}
            </div>
          </div>
        </div>

        <div class="space-y-4">
          <span
            class="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-[11px] font-semibold tracking-wider text-white/90 uppercase"
          >
            <UIcon name="i-lucide-sparkles" class="size-3.5 text-amber-300" aria-hidden="true" />
            Luminovia Portal 2027
          </span>
          <h1 class="font-display text-3xl leading-tight font-bold tracking-tight sm:text-4xl">
            {{ t('auth.heroTitle') }}
          </h1>
          <p class="max-w-md text-sm leading-relaxed text-white/75">
            {{ t('auth.heroSubtitle') }}
          </p>
        </div>

        <div class="grid grid-cols-3 gap-3 pb-6">
          <div class="rounded-2xl border border-white/12 bg-white/8 p-3 backdrop-blur-sm">
            <div class="font-mono-num text-lg font-bold text-white">3</div>
            <div class="text-[11px] text-white/70">
              {{ locale === 'en' ? 'Roles isolated' : 'Rollen getrennt' }}
            </div>
          </div>
          <div class="rounded-2xl border border-white/12 bg-white/8 p-3 backdrop-blur-sm">
            <div class="font-mono-num text-lg font-bold text-white">14/7</div>
            <div class="text-[11px] text-white/70">
              {{ locale === 'en' ? 'Day rules' : 'Tage-Fristen' }}
            </div>
          </div>
          <div class="rounded-2xl border border-white/12 bg-white/8 p-3 backdrop-blur-sm">
            <div class="font-mono-num text-lg font-bold text-white">DE/EN</div>
            <div class="text-[11px] text-white/70">
              {{ locale === 'en' ? 'Bilingual' : 'Zweisprachig' }}
            </div>
          </div>
        </div>
      </section>

      <!-- Right: Login Form & Demo Accounts -->
      <section
        class="flex flex-col justify-center gap-6 bg-[var(--lum-surface)] p-8 sm:p-10 lg:p-12"
      >
        <div class="space-y-1.5">
          <h2 class="font-display text-2xl font-bold tracking-tight text-[var(--lum-fg)]">
            {{ t('auth.loginTitle') }}
          </h2>
          <p class="text-sm text-[var(--lum-muted)]">
            {{ t('auth.loginSubtitle') }}
          </p>
        </div>

        <UAlert
          v-if="errorMsg"
          color="error"
          variant="subtle"
          icon="i-lucide-alert-triangle"
          :title="errorMsg"
        />

        <form class="space-y-4" @submit.prevent="submitLogin">
          <UFormField :label="t('auth.emailLabel')" required>
            <UInput
              v-model="email"
              type="email"
              icon="i-lucide-mail"
              autocomplete="email"
              placeholder="info@luminovia.org"
              required
              class="w-full"
            />
          </UFormField>

          <UFormField :label="t('auth.passwordLabel')" required>
            <UInput
              v-model="password"
              type="password"
              icon="i-lucide-lock"
              autocomplete="current-password"
              placeholder="••••••••"
              required
              class="w-full"
            />
          </UFormField>

          <UButton
            type="submit"
            block
            size="lg"
            class="btn-brand-gradient"
            :loading="loading"
            icon="i-lucide-check-circle"
          >
            {{ t('auth.submitLogin') }}
          </UButton>
        </form>

        <div v-if="showDemoAccounts" class="space-y-3 border-t border-[var(--lum-hairline)] pt-5">
          <div class="flex items-center justify-between text-xs">
            <span class="font-semibold text-[var(--lum-muted)]">
              {{ t('auth.demoAccounts') }}
            </span>
            <span class="font-mono-num text-[11px] text-[var(--lum-muted)]"> Luminovia2027! </span>
          </div>

          <div class="grid grid-cols-1 gap-2">
            <button
              v-for="acc in DEMO_ACCOUNTS"
              :key="acc.email"
              type="button"
              :disabled="loading"
              :class="`tone-${acc.tone}`"
              class="flex w-full cursor-pointer items-center justify-between gap-3 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] px-3.5 py-2.5 text-left transition-all hover:border-[var(--tone)] hover:bg-[var(--lum-accent)]/35 focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none disabled:opacity-60"
              @click="quickLogin(acc.email)"
            >
              <div class="flex min-w-0 items-center gap-3">
                <span
                  class="lum-pill-tone grid size-9 shrink-0 place-items-center rounded-xl"
                  aria-hidden="true"
                >
                  <UIcon :name="acc.icon" class="size-4" />
                </span>
                <div class="min-w-0">
                  <div class="truncate text-xs font-bold text-[var(--lum-fg)]">
                    {{ acc.label }}
                  </div>
                  <div class="font-mono-num truncate text-[11px] text-[var(--lum-muted)]">
                    {{ acc.email }}
                  </div>
                </div>
              </div>
              <span class="shrink-0 text-[11px] font-semibold text-[var(--lum-primary)]">
                {{ t('auth.fillAndSignIn') }}
              </span>
            </button>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
