<script setup lang="ts">
import { formatApiError } from '~/utils/error'

definePageMeta({
  layout: 'auth',
})

const { locale, t } = useLocale()
const { refreshSession } = useAuthSession()

const email = ref('')
const password = ref('')
const loading = ref(false)
const errorMsg = ref<string | null>(null)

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

        <div class="grid grid-cols-3 gap-3 pb-4">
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

      <!-- Right: Clean Production Login Form -->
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

        <div
          class="flex items-center gap-2 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] px-4 py-3 text-xs text-[var(--lum-muted)]"
        >
          <UIcon
            name="i-lucide-shield-check"
            class="size-4 shrink-0 text-[var(--lum-primary)]"
            aria-hidden="true"
          />
          <span>
            {{
              locale === 'en'
                ? 'Access is strictly role-based. New accounts receive a personal activation link by email.'
                : 'Der Zugang ist rollenbasiert geschützt. Neue Konten erhalten einen persönlichen Aktivierungslink per E-Mail.'
            }}
          </span>
        </div>
      </section>
    </div>
  </div>
</template>
