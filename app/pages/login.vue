<script setup lang="ts">
import { formatApiError } from '~/utils/error'

definePageMeta({
  layout: 'auth',
})

const route = useRoute()
const { locale, t } = useLocale()
const { setSessionUser, refreshSession } = useAuthSession()

const email = ref('')
const password = ref('')
const showPassword = ref(false)
const rememberMe = ref(true)
const loading = ref(false)
const errorMsg = ref<string | null>(null)

async function submitLogin() {
  if (!email.value.trim() || !password.value) return
  loading.value = true
  errorMsg.value = null
  try {
    const res = await $fetch<{ user?: Record<string, unknown> }>('/api/auth/login', {
      method: 'POST',
      body: {
        email: email.value.trim(),
        password: password.value,
        rememberMe: rememberMe.value,
      },
    })
    if (res?.user) {
      setSessionUser(res.user)
    } else {
      await refreshSession()
    }
    const rawRedirect = typeof route.query.redirect === 'string' ? route.query.redirect : ''
    const target =
      rawRedirect.startsWith('/') &&
      !rawRedirect.startsWith('//') &&
      !rawRedirect.startsWith('/login')
        ? rawRedirect
        : '/'
    await navigateTo(target)
  } catch (err) {
    const e = err as { statusCode?: number; data?: { code?: string; data?: { code?: string } } }
    const code = e?.data?.code ?? e?.data?.data?.code
    if (e?.statusCode === 403 || code === 'ACCOUNT_LOCKED') {
      errorMsg.value = t('auth.accountLocked')
    } else if (e?.statusCode === 401) {
      errorMsg.value = t('auth.invalidCredentials')
    } else {
      errorMsg.value = formatApiError(err, locale.value)
    }
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="w-full max-w-[420px]">
    <!-- Compact Centered Brand Header -->
    <div class="mb-5 flex flex-col items-center gap-2.5 text-center">
      <LuminoviaLogo size="md" />
      <div class="space-y-0.5">
        <div
          class="font-display text-lg leading-tight font-bold tracking-tight text-[var(--lum-fg)]"
        >
          {{ t('brand.name') }}
        </div>
        <div class="text-xs font-medium tracking-wide text-[var(--lum-muted)]">
          {{ t('brand.subtitle') }}
        </div>
      </div>
    </div>

    <!-- Crisp Executive Sign-In Card -->
    <section
      class="relative w-full overflow-hidden rounded-[24px] border border-[color-mix(in_oklab,var(--lum-primary)_26%,var(--lum-hairline))] bg-[var(--lum-surface)] bg-[radial-gradient(120%_100%_at_8%_0%,rgba(23,73,181,0.10),transparent_62%),radial-gradient(90%_90%_at_96%_100%,rgba(8,102,78,0.08),transparent_60%)] p-6 shadow-[0_2px_8px_rgba(20,35,59,0.05),0_20px_44px_-20px_rgba(20,35,59,0.14)] sm:p-8 dark:bg-[radial-gradient(120%_100%_at_8%_0%,rgba(168,198,255,0.14),transparent_62%),radial-gradient(90%_90%_at_96%_100%,rgba(114,234,198,0.10),transparent_60%)] dark:shadow-[0_24px_52px_-20px_rgba(0,0,0,0.65)]"
    >
      <span
        aria-hidden="true"
        class="pointer-events-none absolute inset-x-0 top-0 h-[3.5px] bg-gradient-to-r from-[#0758ff] via-sky-500 to-emerald-400 opacity-95"
      />
      <div class="relative mb-6 space-y-1">
        <h1
          class="font-display text-xl font-semibold tracking-tight text-[var(--lum-fg)] [text-wrap:balance] sm:text-2xl"
        >
          {{ t('auth.loginTitle') }}
        </h1>
        <p class="text-sm text-[var(--lum-muted)] [text-wrap:pretty]">
          {{ t('auth.loginSubtitle') }}
        </p>
      </div>

      <UAlert
        v-if="errorMsg"
        color="error"
        variant="subtle"
        icon="i-lucide-alert-triangle"
        :title="errorMsg"
        class="mb-5"
      />

      <form class="space-y-4" @submit.prevent="submitLogin">
        <UFormField :label="t('auth.emailLabel')" name="email" required>
          <UInput
            id="email"
            v-model="email"
            name="email"
            type="email"
            inputmode="email"
            autocomplete="username"
            spellcheck="false"
            autocapitalize="none"
            enterkeyhint="next"
            size="lg"
            icon="i-lucide-mail"
            :placeholder="locale === 'en' ? 'name@company.com' : 'name@unternehmen.de'"
            required
            class="w-full"
          />
        </UFormField>

        <UFormField :label="t('auth.passwordLabel')" name="password" required>
          <UInput
            id="password"
            v-model="password"
            name="password"
            :type="showPassword ? 'text' : 'password'"
            autocomplete="current-password"
            enterkeyhint="done"
            size="lg"
            icon="i-lucide-lock"
            placeholder="••••••••"
            required
            class="w-full"
            :ui="{ trailing: 'pe-1' }"
          >
            <template #trailing>
              <UButton
                type="button"
                color="neutral"
                variant="ghost"
                size="xs"
                :icon="showPassword ? 'i-lucide-eye-off' : 'i-lucide-eye'"
                :aria-label="
                  showPassword
                    ? locale === 'en'
                      ? 'Hide password'
                      : 'Passwort verbergen'
                    : locale === 'en'
                      ? 'Show password'
                      : 'Passwort anzeigen'
                "
                :aria-pressed="showPassword"
                class="min-h-7 min-w-7 rounded-lg text-[var(--lum-muted)] hover:text-[var(--lum-fg)]"
                @click="showPassword = !showPassword"
              />
            </template>
          </UInput>
        </UFormField>

        <div class="pt-0.5">
          <UCheckbox v-model="rememberMe" :label="t('auth.rememberMe')" />
        </div>

        <UButton
          type="submit"
          block
          size="lg"
          class="btn-brand-gradient mt-1 min-h-11 rounded-xl font-semibold"
          :loading="loading"
        >
          {{ t('auth.submitLogin') }}
        </UButton>
      </form>
    </section>

    <!-- Quiet Security Footnote -->
    <p
      class="mt-5 flex items-center justify-center gap-2 px-2 text-center text-xs leading-relaxed text-[var(--lum-muted)] [text-wrap:pretty]"
    >
      <UIcon
        name="i-lucide-shield-check"
        class="size-3.5 shrink-0 text-[var(--lum-primary)]"
        aria-hidden="true"
      />
      <span>
        {{
          locale === 'en'
            ? 'Role-based access — new accounts are activated via email link.'
            : 'Rollenbasierter Zugang — neue Konten werden per E-Mail-Link aktiviert.'
        }}
      </span>
    </p>
  </div>
</template>
