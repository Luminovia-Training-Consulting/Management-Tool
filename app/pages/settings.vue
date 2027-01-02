<script setup lang="ts">
import { formatApiError } from '~/utils/error'

interface SystemSettingsDto {
  smtpHost: string
  smtpPort: number
  smtpSecure: boolean
  smtpUser: string
  smtpPassSet: boolean
  smtpFrom: string
  smtpConfigured: boolean
  defaultLocale: 'de' | 'en'
  defaultColorMode: 'light' | 'dark' | 'system'
  defaultOnboardingPassword: string
  defaultPlatformShareBps?: number
  updatedAt: string | null
}

const { locale, t } = useLocale()
const { user, isAdmin } = useAuthSession()
const toast = useToast()

const loading = ref(true)
const savingSmtp = ref(false)
const savingDefaults = ref(false)
const testingSmtp = ref(false)
const resetting = ref(false)

const smtpPassSet = ref(false)
const smtpConfigured = ref(false)
const updatedAt = ref<string | null>(null)
const clearSmtpPass = ref(false)
const showSmtpPass = ref(false)
const showOnboardingPass = ref(false)

const form = reactive({
  smtpHost: '',
  smtpPort: 587,
  smtpSecure: false,
  smtpUser: '',
  smtpPass: '',
  smtpFrom: 'noreply@luminovia.org',
  defaultLocale: 'de' as 'de' | 'en',
  defaultColorMode: 'system' as 'light' | 'dark' | 'system',
  defaultOnboardingPassword: '',
  defaultPlatformSharePercent: 50,
})

const testEmail = ref('')
const testFeedback = ref<{ ok: boolean; text: string } | null>(null)

const resetConfirmText = ref('')
const keepWiki = ref(true)
const keepSettings = ref(true)
const resetFeedback = ref<{ ok: boolean; text: string } | null>(null)

const localeItems = [
  { label: 'Deutsch (Standard)', value: 'de' },
  { label: 'English', value: 'en' },
]

const colorModeItems = computed(() => [
  { label: t('accountPrefs.themeSystem'), value: 'system' },
  { label: t('accountPrefs.themeLight'), value: 'light' },
  { label: t('accountPrefs.themeDark'), value: 'dark' },
])

const clampedSharePercent = computed(() => {
  const num = Number(form.defaultPlatformSharePercent)
  if (!Number.isFinite(num)) return 50
  return Math.min(100, Math.max(0, Math.round(num * 100) / 100))
})

function applyDto(dto: SystemSettingsDto) {
  form.smtpHost = dto.smtpHost ?? ''
  form.smtpPort = Number(dto.smtpPort) || 587
  form.smtpSecure = Boolean(dto.smtpSecure)
  form.smtpUser = dto.smtpUser ?? ''
  form.smtpPass = ''
  form.smtpFrom = dto.smtpFrom || 'noreply@luminovia.org'
  form.defaultLocale = dto.defaultLocale === 'en' ? 'en' : 'de'
  form.defaultColorMode =
    dto.defaultColorMode === 'light' || dto.defaultColorMode === 'dark'
      ? dto.defaultColorMode
      : 'system'
  form.defaultOnboardingPassword = dto.defaultOnboardingPassword ?? ''
  const rawBps =
    typeof dto.defaultPlatformShareBps === 'number' && Number.isFinite(dto.defaultPlatformShareBps)
      ? dto.defaultPlatformShareBps
      : 5000
  form.defaultPlatformSharePercent = Math.round((rawBps / 100) * 100) / 100
  smtpPassSet.value = Boolean(dto.smtpPassSet)
  smtpConfigured.value = Boolean(dto.smtpConfigured)
  updatedAt.value = dto.updatedAt ?? null
  clearSmtpPass.value = false
}

async function loadSettings() {
  if (!isAdmin.value) {
    loading.value = false
    return
  }
  loading.value = true
  try {
    const dto = await $fetch<SystemSettingsDto>('/api/admin/settings')
    applyDto(dto)
    if (!testEmail.value && user.value?.email) testEmail.value = user.value.email
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    loading.value = false
  }
}

onMounted(loadSettings)

