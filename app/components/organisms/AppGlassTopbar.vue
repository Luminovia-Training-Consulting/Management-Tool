<script setup lang="ts">
import type { AppLocale } from '#shared/i18n/messages'
import type { UserRole } from '#shared/schemas/common'

type NavRole = UserRole | 'manager'

interface RouteEntry {
  to: string
  labelKey: string
  groupKey: string
  icon: string
  roles?: NavRole[]
}

const ROUTES: RouteEntry[] = [
  {
    to: '/',
    labelKey: 'nav.dashboard',
    groupKey: 'nav.groupWork',
    icon: 'i-lucide-layout-dashboard',
  },
  {
    to: '/board',
    labelKey: 'nav.board',
    groupKey: 'nav.groupWork',
    icon: 'i-lucide-briefcase',
    roles: ['admin', 'manager', 'lecturer'],
  },
  {
    to: '/courses',
    labelKey: 'nav.courses',
    groupKey: 'nav.groupWork',
    icon: 'i-lucide-book-open',
  },
  {
    to: '/materials',
    labelKey: 'nav.materials',
    groupKey: 'nav.groupWork',
    icon: 'i-lucide-folder-open',
  },
  {
    to: '/calendar',
    labelKey: 'nav.calendar',
    groupKey: 'nav.groupWork',
    icon: 'i-lucide-calendar-days',
  },
  {
    to: '/directory',
    labelKey: 'nav.directory',
    groupKey: 'nav.groupWork',
    icon: 'i-lucide-users',
    roles: ['admin', 'manager', 'company'],
  },
  { to: '/finance', labelKey: 'nav.finance', groupKey: 'nav.groupAdmin', icon: 'i-lucide-wallet' },
  {
    to: '/import-export',
    labelKey: 'nav.importExport',
    groupKey: 'nav.groupAdmin',
    icon: 'i-lucide-arrow-left-right',
    roles: ['admin', 'manager', 'company'],
  },
  {
    to: '/support',
    labelKey: 'nav.support',
    groupKey: 'nav.groupAdmin',
    icon: 'i-lucide-life-buoy',
  },
  {
    to: '/logs',
    labelKey: 'nav.logs',
    groupKey: 'nav.groupAdmin',
    icon: 'i-lucide-scroll-text',
    roles: ['admin', 'manager'],
  },
  {
    to: '/settings',
    labelKey: 'nav.settings',
    groupKey: 'nav.groupAdmin',
    icon: 'i-lucide-settings',
    roles: ['admin'],
  },
  { to: '/profile', labelKey: 'nav.profile', groupKey: 'nav.groupAdmin', icon: 'i-lucide-user' },
]

const emit = defineEmits<{
  openMobileMenu: []
}>()

const route = useRoute()
const { locale, setLocale, t } = useLocale()
const { user, isAdmin, roleLabel, logout } = useAuthSession()
const { isInstalled, canInstall, promptInstall, triggerInstallOrGuide } = usePwaInstall()
const colorMode = useColorMode()

const paletteOpen = ref(false)
const profileMenuOpen = ref(false)
const query = ref('')
const activeIndex = ref(0)

const allowedRoutes = computed(() => {
  const role = user.value?.role as NavRole | undefined
  return ROUTES.filter((item) => {
    if (!item.roles) return true
    return role ? item.roles.includes(role) : false
  })
})

const currentRouteEntry = computed(
  () =>
    ROUTES.find(
      (item) => item.to !== '/' && (route.path === item.to || route.path.startsWith(`${item.to}/`)),
    ) ?? ROUTES[0],
)

const currentRouteTitle = computed(() =>
  currentRouteEntry.value ? t(currentRouteEntry.value.labelKey) : t('brand.name'),
)

const filteredRoutes = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return allowedRoutes.value
  return allowedRoutes.value.filter(
    (item) =>
      t(item.labelKey).toLowerCase().includes(q) ||
      t(item.groupKey).toLowerCase().includes(q) ||
      item.to.toLowerCase().includes(q),
  )
})

const themePreference = computed(() => colorMode.preference || 'light')

const themeOptions = computed(() => [
  { value: 'light', icon: 'i-lucide-sun', label: t('accountPrefs.themeLight') },
  { value: 'dark', icon: 'i-lucide-moon', label: t('accountPrefs.themeDark') },
  { value: 'system', icon: 'i-lucide-monitor', label: t('accountPrefs.themeSystem') },
])

const localeOptions: { value: AppLocale; label: string; aria: string }[] = [
  { value: 'de', label: 'DE', aria: 'Deutsch' },
  { value: 'en', label: 'EN', aria: 'English' },
]

