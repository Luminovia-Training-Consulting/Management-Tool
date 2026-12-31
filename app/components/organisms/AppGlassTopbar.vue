<script setup lang="ts">
import type { UserRole } from '#shared/schemas/common'

interface RouteEntry {
  to: string
  labelKey: string
  groupKey: string
  icon: string
  roles?: UserRole[]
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
    roles: ['admin', 'lecturer'],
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
    roles: ['admin', 'company'],
  },
  { to: '/finance', labelKey: 'nav.finance', groupKey: 'nav.groupAdmin', icon: 'i-lucide-wallet' },
  {
    to: '/import-export',
    labelKey: 'nav.importExport',
    groupKey: 'nav.groupAdmin',
    icon: 'i-lucide-arrow-left-right',
    roles: ['admin', 'company'],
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
    roles: ['admin'],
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
const { locale, toggleLocale, t } = useLocale()
const { user, roleLabel, logout } = useAuthSession()
const { canInstall, promptInstall } = usePwaInstall()
const colorMode = useColorMode()

const paletteOpen = ref(false)
const query = ref('')
const activeIndex = ref(0)

const allowedRoutes = computed(() => {
  const role = user.value?.role
  return ROUTES.filter((item) => {
    if (!item.roles) return true
    return role ? item.roles.includes(role) : false
  })
})

const currentRouteTitle = computed(() => {
  const match =
    ROUTES.find(
      (item) => item.to !== '/' && (route.path === item.to || route.path.startsWith(`${item.to}/`)),
    ) ?? ROUTES[0]
  return match ? t(match.labelKey) : t('brand.name')
})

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

const colorModeAriaLabel = computed(() =>
  colorMode.value === 'dark' ? t('common.lightMode') : t('common.darkMode'),
)

const roleBadgeColor = computed<'primary' | 'success' | 'info' | 'neutral'>(() => {
  switch (user.value?.role) {
    case 'admin':
      return 'primary'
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
    class="sticky top-0 z-20 flex h-16 shrink-0 items-center justify-between gap-3 border-b border-[var(--lum-hairline)] bg-[var(--lum-surface)]/85 px-4 backdrop-blur-md sm:px-6 lg:px-8"
  >
    <div class="flex min-w-0 items-center gap-3">
      <UButton
        color="neutral"
        variant="soft"
        icon="i-lucide-menu"
        class="lg:hidden"
        :aria-label="t('nav.openMenu')"
        @click="emit('openMobileMenu')"
      />

      <div class="flex min-w-0 items-center gap-2 text-sm">
        <span class="hidden text-[var(--lum-muted)] sm:inline">{{ t('brand.name') }}</span>
        <span class="hidden text-[var(--lum-muted)] sm:inline" aria-hidden="true">/</span>
        <span class="font-display truncate font-semibold text-[var(--lum-fg)]">
          {{ currentRouteTitle }}
        </span>
      </div>
    </div>

    <div class="flex shrink-0 items-center gap-2 sm:gap-2.5">
      <UButton
        color="neutral"
        variant="outline"
        size="sm"
        icon="i-lucide-search"
        class="bg-[var(--lum-surface-muted)] text-[var(--lum-muted)] hover:bg-[var(--lum-accent)] hover:text-[var(--lum-fg)]"
        :aria-label="t('common.search')"
        @click="paletteOpen = true"
      >
        <span class="hidden text-xs font-medium md:inline">{{ t('common.search') }}</span>
        <UKbd class="font-mono-num hidden sm:inline-flex">⌘K</UKbd>
      </UButton>

      <UButton
        color="neutral"
        variant="outline"
        size="sm"
        icon="i-lucide-languages"
        :aria-label="
          locale === 'de' ? 'Switch language to English' : 'Sprache auf Deutsch wechseln'
        "
        @click="toggleLocale"
      >
        <span class="font-mono-num text-xs font-semibold">{{ locale.toUpperCase() }}</span>
      </UButton>

      <UColorModeButton
        color="neutral"
        variant="outline"
        size="sm"
        :aria-label="colorModeAriaLabel"
      />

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

      <div
        v-if="user"
        class="flex items-center gap-2.5 border-l border-[var(--lum-hairline)] pl-2 sm:pl-2.5"
      >
        <div class="hidden min-w-0 text-right md:block">
          <div class="max-w-36 truncate text-xs leading-tight font-semibold text-[var(--lum-fg)]">
            {{ user.name }}
          </div>
          <UBadge :color="roleBadgeColor" variant="subtle" size="xs" class="mt-0.5">
            {{ roleLabel }}
          </UBadge>
        </div>
        <NuxtLink
          to="/profile"
          :aria-label="t('nav.profile')"
          class="shrink-0 rounded-full focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none"
        >
          <ToneAvatarOrb :name="user.name" :avatar-file-id="user.avatarFileId ?? null" size="sm" />
        </NuxtLink>
      </div>

      <UButton
        color="neutral"
        variant="ghost"
        size="sm"
        icon="i-lucide-log-out"
        :title="t('common.logout')"
        :aria-label="t('common.logout')"
        @click="logout"
      />
    </div>
  </header>

  <UModal
    v-model:open="paletteOpen"
    :title="t('common.search')"
    :description="t('common.searchPlaceholder')"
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
          class="max-h-72 space-y-1 overflow-y-auto"
        >
          <li v-for="(item, index) in filteredRoutes" :key="item.to">
            <button
              type="button"
              class="flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition-colors"
              :class="
                index === activeIndex
                  ? 'bg-[var(--lum-accent)] text-[var(--lum-fg)]'
                  : 'text-[var(--lum-fg)] hover:bg-[var(--lum-surface-muted)]'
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