watch(
  () => form.smtpPass,
  (val) => {
    if (val) clearSmtpPass.value = false
  },
)

async function saveSettings(section: 'smtp' | 'defaults') {
  if (section === 'smtp') savingSmtp.value = true
  else savingDefaults.value = true
  try {
    const body =
      section === 'smtp'
        ? {
            smtpHost: form.smtpHost.trim(),
            smtpPort: Number(form.smtpPort) || 587,
            smtpSecure: form.smtpSecure,
            smtpUser: form.smtpUser.trim(),
            ...(form.smtpPass ? { smtpPass: form.smtpPass } : {}),
            clearSmtpPass: form.smtpPass ? false : clearSmtpPass.value,
            smtpFrom: form.smtpFrom.trim() || 'noreply@luminovia.org',
          }
        : {
            defaultLocale: form.defaultLocale,
            defaultColorMode: form.defaultColorMode,
            defaultOnboardingPassword: form.defaultOnboardingPassword,
            defaultPlatformShareBps: Math.round(clampedSharePercent.value * 100),
          }
    const dto = await $fetch<SystemSettingsDto>('/api/admin/settings', {
      method: 'PUT',
      body,
    })
    applyDto(dto)
    toast.add({ color: 'success', title: t('settings.saved') })
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    savingSmtp.value = false
    savingDefaults.value = false
  }
}

async function sendTestEmail() {
  if (!testEmail.value.trim()) return
  testingSmtp.value = true
  testFeedback.value = null
  try {
    const res = await $fetch<{ ok: boolean; message?: string }>('/api/admin/settings/smtp-test', {
      method: 'POST',
      body: { to: testEmail.value.trim() },
    })
    const msg = res?.message || t('settings.testEmailSent')
    testFeedback.value = { ok: true, text: msg }
    toast.add({ color: 'success', title: msg })
  } catch (err) {
    const msg = formatApiError(err, locale.value)
    testFeedback.value = { ok: false, text: msg }
    toast.add({ color: 'error', title: msg })
  } finally {
    testingSmtp.value = false
  }
}

async function executeDatasetReset() {
  if (resetConfirmText.value.trim() !== 'RESET LUMINOVIA') return
  resetting.value = true
  resetFeedback.value = null
  try {
    const res = await $fetch<{ reset: boolean; deletedFiles: number }>('/api/admin/dataset/reset', {
      method: 'POST',
      body: {
        confirmation: resetConfirmText.value.trim(),
        keepWiki: keepWiki.value,
        keepSettings: keepSettings.value,
      },
    })
    const msg = t('settings.resetSuccess', { count: res.deletedFiles ?? 0 })
    resetFeedback.value = { ok: true, text: msg }
    resetConfirmText.value = ''
    toast.add({ color: 'success', title: msg })
    clearGlobalSearchCache()
    await loadSettings()
  } catch (err) {
    const msg = formatApiError(err, locale.value)
    resetFeedback.value = { ok: false, text: msg }
    toast.add({ color: 'error', title: msg })
  } finally {
    resetting.value = false
  }
}
</script>