const roleBadgeColor = computed<'primary' | 'secondary' | 'success' | 'info' | 'neutral'>(() => {
  switch (user.value?.role as NavRole | undefined) {
    case 'admin':
      return 'primary'
    case 'manager':
      return 'secondary'
    case 'lecturer':
      return 'success'
    case 'company':
      return 'info'
    default:
      return 'neutral'
  }
})

watch(query, () => {
  activeIndex.value = 0
})

watch(paletteOpen, (isOpen) => {
  if (!isOpen) {
    query.value = ''
    activeIndex.value = 0
  }
})

watch(
  () => route.path,
  () => {
    profileMenuOpen.value = false
  },
)

function chooseLocale(next: AppLocale) {
  setLocale(next)
}

function chooseTheme(next: string) {
  colorMode.preference = next
}

async function selectRoute(to: string) {
  paletteOpen.value = false
  await navigateTo(to)
}

function onSearchKeydown(event: KeyboardEvent) {
  if (event.isComposing) return
  const list = filteredRoutes.value
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    if (list.length > 0) {
      activeIndex.value = (activeIndex.value + 1) % list.length
    }
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    if (list.length > 0) {
      activeIndex.value = (activeIndex.value - 1 + list.length) % list.length
    }
  } else if (event.key === 'Enter') {
    const selected = list[activeIndex.value]
    if (selected) {
      event.preventDefault()
      selectRoute(selected.to)
    }
  }
}

function onGlobalKeydown(event: KeyboardEvent) {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    paletteOpen.value = !paletteOpen.value
  }
}

onMounted(() => {
  window.addEventListener('keydown', onGlobalKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onGlobalKeydown)
})
</script>

