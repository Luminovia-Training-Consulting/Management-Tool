<script setup lang="ts">
import LuminoviaLogo from '~/components/molecules/LuminoviaLogo.vue'

const { locale } = useLocale()
const { updateAvailable, liveVersion, applyingUpdate, applyUpdate } = useAppUpdate()
const {
  platform,
  isMobile,
  canInstall,
  showBanner,
  guideOpen,
  triggerInstallOrGuide,
  dismissBanner,
} = usePwaInstall()

const bannerSubtitle = computed(() => {
  if (canInstall.value) {
    return locale.value === 'en'
      ? 'Quick access from your home screen or desktop — like a native app.'
      : 'Schneller Zugriff vom Startbildschirm oder Desktop — wie eine native App.'
  }
  if (platform.value === 'ios') {
    return locale.value === 'en'
      ? 'In Safari tap Share and choose “Add to Home Screen”.'
      : 'In Safari auf Teilen tippen und „Zum Home-Bildschirm“ wählen.'
  }
  if (!isMobile.value && platform.value === 'chromium') {
    return locale.value === 'en'
      ? 'Click the install icon in the Chrome address bar or open the menu (⋮).'
      : 'Klicke rechts in der Chrome-Adressleiste auf das Installieren-Symbol oder nutze (⋮).'
  }
  return locale.value === 'en'
    ? 'Open the Chrome menu (⋮) and tap “Install app” or “Add to Home screen”.'
    : 'Im Chrome-Menü (⋮) „App installieren“ oder „Zum Startbildschirm“ wählen.'
})

const updateDismissed = ref(false)
watch(liveVersion, () => {
  updateDismissed.value = false
})

const installCtaLabel = computed(() => {
  if (canInstall.value) {
    return locale.value === 'en' ? 'Install' : 'Installieren'
  }
  return locale.value === 'en' ? 'How to' : 'Anleitung'
})
</script>

