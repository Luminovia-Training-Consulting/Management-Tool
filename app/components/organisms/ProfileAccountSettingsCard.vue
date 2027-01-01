<script setup lang="ts">
import type { AppLocale } from '#shared/i18n/messages'
import { formatApiError } from '~/utils/error'

const { locale, setLocale, t } = useLocale()
const { currencies, displayCurrency, setDisplayCurrency, ratesSource, refreshRates } = useCurrency()
const colorMode = useColorMode()
const toast = useToast()

const currentPassword = ref('')
const newPassword = ref('')
const confirmPassword = ref('')
const savingPassword = ref(false)
const passwordError = ref<string | null>(null)

const themePreference = computed(() => colorMode.preference || 'system')

const localeOptions: { value: AppLocale; code: string; label: string }[] = [
  { value: 'de', code: 'DE', label: 'Deutsch' },
  { value: 'en', code: 'EN', label: 'English' },
]

const themeOptions = computed(() => [
  { value: 'system', icon: 'i-lucide-monitor', label: t('accountPrefs.themeSystem') },
  { value: 'light', icon: 'i-lucide-sun', label: t('accountPrefs.themeLight') },
  { value: 'dark', icon: 'i-lucide-moon', label: t('accountPrefs.themeDark') },
])

async function submitPasswordChange() {
  passwordError.value = null
  if (!currentPassword.value) {
    passwordError.value = formatApiError(
      { data: { code: 'INVALID_CURRENT_PASSWORD' } },
      locale.value,
    )
    return
  }
  if (newPassword.value.length < 8) {
    passwordError.value = t('accountPrefs.passwordTooShort')
    return
  }
  if (newPassword.value !== confirmPassword.value) {
    passwordError.value = t('accountPrefs.passwordMismatch')
    return
  }

  savingPassword.value = true
  try {
    await $fetch('/api/profile/password', {
      method: 'POST',
      body: {
        currentPassword: currentPassword.value,
        newPassword: newPassword.value,
      },
    })
    currentPassword.value = ''
    newPassword.value = ''
    confirmPassword.value = ''
    toast.add({ color: 'success', title: t('accountPrefs.passwordChanged') })
  } catch (err) {
    const msg = formatApiError(err, locale.value)
    passwordError.value = msg
    toast.add({ color: 'error', title: msg })
  } finally {
    savingPassword.value = false
  }
}
</script>