<template>
  <header
    class="lum-glass-topbar sticky top-3 z-20 mx-3 mt-3 flex h-14 shrink-0 items-center justify-between gap-2 rounded-2xl px-3 sm:mx-5 sm:px-4 lg:mx-3 lg:mt-3 lg:px-5"
  >
    <!-- Left: Mobile trigger & luminous breadcrumb -->
    <div class="flex min-w-0 items-center gap-2.5">
      <UButton
        color="neutral"
        variant="ghost"
        size="sm"
        icon="i-lucide-menu"
        class="rounded-xl hover:bg-[var(--lum-accent)]/60 lg:hidden"
        :aria-label="t('nav.openMenu')"
        @click="emit('openMobileMenu')"
      />

      <div class="flex min-w-0 items-center gap-2 text-sm">
        <span
          v-if="currentRouteEntry"
          class="lum-orb tone-blue hidden size-7 shrink-0 place-items-center rounded-lg sm:grid"
          aria-hidden="true"
        >
          <UIcon :name="currentRouteEntry.icon" class="size-3.5" />
        </span>
        <span class="hidden text-xs font-medium text-[var(--lum-muted)] md:inline">
          {{ t('brand.name') }}
        </span>
        <span class="hidden text-xs text-[var(--lum-muted)]/60 md:inline" aria-hidden="true">
          /
        </span>
        <span class="font-display truncate text-sm font-bold tracking-tight text-[var(--lum-fg)]">
          {{ currentRouteTitle }}
        </span>
      </div>
    </div>

    <!-- Right: Search Pill, Bell, PWA Install, Profile Glass Pill Popover -->
    <div class="flex shrink-0 items-center gap-1.5 sm:gap-2">
      <button
        type="button"
        :aria-label="t('common.search')"
        class="lum-glass-pill inline-flex h-9 cursor-pointer items-center gap-2 rounded-full px-3 text-[var(--lum-muted)] hover:text-[var(--lum-fg)] focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none"
        @click="paletteOpen = true"
      >
        <UIcon name="i-lucide-search" class="size-4 shrink-0" aria-hidden="true" />
        <span class="hidden text-xs font-medium md:inline">{{ t('common.search') }}</span>
        <UKbd class="font-mono-num hidden sm:inline-flex">⌘K</UKbd>
      </button>

      <NotificationBellSlideover v-if="user" />

      <UButton
        v-if="canInstall"
        color="primary"
        variant="soft"
        size="sm"
        icon="i-lucide-smartphone"
        class="hidden rounded-full sm:inline-flex"
        @click="promptInstall"
      >
        <span class="text-xs font-semibold">
          {{ locale === 'en' ? 'Install app' : 'App installieren' }}
        </span>
      </UButton>

      <!-- Clickable Profile Glass Pill opening Frosted Popover -->
      <UPopover
        v-if="user"
        v-model:open="profileMenuOpen"
        :content="{ align: 'end', sideOffset: 10 }"
        :ui="{
          content: 'lum-glass-popover z-[70] w-[min(19rem,calc(100vw-1.5rem))] rounded-2xl p-2',
        }"
      >
        <button
          type="button"
          data-testid="profile-menu-trigger"
          :aria-label="`${user.name} — ${roleLabel}`"
          :aria-expanded="profileMenuOpen"
          class="lum-glass-pill flex h-9 cursor-pointer items-center gap-2 rounded-full pr-2.5 pl-1 text-left focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none"
        >
          <ToneAvatarOrb :name="user.name" :avatar-file-id="user.avatarFileId ?? null" size="sm" />
          <div class="hidden min-w-0 md:block">
            <div class="max-w-32 truncate text-xs leading-tight font-semibold text-[var(--lum-fg)]">
              {{ user.name }}
            </div>
            <div class="max-w-32 truncate text-[10px] leading-tight text-[var(--lum-muted)]">
              {{ roleLabel }}
            </div>
          </div>
          <UIcon
            name="i-lucide-chevron-down"
            class="size-3.5 shrink-0 text-[var(--lum-muted)] transition-transform duration-150"
            :class="profileMenuOpen ? 'rotate-180 text-[var(--lum-fg)]' : ''"
            aria-hidden="true"
          />
        </button>

        <template #content="{ close }">
          <div class="space-y-2 text-[var(--lum-fg)]">
            <!-- User Header -->
            <div
              class="flex items-center gap-3 rounded-xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] p-2.5"
            >
              <ToneAvatarOrb
                :name="user.name"
                :avatar-file-id="user.avatarFileId ?? null"
                size="md"
              />
              <div class="min-w-0 flex-1">
                <div class="font-display truncate text-sm leading-tight font-bold">
                  {{ user.name }}
                </div>
                <div class="truncate text-[11px] text-[var(--lum-muted)]">
                  {{ user.email }}
                </div>
                <UBadge :color="roleBadgeColor" variant="subtle" size="xs" class="mt-1">
                  {{ roleLabel }}
                </UBadge>
              </div>
            </div>

            <!-- Language Segmented Toggle -->
            <div class="space-y-1.5 px-1 pt-0.5">
              <div
                class="flex items-center justify-between text-[11px] font-semibold tracking-wide text-[var(--lum-muted)] uppercase"
              >
                <span class="flex items-center gap-1.5">
                  <UIcon name="i-lucide-languages" class="size-3.5" aria-hidden="true" />
                  {{ t('accountPrefs.languageLabel') }}
                </span>
              </div>
              <div
                role="group"
                :aria-label="t('accountPrefs.languageLabel')"
                class="grid grid-cols-2 gap-1 rounded-xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] p-1"
              >
                <button
                  v-for="opt in localeOptions"
                  :key="opt.value"
                  type="button"
                  :aria-label="opt.aria"
                  :aria-pressed="locale === opt.value"
                  class="font-mono-num flex cursor-pointer items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition-all focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none"
                  :class="
                    locale === opt.value
                      ? 'bg-[var(--lum-surface)] text-[var(--lum-primary)] shadow-sm ring-1 ring-[var(--lum-hairline)] dark:bg-[var(--lum-elevated)]'
                      : 'text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
                  "
                  @click="chooseLocale(opt.value)"
                >
                  <span>{{ opt.label }}</span>
                  <span class="font-sans text-[11px] font-medium opacity-80">{{ opt.aria }}</span>
                </button>
              </div>
            </div>

            <!-- Theme Segmented Toggle -->
            <div class="space-y-1.5 px-1">
              <div
                class="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-[var(--lum-muted)] uppercase"
              >
                <UIcon name="i-lucide-palette" class="size-3.5" aria-hidden="true" />
                {{ t('accountPrefs.themeLabel') }}
              </div>
              <div
                role="group"
                :aria-label="t('accountPrefs.themeLabel')"
                class="grid grid-cols-3 gap-1 rounded-xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] p-1"
              >
                <button
                  v-for="opt in themeOptions"
                  :key="opt.value"
                  type="button"
                  :aria-pressed="themePreference === opt.value"
                  class="flex cursor-pointer flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-[11px] font-semibold transition-all focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none"
                  :class="
                    themePreference === opt.value
                      ? 'bg-[var(--lum-surface)] text-[var(--lum-primary)] shadow-sm ring-1 ring-[var(--lum-hairline)] dark:bg-[var(--lum-elevated)]'
                      : 'text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
                  "
                  @click="chooseTheme(opt.value)"
                >
                  <UIcon :name="opt.icon" class="size-3.5" aria-hidden="true" />
                  <span class="max-w-full truncate">{{ opt.label }}</span>
                </button>
              </div>
            </div>

            <hr aria-hidden="true" class="border-[var(--lum-hairline)]" />

            <!-- Quick Account Links -->
            <div class="space-y-0.5">
              <NuxtLink
                to="/profile"
                class="flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-medium text-[var(--lum-fg)] transition-colors hover:bg-[var(--lum-accent)]/60 focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none"
                @click="close"
              >
                <UIcon
                  name="i-lucide-user-circle"
                  class="size-4 text-[var(--lum-primary)]"
                  aria-hidden="true"
                />
                <span>{{ locale === 'en' ? 'My profile' : 'Mein Profil' }}</span>
                <UIcon
                  name="i-lucide-chevron-right"
                  class="ml-auto size-3.5 text-[var(--lum-muted)]"
                  aria-hidden="true"
                />
              </NuxtLink>

              <NuxtLink
                v-if="isAdmin"
                to="/settings"
                class="flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-medium text-[var(--lum-fg)] transition-colors hover:bg-[var(--lum-accent)]/60 focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none"
                @click="close"
              >
                <UIcon
                  name="i-lucide-settings"
                  class="size-4 text-[var(--lum-muted)]"
                  aria-hidden="true"
                />
                <span>{{ locale === 'en' ? 'System & SMTP' : 'System & SMTP' }}</span>
                <UIcon
                  name="i-lucide-chevron-right"
                  class="ml-auto size-3.5 text-[var(--lum-muted)]"
                  aria-hidden="true"
                />
              </NuxtLink>

              <button
                v-if="!isInstalled"
                type="button"
                class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-medium text-[var(--lum-fg)] transition-colors hover:bg-[var(--lum-accent)]/60 focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none"
                @click="
                  () => {
                    close()
                    triggerInstallOrGuide()
                  }
                "
              >
                <UIcon
                  name="i-lucide-smartphone"
                  class="size-4 text-[var(--lum-primary)]"
                  aria-hidden="true"
                />
                <span>{{ locale === 'en' ? 'Install app (PWA)' : 'App installieren (PWA)' }}</span>
                <UIcon
                  name="i-lucide-chevron-right"
                  class="ml-auto size-3.5 text-[var(--lum-muted)]"
                  aria-hidden="true"
                />
              </button>
            </div>

            <hr aria-hidden="true" class="border-[var(--lum-hairline)]" />

            <button
              type="button"
              class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-semibold text-[var(--lum-danger)] transition-colors hover:bg-rose-500/12 focus-visible:ring-2 focus-visible:ring-[var(--lum-danger)] focus-visible:outline-none"
              @click="
                () => {
                  close()
                  logout()
                }
              "
            >
              <UIcon name="i-lucide-log-out" class="size-4" aria-hidden="true" />
              <span>{{ t('common.logout') }}</span>
            </button>
          </div>
        </template>
      </UPopover>
    </div>
  </header>

  <UModal
    v-model:open="paletteOpen"
    :title="t('common.search')"
    :description="t('common.searchPlaceholder')"
    :ui="{ content: 'lum-glass-popover rounded-3xl' }"
  >
    <template #body>
      <div class="space-y-3">
        <UInput
          v-model="query"
          icon="i-lucide-search"
          :placeholder="t('common.searchPlaceholder')"
          autofocus
          class="w-full"
          @keydown="onSearchKeydown"
        />

        <ul
          v-if="filteredRoutes.length > 0"
          :aria-label="t('common.search')"
          class="lum-scrollbar max-h-72 space-y-1 overflow-y-auto"
        >
          <li v-for="(item, index) in filteredRoutes" :key="item.to">
            <button
              type="button"
              class="flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition-colors"
              :class="
                index === activeIndex
                  ? 'bg-[var(--lum-accent)] text-[var(--lum-fg)]'
                  : 'text-[var(--lum-fg)] hover:bg-[var(--lum-surface-muted)]/80'
              "
              :aria-current="route.path === item.to ? 'page' : undefined"
              @mouseenter="activeIndex = index"
              @click="selectRoute(item.to)"
            >
              <span class="flex min-w-0 items-center gap-2.5">
                <UIcon
                  :name="item.icon"
                  class="size-4 shrink-0 text-[var(--lum-primary)]"
                  aria-hidden="true"
                />
                <span class="truncate font-medium">{{ t(item.labelKey) }}</span>
              </span>
              <span class="flex shrink-0 items-center gap-2 text-xs text-[var(--lum-muted)]">
                <span class="hidden sm:inline">{{ t(item.groupKey) }}</span>
                <span class="font-mono-num opacity-75">{{ item.to }}</span>
                <UIcon name="i-lucide-chevron-right" class="size-3.5" aria-hidden="true" />
              </span>
            </button>
          </li>
        </ul>

        <p v-else class="py-6 text-center text-sm text-[var(--lum-muted)]">
          {{ t('common.noResults') }}
        </p>
      </div>
    </template>
  </UModal>
</template>
