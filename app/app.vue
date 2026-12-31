<script setup lang="ts">
const { locale, setLocale } = useLocale()
const colorMode = useColorMode()

useHead(() => ({
  htmlAttrs: {
    lang: locale.value,
  },
}))

onMounted(async () => {
  try {
    const hasLocaleCookie = document.cookie.includes('lum_locale=')
    const hasColorPref = Boolean(localStorage.getItem('nuxt-color-mode'))
    if (hasLocaleCookie && hasColorPref) return
    const defaults = await $fetch<{
      defaultLocale?: 'de' | 'en'
      defaultColorMode?: 'light' | 'dark' | 'system'
    }>('/api/settings/defaults')
    if (!hasLocaleCookie) {
      setLocale(defaults?.defaultLocale === 'en' ? 'en' : 'de')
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
