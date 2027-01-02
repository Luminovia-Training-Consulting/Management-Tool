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
    role: 'admin' | 'manager' | 'lecturer' | 'senior_lecturer' | 'company'
  }
  expiresAt: string
}

const route = useRoute()
const { locale, t } = useLocale()
const { setSessionUser, refreshSession } = useAuthSession()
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
const showPassword = ref(false)
const showConfirmPassword = ref(false)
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
    const res = await $fetch<{ ok?: boolean; user?: Record<string, unknown> }>(
      '/api/auth/activate',
      {
        method: 'POST',
        body: {
          token: token.value,
          password: password.value,
          name: name.value.trim() || undefined,
        },
      },
    )
    if (res?.user) {
      setSessionUser(res.user)
    } else {
      await refreshSession()
    }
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
  <div class="w-full max-w-[440px]">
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
          {{ t('activate.eyebrow') }}
        </div>
      </div>
    </div>

    <!-- Crisp Activation Card -->
    <section
      class="relative w-full overflow-hidden rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] bg-[radial-gradient(14rem_10rem_at_98%_0%,rgba(29,78,216,0.065),transparent_72%)] p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_16px_40px_-20px_rgba(15,23,42,0.12)] sm:p-8 dark:bg-[radial-gradient(14rem_10rem_at_98%_0%,rgba(96,165,250,0.09),transparent_72%)] dark:shadow-[0_20px_48px_-20px_rgba(0,0,0,0.65)]"
    >
      <span
        aria-hidden="true"
        class="pointer-events-none absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-blue-600 via-sky-500 to-emerald-400 opacity-90"
      />
      <div class="relative mb-6 flex items-start justify-between gap-3">
        <div class="space-y-1">
          <h1
            class="font-display text-xl font-semibold tracking-tight text-[var(--lum-fg)] [text-wrap:balance] sm:text-2xl"
          >
            {{ t('activate.title') }}
          </h1>
          <p v-if="invite" class="text-sm text-[var(--lum-muted)] [text-wrap:pretty]">
            {{ t('activate.subtitle') }}
          </p>
        </div>
        <UBadge v-if="invite" color="neutral" variant="subtle" class="shrink-0 rounded-full">
          {{ t(`roles.${invite.user.role}`) }}
        </UBadge>
      </div>

      <div class="space-y-5">
        <div v-if="checking" class="space-y-3 py-2">
          <div class="shimmer-bar h-5 w-2/3 rounded-full" />
          <div class="shimmer-bar h-11 rounded-xl" />
          <div class="shimmer-bar h-11 rounded-xl" />
        </div>

        <div v-else-if="invalidError || !invite" class="space-y-4">
          <UAlert
            color="error"
            variant="subtle"
            icon="i-lucide-link-2-off"
            :title="t('activate.invalidTitle')"
            :description="invalidError ?? t('activate.invalidDesc')"
          />
          <UButton
            to="/login"
            block
            size="lg"
            color="primary"
            icon="i-lucide-arrow-left"
            class="min-h-11 rounded-xl"
          >
            {{ t('activate.backToLogin') }}
          </UButton>
        </div>

        <template v-else>
          <div
            class="font-mono-num rounded-xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] px-3.5 py-2.5 text-xs font-semibold text-[var(--lum-primary)]"
          >
            {{ invite.user.email }}
          </div>

          <UAlert
            v-if="formError"
            color="error"
            variant="subtle"
            icon="i-lucide-alert-triangle"
            :title="formError"
          />

          <form class="space-y-4" @submit.prevent="submitActivation">
            <UFormField :label="t('common.name')" name="name" required>
              <UInput
                id="name"
                v-model="name"
                name="name"
                size="lg"
                icon="i-lucide-user"
                autocomplete="name"
                enterkeyhint="next"
                required
                minlength="2"
                class="w-full"
              />
            </UFormField>

            <UFormField :label="t('accountPrefs.newPassword')" name="new-password" required>
              <UInput
                id="new-password"
                v-model="password"
                name="new-password"
                :type="showPassword ? 'text' : 'password'"
                size="lg"
                icon="i-lucide-lock"
                autocomplete="new-password"
                enterkeyhint="next"
                minlength="8"
                placeholder="••••••••"
                required
                class="w-full"
              >
                <template #trailing>
                  <UButton
                    type="button"
                    color="neutral"
                    variant="link"
                    size="sm"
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
                    data-testid="activate-toggle-password"
                    @click="showPassword = !showPassword"
                  />
                </template>
              </UInput>
            </UFormField>

            <UFormField :label="t('accountPrefs.confirmPassword')" name="confirm-password" required>
              <UInput
                id="confirm-password"
                v-model="confirmPassword"
                name="confirm-password"
                :type="showConfirmPassword ? 'text' : 'password'"
                size="lg"
                icon="i-lucide-shield-check"
                autocomplete="new-password"
                enterkeyhint="done"
                minlength="8"
                placeholder="••••••••"
                required
                class="w-full"
              >
                <template #trailing>
                  <UButton
                    type="button"
                    color="neutral"
                    variant="link"
                    size="sm"
                    :icon="showConfirmPassword ? 'i-lucide-eye-off' : 'i-lucide-eye'"
                    :aria-label="
                      showConfirmPassword
                        ? locale === 'en'
                          ? 'Hide password'
                          : 'Passwort verbergen'
                        : locale === 'en'
                          ? 'Show password'
                          : 'Passwort anzeigen'
                    "
                    :aria-pressed="showConfirmPassword"
                    data-testid="activate-toggle-confirm-password"
                    @click="showConfirmPassword = !showConfirmPassword"
                  />
                </template>
              </UInput>
            </UFormField>

            <UButton
              type="submit"
              block
              size="lg"
              class="btn-brand-gradient mt-1 min-h-11 rounded-xl font-semibold"
              :loading="submitting"
            >
              {{ t('activate.submit') }}
            </UButton>
          </form>
        </template>
      </div>
    </section>

    <div v-if="invite && !checking" class="mt-5 text-center">
      <NuxtLink
        to="/login"
        class="text-xs font-medium text-[var(--lum-muted)] hover:text-[var(--lum-fg)]"
      >
        {{ t('activate.backToLogin') }}
      </NuxtLink>
    </div>
  </div>
</template>
