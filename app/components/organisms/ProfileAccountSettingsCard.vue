<script setup lang="ts">
import type { AppLocale } from '#shared/i18n/messages'
import { formatApiError } from '~/utils/error'

const { locale, setLocale, t } = useLocale()
const colorMode = useColorMode()
const toast = useToast()

const currentPassword = ref('')
const newPassword = ref('')
const confirmPassword = ref('')
const savingPassword = ref(false)
const passwordError = ref<string | null>(null)

const localeModel = computed<AppLocale>({
  get: () => locale.value,
  set: (next) => setLocale(next),
})

const themeModel = computed<string>({
  get: () => colorMode.preference || 'light',
  set: (next) => {
    colorMode.preference = next
  },
})

const localeOptions = [
  { label: 'Deutsch (Standard)', value: 'de' },
  { label: 'English', value: 'en' },
]

const themeOptions = computed(() => [
  { label: t('accountPrefs.themeLight'), value: 'light' },
  { label: t('accountPrefs.themeDark'), value: 'dark' },
  { label: t('accountPrefs.themeSystem'), value: 'system' },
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
    <span
      class="pointer-events-none absolute -top-12 -right-12 size-36 rounded-full opacity-20 blur-2xl"
      style="background: var(--tone)"
      aria-hidden="true"
    />

    <div class="relative flex items-center gap-3">
      <ToneAvatarOrb icon="i-lucide-sliders-horizontal" tone="lilac" size="lg" />
      <div class="min-w-0">
        <h2 class="font-display text-base font-bold text-[var(--lum-fg)]">
          {{ t('accountPrefs.title') }}
        </h2>
        <p class="text-xs text-[var(--lum-muted)]">{{ t('accountPrefs.subtitle') }}</p>
      </div>
    </div>

    <div class="relative grid grid-cols-1 gap-3">
      <UFormField :label="t('accountPrefs.languageLabel')">
        <USelect v-model="localeModel" :items="localeOptions" value-key="value" class="w-full" />
      </UFormField>

      <UFormField :label="t('accountPrefs.themeLabel')">
        <USelect v-model="themeModel" :items="themeOptions" value-key="value" class="w-full" />
      </UFormField>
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
        class="rounded-full"
        :loading="savingPassword"
      >
        {{ t('accountPrefs.changePasswordBtn') }}
      </UButton>
    </form>
  </div>
</template>
