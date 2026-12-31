<script setup lang="ts">
import { formatApiError } from '~/utils/error'

definePageMeta({
  layout: 'auth',
})

interface InvitePreview {
  valid: boolean
  user: {
    id: string
    name: string
    email: string
    role: 'admin' | 'manager' | 'lecturer' | 'company'
  }
  expiresAt: string
}

const route = useRoute()
const { locale, t } = useLocale()
const { refreshSession } = useAuthSession()
const toast = useToast()

const token = computed(() =>
  typeof route.query.token === 'string' ? route.query.token.trim() : '',
)

const checking = ref(true)
const invalidError = ref<string | null>(null)
const invite = ref<InvitePreview | null>(null)

const name = ref('')
const password = ref('')
const confirmPassword = ref('')
const submitting = ref(false)
const formError = ref<string | null>(null)

async function verifyToken() {
  checking.value = true
  invalidError.value = null
  invite.value = null

  if (!token.value) {
    invalidError.value = t('activate.invalidDesc')
    checking.value = false
    return
  }

  try {
    const res = await $fetch<InvitePreview>('/api/auth/activate', {
      query: { token: token.value },
    })
    invite.value = res
    name.value = res.user.name
  } catch (err) {
    invalidError.value = formatApiError(err, locale.value)
  } finally {
    checking.value = false
  }
}

onMounted(verifyToken)

async function submitActivation() {
  formError.value = null
  if (password.value.length < 8) {
    formError.value = t('accountPrefs.passwordTooShort')
    return
  }
  if (password.value !== confirmPassword.value) {
    formError.value = t('accountPrefs.passwordMismatch')
    return
  }

  submitting.value = true
  try {
    await $fetch('/api/auth/activate', {
      method: 'POST',
      body: {
        token: token.value,
        password: password.value,
        name: name.value.trim() || undefined,
      },
    })
    await refreshSession()
    toast.add({ color: 'success', title: t('activate.success') })
    await navigateTo('/')
  } catch (err) {
    formError.value = formatApiError(err, locale.value)
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <div class="mx-auto flex w-full max-w-2xl flex-1 items-center px-4 py-6 sm:px-6">
    <div class="lum-card w-full overflow-hidden rounded-3xl shadow-xl">
      <div class="sidebar-surface flex items-center justify-between gap-4 px-7 py-6 text-white">
        <div class="flex items-center gap-3">
          <LuminoviaLogo size="lg" />
          <div>
            <div class="text-[11px] font-semibold tracking-wider text-white/70 uppercase">
              {{ t('activate.eyebrow') }}
            </div>
            <h1 class="font-display text-xl font-bold tracking-tight">
              {{ t('activate.title') }}
            </h1>
          </div>
        </div>
        <UBadge
          v-if="invite"
          color="neutral"
          variant="subtle"
          class="rounded-full bg-white/15 text-white"
        >
          {{ t(`roles.${invite.user.role}`) }}
        </UBadge>
      </div>

      <div class="space-y-5 bg-[var(--lum-surface)] p-7 sm:p-8">
        <div v-if="checking" class="space-y-3 py-4">
          <div class="shimmer-bar h-5 w-2/3 rounded-full" />
          <div class="shimmer-bar h-11 rounded-2xl" />
          <div class="shimmer-bar h-11 rounded-2xl" />
        </div>

        <div v-else-if="invalidError || !invite" class="space-y-4">
          <UAlert
            color="error"
            variant="subtle"
            icon="i-lucide-link-2-off"
            :title="t('activate.invalidTitle')"
            :description="invalidError ?? t('activate.invalidDesc')"
          />
          <div class="flex justify-end">
            <UButton to="/login" color="primary" icon="i-lucide-arrow-left" class="rounded-full">
              {{ t('activate.backToLogin') }}
            </UButton>
          </div>
        </div>

        <template v-else>
          <div class="space-y-1">
            <p class="text-sm text-[var(--lum-muted)]">{{ t('activate.subtitle') }}</p>
            <div class="font-mono-num text-xs font-semibold text-[var(--lum-primary)]">
              {{ invite.user.email }}
            </div>
          </div>

          <UAlert
            v-if="formError"
            color="error"
            variant="subtle"
            icon="i-lucide-alert-triangle"
            :title="formError"
          />

          <form class="space-y-4" @submit.prevent="submitActivation">
            <UFormField :label="t('common.name')" required>
              <UInput
                v-model="name"
                icon="i-lucide-user"
                autocomplete="name"
                required
                minlength="2"
                class="w-full"
              />
            </UFormField>

            <UFormField :label="t('accountPrefs.newPassword')" required>
              <UInput
                v-model="password"
                type="password"
                icon="i-lucide-lock"
                autocomplete="new-password"
                minlength="8"
                placeholder="••••••••"
                required
                class="w-full"
              />
            </UFormField>

            <UFormField :label="t('accountPrefs.confirmPassword')" required>
              <UInput
                v-model="confirmPassword"
                type="password"
                icon="i-lucide-shield-check"
                autocomplete="new-password"
                minlength="8"
                placeholder="••••••••"
                required
                class="w-full"
              />
            </UFormField>

            <div class="flex flex-wrap items-center justify-between gap-3 pt-1">
              <NuxtLink
                to="/login"
                class="text-xs font-semibold text-[var(--lum-muted)] hover:text-[var(--lum-fg)]"
              >
                {{ t('activate.backToLogin') }}
              </NuxtLink>
              <UButton
                type="submit"
                size="lg"
                class="btn-brand-gradient rounded-full px-6"
                :loading="submitting"
                icon="i-lucide-check-circle"
              >
                {{ t('activate.submit') }}
              </UButton>
            </div>
          </form>
        </template>
      </div>
    </div>
  </div>
</template>
