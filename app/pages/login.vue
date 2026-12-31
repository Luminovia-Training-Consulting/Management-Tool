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
    <div
      class="lum-glass-panel grid w-full overflow-hidden rounded-[2rem] shadow-[0_32px_80px_-28px_rgba(10,24,60,0.34)] lg:grid-cols-12"
    >
      <!-- Left: Luminous Aurora Smoked-Glass Brand Panel -->
      <section
        class="sidebar-surface relative flex flex-col justify-between gap-8 overflow-hidden p-8 text-white sm:p-10 lg:col-span-6 lg:p-12"
      >
        <div
          aria-hidden="true"
          class="pointer-events-none absolute -top-20 -left-16 size-64 rounded-full bg-blue-500/32 blur-3xl"
        />
        <div
          aria-hidden="true"
          class="pointer-events-none absolute right-0 -bottom-24 size-72 rounded-full bg-indigo-500/30 blur-3xl"
        />
        <div
          aria-hidden="true"
          class="pointer-events-none absolute -bottom-16 left-1/4 size-56 rounded-full bg-teal-400/22 blur-3xl"
        />
        <div
          aria-hidden="true"
          class="pointer-events-none absolute top-1/2 -right-12 size-48 rounded-full bg-amber-300/12 blur-3xl"
        />

        <div class="relative z-10 flex items-center gap-3.5">
          <LuminoviaLogo size="lg" />
          <div>
            <div class="font-display text-xl leading-tight font-bold tracking-tight">
              {{ t('brand.name') }}
            </div>
            <div class="text-xs font-medium text-white/72">
              {{ t('brand.subtitle') }}
            </div>
          </div>
        </div>

        <div class="relative z-10 space-y-4">
          <span
            class="inline-flex items-center gap-1.5 rounded-full border border-white/22 bg-white/10 px-3.5 py-1 text-[11px] font-semibold tracking-wider text-white/92 uppercase shadow-[inset_0_1px_0_rgba(255,255,255,0.28)] backdrop-blur-md"
          >
            <UIcon name="i-lucide-sparkles" class="size-3.5 text-amber-300" aria-hidden="true" />
            Luminovia Portal 2027
          </span>
          <h1 class="font-display text-3xl leading-tight font-bold tracking-tight sm:text-4xl">
            {{ t('auth.heroTitle') }}
          </h1>
          <p class="max-w-md text-sm leading-relaxed text-white/78">
            {{ t('auth.heroSubtitle') }}
          </p>
        </div>

        <div class="relative z-10 grid grid-cols-3 gap-3">
          <div
            class="rounded-2xl border border-white/16 bg-white/10 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] backdrop-blur-md transition-transform duration-150 hover:-translate-y-0.5 hover:bg-white/14"
          >
            <div class="font-mono-num text-lg font-bold text-white">4</div>
            <div class="text-[11px] font-medium text-white/75">
              {{ locale === 'en' ? 'Roles isolated' : 'Rollen getrennt' }}
            </div>
          </div>
          <div
            class="rounded-2xl border border-white/16 bg-white/10 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] backdrop-blur-md transition-transform duration-150 hover:-translate-y-0.5 hover:bg-white/14"
          >
            <div class="font-mono-num text-lg font-bold text-white">14/7</div>
            <div class="text-[11px] font-medium text-white/75">
              {{ locale === 'en' ? 'Day rules' : 'Tage-Fristen' }}
            </div>
          </div>
          <div
            class="rounded-2xl border border-white/16 bg-white/10 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] backdrop-blur-md transition-transform duration-150 hover:-translate-y-0.5 hover:bg-white/14"
          >
            <div class="font-mono-num text-lg font-bold text-white">DE/EN</div>
            <div class="text-[11px] font-medium text-white/75">
              {{ locale === 'en' ? 'Bilingual' : 'Zweisprachig' }}
            </div>
          </div>
        </div>
      </section>

      <!-- Right: Frosted Glass Production Login Form -->
      <section
        class="flex flex-col justify-center gap-6 bg-[var(--lum-surface-glass-strong)] p-8 backdrop-blur-2xl sm:p-10 lg:col-span-6 lg:p-12"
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
              size="lg"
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
              size="lg"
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
            class="btn-brand-gradient mt-2 rounded-full"
            :loading="loading"
            icon="i-lucide-check-circle"
          >
            {{ t('auth.submitLogin') }}
          </UButton>
        </form>

        <div
          class="lum-subtile flex items-center gap-2.5 px-4 py-3 text-xs text-[var(--lum-muted)]"
        >
          <span
            class="lum-orb tone-blue grid size-7 shrink-0 place-items-center rounded-lg"
            aria-hidden="true"
          >
            <UIcon name="i-lucide-shield-check" class="size-3.5" />
          </span>
          <span class="leading-relaxed">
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