<template>
  <div class="space-y-6">
    <PageHeroBanner
      :eyebrow="t('settings.eyebrow')"
      :title="t('settings.title')"
      :subtitle="t('settings.subtitle')"
      tone="sky"
    >
      <template v-if="isAdmin" #actions>
        <UBadge
          :color="smtpConfigured ? 'success' : 'warning'"
          variant="subtle"
          size="md"
          :icon="smtpConfigured ? 'i-lucide-mail-check' : 'i-lucide-mail-warning'"
          class="rounded-full"
        >
          {{
            smtpConfigured
              ? locale === 'en'
                ? 'SMTP configured'
                : 'SMTP aktiv'
              : locale === 'en'
                ? 'SMTP pending'
                : 'SMTP offen'
          }}
        </UBadge>
      </template>
    </PageHeroBanner>

    <UAlert
      v-if="!isAdmin"
      color="error"
      variant="subtle"
      icon="i-lucide-shield-alert"
      class="rounded-2xl"
      :title="locale === 'en' ? 'Admin access required' : 'Nur für Management (Admin) sichtbar'"
    />

    <div v-else-if="loading" class="grid grid-cols-1 gap-5">
      <div v-for="n in 3" :key="n" class="lum-card space-y-3 rounded-3xl p-6">
        <div class="shimmer-bar h-5 w-1/3 rounded-full" />
        <div class="shimmer-bar h-12 rounded-2xl" />
        <div class="shimmer-bar h-12 rounded-2xl" />
      </div>
    </div>

    <div v-else class="space-y-6">
      <!-- Card 1: SMTP & E-Mail-Server -->
      <section class="lum-card space-y-5 rounded-3xl p-6">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="flex items-start gap-3">
            <ToneAvatarOrb icon="i-lucide-mail" tone="blue" size="lg" />
            <div>
              <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">
                {{ t('settings.smtpTitle') }}
              </h2>
              <p class="text-xs text-[var(--lum-muted)]">{{ t('settings.smtpDesc') }}</p>
            </div>
          </div>
          <span v-if="updatedAt" class="font-mono-num text-xs text-[var(--lum-muted)]">
            {{ updatedAt.slice(0, 16).replace('T', ' ') }}
          </span>
        </div>

        <form class="space-y-4" @submit.prevent="saveSettings('smtp')">
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <UFormField label="SMTP Host" class="sm:col-span-2">
              <UInput
                v-model="form.smtpHost"
                placeholder="smtp.hostinger.com"
                icon="i-lucide-server"
                class="w-full"
              />
            </UFormField>
            <UFormField label="SMTP Port">
              <UInput
                v-model.number="form.smtpPort"
                type="number"
                min="1"
                max="65535"
                class="font-mono-num w-full"
              />
            </UFormField>
          </div>

          <div
            class="lum-subtile flex flex-wrap items-center justify-between gap-3 rounded-2xl p-3.5"
          >
            <UCheckbox
              v-model="form.smtpSecure"
              :label="locale === 'en' ? 'Direct TLS/SSL (Port 465)' : 'Direktes TLS/SSL (Port 465)'"
            />
            <span class="text-xs text-[var(--lum-muted)]">
              {{
                locale === 'en'
                  ? 'Enable for Port 465 (SMTPS). Leave unchecked for Port 587 (STARTTLS).'
                  : 'Aktiv für Port 465 (SMTPS). Für Port 587 (STARTTLS) deaktiviert lassen.'
              }}
            </span>
          </div>

          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <UFormField :label="locale === 'en' ? 'SMTP Username' : 'SMTP-Benutzername'">
              <UInput
                v-model="form.smtpUser"
                autocomplete="off"
                placeholder="noreply@luminovia.org"
                class="w-full"
              />
            </UFormField>
            <UFormField :label="locale === 'en' ? 'Sender address (From)' : 'Absender (From)'">
              <UInput
                v-model="form.smtpFrom"
                type="email"
                placeholder="noreply@luminovia.org"
                class="w-full"
              />
            </UFormField>
          </div>

          <div class="space-y-2">
            <div class="flex flex-wrap items-center gap-2">
              <label class="text-sm font-medium text-[var(--lum-fg)]" for="smtp-pass-input">
                {{ locale === 'en' ? 'SMTP Password' : 'SMTP-Passwort' }}
              </label>
              <UBadge
                v-if="smtpPassSet"
                color="success"
                variant="subtle"
                size="xs"
                class="rounded-full"
              >
                {{
                  locale === 'en'
                    ? 'Saved (leave blank to keep)'
                    : 'Gespeichert (leer lassen zum Behalten)'
                }}
              </UBadge>
            </div>
            <UInput
              id="smtp-pass-input"
              v-model="form.smtpPass"
              :type="showSmtpPass ? 'text' : 'password'"
              autocomplete="new-password"
              :placeholder="smtpPassSet ? '••••••••' : ''"
              class="w-full"
            >
              <template #trailing>
                <UButton
                  type="button"
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  :icon="showSmtpPass ? 'i-lucide-eye-off' : 'i-lucide-eye'"
                  :aria-label="
                    showSmtpPass
                      ? locale === 'en'
                        ? 'Hide password'
                        : 'Passwort verbergen'
                      : locale === 'en'
                        ? 'Show password'
                        : 'Passwort anzeigen'
                  "
                  @click="showSmtpPass = !showSmtpPass"
                />
              </template>
            </UInput>
            <UCheckbox
              v-if="smtpPassSet"
              v-model="clearSmtpPass"
              :label="locale === 'en' ? 'Remove saved password' : 'Passwort entfernen'"
            />
          </div>

          <div class="flex justify-end">
            <UButton
              type="submit"
              class="btn-brand-gradient rounded-full px-6"
              icon="i-lucide-save"
              :loading="savingSmtp"
            >
              {{ t('common.save') }}
            </UButton>
          </div>
        </form>

        <!-- Live SMTP Test -->
        <div class="space-y-3 border-t border-[var(--lum-hairline)] pt-5">
          <div class="text-sm font-bold text-[var(--lum-fg)]">
            {{ locale === 'en' ? 'Live Connection Test' : 'Live-Verbindungstest' }}
          </div>
          <div class="flex flex-col gap-2.5 sm:flex-row sm:items-end">
            <UFormField
              :label="locale === 'en' ? 'Recipient email' : 'Empfänger-E-Mail'"
              class="flex-1"
            >
              <UInput
                v-model="testEmail"
                type="email"
                icon="i-lucide-send"
                placeholder="admin@luminovia.org"
                class="w-full"
              />
            </UFormField>
            <UButton
              color="primary"
              variant="soft"
              icon="i-lucide-mail-check"
              class="rounded-full px-5"
              :disabled="!testEmail.trim()"
              :loading="testingSmtp"
              @click="sendTestEmail"
            >
              {{ t('settings.testEmailBtn') }}
            </UButton>
          </div>
          <UAlert
            v-if="testFeedback"
            :color="testFeedback.ok ? 'success' : 'error'"
            variant="subtle"
            :icon="testFeedback.ok ? 'i-lucide-check-circle' : 'i-lucide-alert-triangle'"
            :title="testFeedback.text"
          />
        </div>
      </section>

      <!-- Card 2: Design-System & Onboarding-Standards -->
      <section class="lum-card space-y-5 rounded-3xl p-6">
        <div class="flex items-start gap-3">
          <ToneAvatarOrb icon="i-lucide-palette" tone="lilac" size="lg" />
          <div>
            <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">
              {{ t('settings.defaultsTitle') }}
            </h2>
            <p class="text-xs text-[var(--lum-muted)]">{{ t('settings.defaultsDesc') }}</p>
          </div>
        </div>

        <form class="space-y-4" @submit.prevent="saveSettings('defaults')">
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <UFormField :label="t('accountPrefs.languageLabel')">
              <USelect
                v-model="form.defaultLocale"
                :items="localeItems"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <UFormField :label="t('accountPrefs.themeLabel')">
              <USelect
                v-model="form.defaultColorMode"
                :items="colorModeItems"
                value-key="value"
                class="w-full"
              />
            </UFormField>
          </div>

          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <UFormField
              :label="
                locale === 'en' ? 'Default platform share (%)' : 'Standard-Plattformanteil (%)'
              "
              :help="
                locale === 'en'
                  ? `Platform: ${clampedSharePercent}% · Default lecturer share: ${Math.round((100 - clampedSharePercent) * 100) / 100}%`
                  : `Plattform: ${clampedSharePercent}% · Standard-Dozentenanteil: ${Math.round((100 - clampedSharePercent) * 100) / 100}%`
              "
            >
              <UInput
                v-model.number="form.defaultPlatformSharePercent"
                type="number"
                min="0"
                max="100"
                step="0.5"
                icon="i-lucide-percent"
                class="font-mono-num w-full"
              />
            </UFormField>

            <UFormField
              :label="
                locale === 'en'
                  ? 'Default onboarding password (optional)'
                  : 'Standard-Onboarding-Passwort (optional)'
              "
            >
              <UInput
                v-model="form.defaultOnboardingPassword"
                :type="showOnboardingPass ? 'text' : 'password'"
                autocomplete="new-password"
                :placeholder="
                  locale === 'en'
                    ? 'Optional fallback for newly created accounts'
                    : 'Optionales Startpasswort für neue Accounts'
                "
                class="w-full"
              >
                <template #trailing>
                  <UButton
                    type="button"
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    :icon="showOnboardingPass ? 'i-lucide-eye-off' : 'i-lucide-eye'"
                    :aria-label="
                      showOnboardingPass
                        ? locale === 'en'
                          ? 'Hide password'
                          : 'Passwort verbergen'
                        : locale === 'en'
                          ? 'Show password'
                          : 'Passwort anzeigen'
                    "
                    @click="showOnboardingPass = !showOnboardingPass"
                  />
                </template>
              </UInput>
            </UFormField>
          </div>

          <div class="flex justify-end">
            <UButton
              type="submit"
              color="primary"
              icon="i-lucide-save"
              class="rounded-full px-6"
              :loading="savingDefaults"
            >
              {{ t('common.save') }}
            </UButton>
          </div>
        </form>
      </section>

      <!-- Card 3: Dataset Management & Plattform-Reset -->
      <section class="lum-card space-y-5 rounded-3xl p-6">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="flex items-start gap-3">
            <ToneAvatarOrb icon="i-lucide-database-backup" tone="pink" size="lg" />
            <div>
              <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">
                {{ t('settings.resetTitle') }}
              </h2>
              <p class="text-xs text-[var(--lum-muted)]">{{ t('settings.resetDesc') }}</p>
            </div>
          </div>
          <UButton
            to="/api/export/bundle"
            external
            color="neutral"
            variant="outline"
            icon="i-lucide-download"
            class="rounded-full bg-[var(--lum-surface)]"
          >
            {{ locale === 'en' ? 'Export JSON bundle' : 'JSON-Bundle exportieren' }}
          </UButton>
        </div>

        <div class="space-y-4 rounded-2xl border border-rose-500/30 bg-rose-500/6 p-5">
          <div class="flex items-start gap-2.5 text-sm text-rose-800 dark:text-rose-200">
            <UIcon
              name="i-lucide-alert-triangle"
              class="mt-0.5 size-4 shrink-0 text-rose-600 dark:text-rose-300"
              aria-hidden="true"
            />
            <span class="leading-relaxed">
              {{
                locale === 'en'
                  ? 'Danger Zone: Resets all courses, templates, companies, invoices, ratings, tickets, non-admin users, logs, and uploaded files.'
                  : 'Gefahrenzone: Löscht alle Kurse, Vorlagen, Unternehmen, Rechnungen, Bewertungen, Tickets, Nicht-Admin-Konten, Protokolle und hochgeladenen Dateien.'
              }}
            </span>
          </div>

          <div class="flex flex-wrap gap-5">
            <UCheckbox
              v-model="keepWiki"
              :label="locale === 'en' ? 'Keep default wiki' : 'Standard-Wiki behalten'"
            />
            <UCheckbox
              v-model="keepSettings"
              :label="
                locale === 'en'
                  ? 'Keep SMTP / system settings'
                  : 'SMTP-/Systemeinstellungen behalten'
              "
            />
          </div>

          <UFormField
            :label="
              locale === 'en'
                ? 'Type RESET LUMINOVIA to confirm'
                : 'Zur Bestätigung exakt RESET LUMINOVIA eingeben'
            "
          >
            <UInput
              v-model="resetConfirmText"
              placeholder="RESET LUMINOVIA"
              class="font-mono-num w-full sm:max-w-sm"
            />
          </UFormField>

          <UAlert
            v-if="resetFeedback"
            :color="resetFeedback.ok ? 'success' : 'error'"
            variant="subtle"
            :icon="resetFeedback.ok ? 'i-lucide-check-circle' : 'i-lucide-alert-triangle'"
            :title="resetFeedback.text"
          />

          <div class="flex justify-end">
            <UButton
              color="error"
              icon="i-lucide-trash-2"
              class="rounded-full px-6"
              :disabled="resetConfirmText.trim() !== 'RESET LUMINOVIA'"
              :loading="resetting"
              @click="executeDatasetReset"
            >
              {{ t('settings.resetBtn') }}
            </UButton>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