<template>
  <Transition
    enter-active-class="transition duration-200 ease-out"
    enter-from-class="-translate-y-2 opacity-0"
    enter-to-class="translate-y-0 opacity-100"
    leave-active-class="transition duration-150 ease-in"
    leave-from-class="translate-y-0 opacity-100"
    leave-to-class="-translate-y-2 opacity-0"
  >
    <aside
      v-if="updateAvailable && !updateDismissed"
      data-testid="pwa-update-banner"
      role="status"
      aria-live="polite"
      class="lum-glass-popover fixed top-18 right-3 left-3 z-[65] flex items-center gap-3 rounded-2xl border border-emerald-500/35 p-3 sm:static sm:mx-5 sm:mt-2.5 sm:w-auto sm:px-4 sm:py-2.5 lg:mx-3"
    >
      <ToneAvatarOrb icon="i-lucide-refresh-cw" tone="mint" size="sm" class="shrink-0" />

      <div class="min-w-0 flex-1">
        <div class="font-display truncate text-sm font-bold text-[var(--lum-fg)]">
          {{
            locale === 'en'
              ? `New version ${liveVersion ?? ''} available`
              : `Neue Version ${liveVersion ?? ''} verfügbar`
          }}
        </div>
        <p class="mt-0.5 line-clamp-2 text-xs leading-snug text-[var(--lum-muted)]">
          {{
            locale === 'en'
              ? 'Refresh to load the latest Luminovia CMS build and clear outdated caches.'
              : 'Aktualisiere, um den neuesten Stand von Luminovia CMS direkt zu laden.'
          }}
        </p>
      </div>

      <div class="flex shrink-0 items-center gap-1">
        <UButton
          data-testid="pwa-apply-update-btn"
          size="xs"
          color="success"
          class="shrink-0 rounded-full px-3 font-semibold"
          icon="i-lucide-refresh-cw"
          :loading="applyingUpdate"
          @click="applyUpdate()"
        >
          {{ locale === 'en' ? 'Update now' : 'Jetzt aktualisieren' }}
        </UButton>
        <UButton
          color="neutral"
          variant="ghost"
          size="xs"
          icon="i-lucide-x"
          class="rounded-full"
          :aria-label="locale === 'en' ? 'Dismiss update banner' : 'Hinweis ausblenden'"
          @click="updateDismissed = true"
        />
      </div>
    </aside>
  </Transition>

  <Transition
    enter-active-class="transition duration-200 ease-out"
    enter-from-class="translate-y-4 opacity-0"
    enter-to-class="translate-y-0 opacity-100"
    leave-active-class="transition duration-150 ease-in"
    leave-from-class="translate-y-0 opacity-100"
    leave-to-class="translate-y-3 opacity-0"
  >
    <aside
      v-if="showBanner"
      role="region"
      :aria-label="locale === 'en' ? 'Install app' : 'App installieren'"
      class="lum-glass-popover fixed right-3 bottom-22 left-3 z-40 flex items-center gap-3 rounded-2xl p-3 sm:static sm:mx-5 sm:mt-2.5 sm:w-auto sm:px-4 sm:py-2.5 lg:mx-3"
    >
      <LuminoviaLogo size="sm" class="shrink-0" />

      <div class="min-w-0 flex-1">
        <div class="font-display truncate text-sm font-bold text-[var(--lum-fg)]">
          {{ locale === 'en' ? 'Install Luminovia CMS' : 'Luminovia CMS als App installieren' }}
        </div>
        <p class="mt-0.5 line-clamp-2 text-xs leading-snug text-[var(--lum-muted)]">
          {{ bannerSubtitle }}
        </p>
      </div>

      <div class="flex shrink-0 items-center gap-1">
        <UButton
          size="xs"
          class="btn-brand-gradient rounded-full px-3"
          :icon="canInstall ? 'i-lucide-download' : 'i-lucide-smartphone'"
          @click="triggerInstallOrGuide"
        >
          {{ installCtaLabel }}
        </UButton>
        <UButton
          color="neutral"
          variant="ghost"
          size="xs"
          icon="i-lucide-x"
          class="rounded-full"
          :aria-label="locale === 'en' ? 'Close' : 'Schließen'"
          @click="dismissBanner"
        />
      </div>
    </aside>
  </Transition>

  <UModal
    v-model:open="guideOpen"
    :title="locale === 'en' ? 'Install Luminovia CMS' : 'Luminovia CMS als App installieren'"
    :description="
      locale === 'en'
        ? 'Use Luminovia CMS fullscreen from your home screen or desktop dock.'
        : 'Nutze Luminovia CMS im Vollbild direkt vom Startbildschirm oder Desktop-Dock.'
    "
    :ui="{ content: 'sm:max-w-lg' }"
  >
    <template #body>
      <div class="space-y-3">
        <div
          class="lum-card rounded-2xl p-4"
          :class="platform === 'chromium' && isMobile ? 'ring-2 ring-[var(--lum-primary)]/40' : ''"
        >
          <div class="flex items-center gap-2.5">
            <ToneAvatarOrb icon="i-lucide-smartphone" tone="blue" size="sm" />
            <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">Android / Chrome</h3>
          </div>
          <ol class="mt-2.5 list-inside list-decimal space-y-1 text-xs text-[var(--lum-muted)]">
            <li>
              {{
                locale === 'en'
                  ? 'Tap the menu icon (⋮) in the top right corner of Chrome.'
                  : 'Tippe oben rechts in Chrome auf das Menü-Symbol (⋮).'
              }}
            </li>
            <li>
              {{
                locale === 'en'
                  ? 'Choose “Install app” or “Add to Home screen” and confirm.'
                  : 'Wähle „App installieren“ oder „Zum Startbildschirm hinzufügen“ und bestätige.'
              }}
            </li>
          </ol>
        </div>

        <div
          class="lum-card rounded-2xl p-4"
          :class="platform === 'ios' ? 'ring-2 ring-[var(--lum-primary)]/40' : ''"
        >
          <div class="flex items-center gap-2.5">
            <ToneAvatarOrb icon="i-lucide-smartphone" tone="sky" size="sm" />
            <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
              iPhone / iPad (Safari)
            </h3>
          </div>
          <ol class="mt-2.5 list-inside list-decimal space-y-1 text-xs text-[var(--lum-muted)]">
            <li>
              {{
                locale === 'en'
                  ? 'Tap the Share button at the bottom of Safari.'
                  : 'Tippe unten in Safari auf das Teilen-Symbol.'
              }}
            </li>
            <li>
              {{
                locale === 'en'
                  ? 'Select “Add to Home Screen” and tap “Add”.'
                  : 'Wähle „Zum Home-Bildschirm“ und bestätige mit „Hinzufügen“.'
              }}
            </li>
          </ol>
        </div>

        <div
          class="lum-card rounded-2xl p-4"
          :class="platform === 'chromium' && !isMobile ? 'ring-2 ring-[var(--lum-primary)]/40' : ''"
        >
          <div class="flex items-center gap-2.5">
            <ToneAvatarOrb icon="i-lucide-monitor" tone="slate" size="sm" />
            <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
              Desktop (Chrome / Edge)
            </h3>
          </div>
          <ol class="mt-2.5 list-inside list-decimal space-y-1 text-xs text-[var(--lum-muted)]">
            <li>
              {{
                locale === 'en'
                  ? 'Click the install icon in the right side of the address bar.'
                  : 'Klicke rechts in der Adressleiste auf das Installieren-Symbol.'
              }}
            </li>
            <li>
              {{
                locale === 'en'
                  ? 'Confirm “Install” to launch Luminovia CMS in its own window.'
                  : 'Bestätige „Installieren“, um Luminovia CMS im eigenen App-Fenster zu starten.'
              }}
            </li>
          </ol>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <UButton color="neutral" variant="outline" class="rounded-full" @click="guideOpen = false">
          {{ locale === 'en' ? 'Close' : 'Schließen' }}
        </UButton>
        <UButton
          v-if="canInstall"
          class="btn-brand-gradient rounded-full"
          icon="i-lucide-download"
          @click="triggerInstallOrGuide"
        >
          {{ locale === 'en' ? 'Install now' : 'Jetzt installieren' }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>
