<script setup lang="ts">
const { setLocale } = useLocale()
const colorMode = useColorMode()

onMounted(async () => {
  try {
    const hasLocaleCookie = document.cookie.includes('lum_locale=')
    const hasColorPref = Boolean(localStorage.getItem('nuxt-color-mode'))
    if (hasLocaleCookie && hasColorPref) return
    const defaults = await $fetch<{
      defaultLocale?: 'de' | 'en'
      defaultColorMode?: 'light' | 'dark' | 'system'
    }>('/api/settings/defaults')
    if (!hasLocaleCookie && defaults?.defaultLocale === 'en') {
      setLocale('en')
    }
    if (
      !hasColorPref &&
      (defaults?.defaultColorMode === 'dark' ||
        defaults?.defaultColorMode === 'light' ||
        defaults?.defaultColorMode === 'system')
    ) {
      colorMode.preference = defaults.defaultColorMode
    }
  } catch {
    // Keep built-in defaults if endpoint is unavailable.
  }
})
</script>

<template>
  <UApp>
    <NuxtLayout>
      <NuxtPage />
    </NuxtLayout>
  </UApp>
</template>