<template>
  <div class="tone-lilac surface-tile relative space-y-5 overflow-hidden rounded-3xl p-6">
    <div class="relative flex items-center gap-3">
      <ToneAvatarOrb icon="i-lucide-sliders-horizontal" tone="lilac" size="lg" />
      <div class="min-w-0">
        <h2 class="font-display text-base font-bold text-[var(--lum-fg)]">
          {{ t('accountPrefs.title') }}
        </h2>
        <p class="text-xs text-[var(--lum-muted)]">{{ t('accountPrefs.subtitle') }}</p>
      </div>
    </div>

    <div class="relative space-y-4">
      <!-- Language Segmented Glass Control -->
      <div class="space-y-1.5">
        <div class="flex items-center gap-1.5 text-xs font-semibold text-[var(--lum-fg)]">
          <UIcon name="i-lucide-languages" class="size-3.5 text-[var(--tone)]" aria-hidden="true" />
          <span>{{ t('accountPrefs.languageLabel') }}</span>
        </div>
        <div
          role="group"
          :aria-label="t('accountPrefs.languageLabel')"
          class="grid grid-cols-2 gap-1.5 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)]/70 p-1 backdrop-blur-sm"
        >
          <button
            v-for="opt in localeOptions"
            :key="opt.value"
            type="button"
            :aria-pressed="locale === opt.value"
            class="flex cursor-pointer items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition-all focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none"
            :class="
              locale === opt.value
                ? 'bg-[var(--lum-surface)] text-[var(--lum-primary)] shadow-sm ring-1 ring-[var(--lum-hairline)]'
                : 'text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
            "
            @click="setLocale(opt.value)"
          >
            <span class="font-mono-num">{{ opt.code }}</span>
            <span class="font-medium opacity-85">{{ opt.label }}</span>
          </button>
        </div>
      </div>

      <!-- Theme Segmented Glass Control -->
      <div class="space-y-1.5">
        <div class="flex items-center gap-1.5 text-xs font-semibold text-[var(--lum-fg)]">
          <UIcon name="i-lucide-palette" class="size-3.5 text-[var(--tone)]" aria-hidden="true" />
          <span>{{ t('accountPrefs.themeLabel') }}</span>
        </div>
        <div
          role="group"
          :aria-label="t('accountPrefs.themeLabel')"
          class="grid grid-cols-3 gap-1.5 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)]/70 p-1 backdrop-blur-sm"
        >
          <button
            v-for="opt in themeOptions"
            :key="opt.value"
            type="button"
            :aria-pressed="themePreference === opt.value"
            class="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 text-xs font-semibold transition-all focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none"
            :class="
              themePreference === opt.value
                ? 'bg-[var(--lum-surface)] text-[var(--lum-primary)] shadow-sm ring-1 ring-[var(--lum-hairline)]'
                : 'text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
            "
            @click="colorMode.preference = opt.value"
          >
            <UIcon :name="opt.icon" class="size-4" aria-hidden="true" />
            <span class="max-w-full truncate">{{ opt.label }}</span>
          </button>
        </div>
      </div>

      <!-- Display Currency Segmented Glass Control -->
      <div class="space-y-1.5">
        <div
          class="flex items-center justify-between gap-2 text-xs font-semibold text-[var(--lum-fg)]"
        >
          <span class="flex items-center gap-1.5">
            <UIcon name="i-lucide-coins" class="size-3.5 text-[var(--tone)]" aria-hidden="true" />
            <span>{{ locale === 'en' ? 'Display currency' : 'Anzeigewährung' }}</span>
          </span>
          <button
            type="button"
            class="cursor-pointer rounded-md px-1.5 py-0.5 text-[11px] font-medium text-[var(--lum-muted)] hover:bg-[var(--lum-surface)] hover:text-[var(--lum-fg)]"
            :title="locale === 'en' ? 'Refresh exchange rates' : 'Wechselkurse aktualisieren'"
            @click="refreshRates()"
          >
            {{ ratesSource === 'live' ? 'Live' : 'Ref' }} ↻
          </button>
        </div>
        <div
          role="group"
          :aria-label="locale === 'en' ? 'Display currency' : 'Anzeigewährung'"
          class="grid grid-cols-4 gap-1.5 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)]/70 p-1 backdrop-blur-sm"
        >
          <button
            v-for="cur in currencies"
            :key="cur"
            type="button"
            :aria-pressed="displayCurrency === cur"
            class="font-mono-num cursor-pointer rounded-xl py-2 text-xs font-semibold transition-all focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none"
            :class="
              displayCurrency === cur
                ? 'bg-[var(--lum-surface)] text-[var(--lum-primary)] shadow-sm ring-1 ring-[var(--lum-hairline)]'
                : 'text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
            "
            @click="setDisplayCurrency(cur)"
          >
            {{ cur }}
          </button>
        </div>
      </div>
    </div>

    <form
      class="relative space-y-3 border-t border-[var(--lum-hairline)] pt-4"
      @submit.prevent="submitPasswordChange"
    >
      <div class="flex items-center gap-2 text-xs font-bold text-[var(--lum-fg)]">
        <UIcon name="i-lucide-key-round" class="size-4 text-[var(--lum-primary)]" />
        <span>{{ t('accountPrefs.passwordTitle') }}</span>
      </div>

      <UAlert
        v-if="passwordError"
        color="error"
        variant="subtle"
        icon="i-lucide-alert-triangle"
        :title="passwordError"
      />

      <UFormField :label="t('accountPrefs.currentPassword')" required>
        <UInput
          v-model="currentPassword"
          type="password"
          autocomplete="current-password"
          placeholder="••••••••"
          class="w-full"
          required
        />
      </UFormField>

      <UFormField :label="t('accountPrefs.newPassword')" required>
        <UInput
          v-model="newPassword"
          type="password"
          autocomplete="new-password"
          placeholder="••••••••"
          minlength="8"
          class="w-full"
          required
        />
      </UFormField>

      <UFormField :label="t('accountPrefs.confirmPassword')" required>
        <UInput
          v-model="confirmPassword"
          type="password"
          autocomplete="new-password"
          placeholder="••••••••"
          minlength="8"
          class="w-full"
          required
        />
      </UFormField>

      <UButton
        type="submit"
        block
        color="primary"
        icon="i-lucide-shield-check"
        class="btn-brand-gradient rounded-full"
        :loading="savingPassword"
      >
        {{ t('accountPrefs.changePasswordBtn') }}
      </UButton>
    </form>
  </div>
</template>
