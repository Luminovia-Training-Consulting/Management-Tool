<script setup lang="ts">
import LuminoviaLogo from '~/components/molecules/LuminoviaLogo.vue'
import type { UserRole } from '#shared/schemas/common'

type NavRole = UserRole | 'manager'

interface NavItem {
  to: string
  labelKey: string
  icon: string
  iconBg: string
  roles?: NavRole[]
}

interface NavGroup {
  labelKey: string
  items: NavItem[]
}

const NAV_GROUPS: NavGroup[] = [
  {
    labelKey: 'nav.groupWork',
    items: [
      {
        to: '/',
        labelKey: 'nav.dashboard',
        icon: 'i-lucide-layout-dashboard',
        iconBg: 'bg-blue-400/20 text-blue-200 ring-1 ring-blue-300/20',
      },
      {
        to: '/board',
        labelKey: 'nav.board',
        icon: 'i-lucide-briefcase',
        iconBg: 'bg-emerald-400/20 text-emerald-200 ring-1 ring-emerald-300/20',
        roles: ['admin', 'manager', 'lecturer'],
      },
      {
        to: '/courses',
        labelKey: 'nav.courses',
        icon: 'i-lucide-book-open',
        iconBg: 'bg-sky-400/20 text-sky-200 ring-1 ring-sky-300/20',
      },
      {
        to: '/materials',
        labelKey: 'nav.materials',
        icon: 'i-lucide-folder-open',
        iconBg: 'bg-cyan-400/20 text-cyan-200 ring-1 ring-cyan-300/20',
      },
      {
        to: '/calendar',
        labelKey: 'nav.calendar',
        icon: 'i-lucide-calendar-days',
        iconBg: 'bg-indigo-400/20 text-indigo-200 ring-1 ring-indigo-300/20',
      },
      {
        to: '/directory',
        labelKey: 'nav.directory',
        icon: 'i-lucide-users',
        iconBg: 'bg-violet-400/20 text-violet-200 ring-1 ring-violet-300/20',
        roles: ['admin', 'manager', 'company'],
      },
    ],
  },
  {
    labelKey: 'nav.groupAdmin',
    items: [
      {
        to: '/finance',
        labelKey: 'nav.finance',
        icon: 'i-lucide-wallet',
        iconBg: 'bg-amber-400/20 text-amber-200 ring-1 ring-amber-300/20',
      },
      {
        to: '/import-export',
        labelKey: 'nav.importExport',
        icon: 'i-lucide-arrow-left-right',
        iconBg: 'bg-orange-400/20 text-orange-200 ring-1 ring-orange-300/20',
        roles: ['admin', 'manager', 'company'],
      },
      {
        to: '/support',
        labelKey: 'nav.support',
        icon: 'i-lucide-life-buoy',
        iconBg: 'bg-teal-400/20 text-teal-200 ring-1 ring-teal-300/20',
      },
      {
        to: '/logs',
        labelKey: 'nav.logs',
        icon: 'i-lucide-scroll-text',
        iconBg: 'bg-rose-400/20 text-rose-200 ring-1 ring-rose-300/20',
        roles: ['admin', 'manager'],
      },
      {
        to: '/settings',
        labelKey: 'nav.settings',
        icon: 'i-lucide-settings',
        iconBg: 'bg-sky-400/20 text-sky-200 ring-1 ring-sky-300/20',
        roles: ['admin'],
      },
      {
        to: '/profile',
        labelKey: 'nav.profile',
        icon: 'i-lucide-user',
        iconBg: 'bg-slate-300/20 text-slate-100 ring-1 ring-white/20',
      },
    ],
  },
]

const STORAGE_KEY = 'lum_sidebar_collapsed'

const mobileOpen = defineModel<boolean>('mobileOpen', { default: false })

const route = useRoute()
const { t } = useLocale()
const { user, isCompany, roleLabel } = useAuthSession()

const collapsed = ref(false)

const visibleGroups = computed(() => {
  const role = user.value?.role as NavRole | undefined
  return NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => {
      if (!item.roles) return true
      return role ? item.roles.includes(role) : false
    }),
  })).filter((group) => group.items.length > 0)
})

const mobilePrimaryItems = computed<NavItem[]>(() => {
  const targets = isCompany.value
    ? ['/', '/courses', '/calendar', '/finance']
    : ['/', '/board', '/courses', '/calendar']
  const all = visibleGroups.value.flatMap((group) => group.items)
  return targets
    .map((target) => all.find((item) => item.to === target))
    .filter((item): item is NavItem => Boolean(item))
})

function isActive(to: string): boolean {
  if (to === '/') return route.path === '/'
  return route.path === to || route.path.startsWith(`${to}/`)
}

function toggleCollapsed() {
  collapsed.value = !collapsed.value
  try {
    localStorage.setItem(STORAGE_KEY, collapsed.value ? '1' : '0')
  } catch {
    // Ignore storage errors in restricted browsing contexts.
  }
}

function onKeydown(event: KeyboardEvent) {
  if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'b') return
  const target = event.target as HTMLElement | null
  if (
    target &&
    (target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' ||
      target.isContentEditable)
  ) {
    return
  }
  event.preventDefault()
  toggleCollapsed()
}

watch(
  () => route.path,
  () => {
    mobileOpen.value = false
  },
)

onMounted(() => {
  try {
    collapsed.value = localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    collapsed.value = false
  }
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <!-- Desktop Floating 2027 Midnight Glass Rail -->
  <aside
    :aria-label="t('brand.name')"
    class="sidebar-surface sticky top-3 hidden h-[calc(100dvh-1.5rem)] shrink-0 flex-col overflow-hidden rounded-[1.75rem] border border-white/14 text-white backdrop-blur-2xl transition-[width] duration-200 lg:my-3 lg:ml-3 lg:flex"
    :class="collapsed ? 'w-[4.75rem]' : 'w-64'"
  >
    <!-- Soft layered internal aurora refraction orbs -->
    <div
      aria-hidden="true"
      class="pointer-events-none absolute -top-16 -left-16 size-48 rounded-full bg-blue-500/24 blur-3xl"
    />
    <div
      aria-hidden="true"
      class="pointer-events-none absolute right-0 -bottom-20 size-52 rounded-full bg-indigo-500/22 blur-3xl"
    />
    <div
      aria-hidden="true"
      class="pointer-events-none absolute -bottom-12 -left-12 size-40 rounded-full bg-teal-400/18 blur-3xl"
    />

    <!-- Brand Header -->
    <div
      class="relative z-10 flex h-14 shrink-0 items-center border-b border-white/10"
      :class="collapsed ? 'justify-center px-2' : 'gap-2.5 px-3.5'"
    >
      <NuxtLink
        to="/"
        class="flex min-w-0 items-center gap-2.5 rounded-xl focus-visible:ring-2 focus-visible:ring-white/75 focus-visible:outline-none"
        :class="collapsed ? '' : 'flex-1'"
      >
        <LuminoviaLogo size="sm" />
        <div v-if="!collapsed" class="min-w-0 flex-1">
          <div class="font-display truncate text-sm leading-tight font-bold tracking-tight">
            {{ t('brand.name') }}
          </div>
          <div class="truncate text-[10px] font-medium tracking-wide text-white/65">
            {{ t('brand.subtitle') }}
          </div>
        </div>
      </NuxtLink>

      <button
        v-if="!collapsed"
        type="button"
        :title="t('nav.collapseSidebar')"
        :aria-label="t('nav.collapseSidebar')"
        :aria-expanded="!collapsed"
        class="grid size-7 shrink-0 cursor-pointer place-items-center rounded-lg border border-white/10 bg-white/6 text-white/75 transition-colors hover:bg-white/14 hover:text-white focus-visible:ring-2 focus-visible:ring-white/75 focus-visible:outline-none"
        @click="toggleCollapsed"
      >
        <UIcon name="i-lucide-panel-left-close" class="size-3.5" aria-hidden="true" />
      </button>
    </div>

    <!-- Collapsed Toggle -->
    <div v-if="collapsed" class="relative z-10 flex justify-center border-b border-white/10 py-2">
      <button
        type="button"
        :title="t('nav.collapseSidebar')"
        :aria-label="t('nav.collapseSidebar')"
        :aria-expanded="!collapsed"
        class="grid size-7 cursor-pointer place-items-center rounded-lg border border-white/10 bg-white/6 text-white/75 transition-colors hover:bg-white/14 hover:text-white focus-visible:ring-2 focus-visible:ring-white/75 focus-visible:outline-none"
        @click="toggleCollapsed"
      >
        <UIcon name="i-lucide-panel-left-open" class="size-3.5" aria-hidden="true" />
      </button>
    </div>

    <!-- Compact Scrollable Navigation (fits 900px+ without scrollbar) -->
    <nav class="lum-scrollbar-dark relative z-10 flex-1 space-y-3.5 overflow-y-auto px-2.5 py-2.5">
      <div v-for="group in visibleGroups" :key="group.labelKey">
        <div
          v-if="!collapsed"
          class="mb-1.5 px-2.5 text-[10px] font-semibold tracking-[0.12em] text-white/60 uppercase"
        >
          {{ t(group.labelKey) }}
        </div>
        <ul class="space-y-0.5">
          <li v-for="item in group.items" :key="item.to">
            <NuxtLink
              :to="item.to"
              :title="collapsed ? t(item.labelKey) : undefined"
              :aria-label="collapsed ? t(item.labelKey) : undefined"
              :aria-current="isActive(item.to) ? 'page' : undefined"
              class="group relative flex items-center rounded-xl text-[13px] font-medium transition-all duration-150 focus-visible:ring-2 focus-visible:ring-white/75 focus-visible:outline-none"
              :class="[
                collapsed ? 'justify-center p-1.5' : 'gap-2.5 px-2.5 py-1.5',
                isActive(item.to)
                  ? 'lum-glass-nav-active text-white'
                  : 'border border-transparent text-white/82 hover:translate-x-0.5 hover:border-white/10 hover:bg-white/8 hover:text-white',
              ]"
            >
              <!-- Glowing left indicator pill -->
              <span
                v-if="isActive(item.to) && !collapsed"
                aria-hidden="true"
                class="absolute top-1/2 -left-1 h-4.5 w-[3px] -translate-y-1/2 rounded-full bg-sky-300 shadow-[0_0_10px_rgba(125,211,252,0.9)]"
              />
              <span
                class="grid size-7 shrink-0 place-items-center rounded-lg shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] transition-transform duration-150 group-hover:scale-105"
                :class="
                  isActive(item.to) ? 'bg-white/22 text-white ring-1 ring-white/30' : item.iconBg
                "
                aria-hidden="true"
              >
                <UIcon :name="item.icon" class="size-3.5" />
              </span>
              <span v-if="!collapsed" class="truncate">{{ t(item.labelKey) }}</span>
            </NuxtLink>
          </li>
        </ul>
      </div>
    </nav>

    <!-- Bottom Compact Profile Pill -->
    <div v-if="user" class="relative z-10 shrink-0 border-t border-white/10 p-2.5">
      <NuxtLink
        to="/profile"
        :title="collapsed ? user.name : undefined"
        :aria-label="collapsed ? user.name : undefined"
        class="flex items-center rounded-xl border border-white/12 bg-white/8 backdrop-blur-md transition-all hover:border-white/22 hover:bg-white/14 focus-visible:ring-2 focus-visible:ring-white/75 focus-visible:outline-none"
        :class="collapsed ? 'justify-center p-1.5' : 'gap-2.5 p-2'"
      >
        <ToneAvatarOrb :name="user.name" :avatar-file-id="user.avatarFileId ?? null" size="sm" />
        <template v-if="!collapsed">
          <div class="min-w-0 flex-1">
            <div class="truncate text-xs leading-tight font-semibold text-white">
              {{ user.name }}
            </div>
            <div class="truncate text-[10px] font-medium text-white/68">{{ roleLabel }}</div>
          </div>
          <UIcon
            name="i-lucide-chevron-right"
            class="size-3.5 shrink-0 text-white/60"
            aria-hidden="true"
          />
        </template>
      </NuxtLink>
    </div>
  </aside>

  <!-- Mobile Slide-in Glass Drawer -->
  <USlideover
    v-model:open="mobileOpen"
    side="left"
    :title="t('brand.name')"
    :description="t('brand.subtitle')"
    :ui="{
      content: 'sidebar-surface w-72 max-w-[85vw] border-r border-white/14 p-0 text-white',
    }"
  >
    <template #content="{ close }">
      <div class="relative flex h-full flex-col overflow-hidden">
        <div
          aria-hidden="true"
          class="pointer-events-none absolute -top-16 -left-16 size-48 rounded-full bg-blue-500/24 blur-3xl"
        />
        <div
          aria-hidden="true"
          class="pointer-events-none absolute right-0 -bottom-20 size-52 rounded-full bg-indigo-500/22 blur-3xl"
        />

        <div
          class="relative z-10 flex h-14 shrink-0 items-center justify-between border-b border-white/10 px-4"
        >
          <NuxtLink to="/" class="flex min-w-0 items-center gap-2.5" @click="close">
            <LuminoviaLogo size="sm" />
            <div class="min-w-0">
              <div class="font-display truncate text-sm leading-tight font-bold tracking-tight">
                {{ t('brand.name') }}
              </div>
              <div class="truncate text-[10px] font-medium text-white/65">
                {{ t('brand.subtitle') }}
              </div>
            </div>
          </NuxtLink>

          <UButton
            color="neutral"
            variant="ghost"
            icon="i-lucide-x"
            class="text-white/80 hover:bg-white/12 hover:text-white"
            :aria-label="t('common.close')"
            @click="close"
          />
        </div>

        <nav class="lum-scrollbar-dark relative z-10 flex-1 space-y-4 overflow-y-auto px-3 py-3">
          <div v-for="group in visibleGroups" :key="group.labelKey">
            <div
              class="mb-1.5 px-2.5 text-[10px] font-semibold tracking-[0.12em] text-white/60 uppercase"
            >
              {{ t(group.labelKey) }}
            </div>
            <ul class="space-y-0.5">
              <li v-for="item in group.items" :key="item.to">
                <NuxtLink
                  :to="item.to"
                  :aria-current="isActive(item.to) ? 'page' : undefined"
                  class="relative flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm font-medium transition-all"
                  :class="
                    isActive(item.to)
                      ? 'lum-glass-nav-active text-white'
                      : 'border border-transparent text-white/82 hover:bg-white/8 hover:text-white'
                  "
                  @click="close"
                >
                  <span
                    v-if="isActive(item.to)"
                    aria-hidden="true"
                    class="absolute top-1/2 -left-1 h-5 w-[3px] -translate-y-1/2 rounded-full bg-sky-300 shadow-[0_0_10px_rgba(125,211,252,0.9)]"
                  />
                  <span
                    class="grid size-7 shrink-0 place-items-center rounded-lg shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]"
                    :class="
                      isActive(item.to)
                        ? 'bg-white/22 text-white ring-1 ring-white/30'
                        : item.iconBg
                    "
                    aria-hidden="true"
                  >
                    <UIcon :name="item.icon" class="size-4" />
                  </span>
                  <span class="truncate">{{ t(item.labelKey) }}</span>
                </NuxtLink>
              </li>
            </ul>
          </div>
        </nav>

        <div
          v-if="user"
          class="relative z-10 shrink-0 border-t border-white/10 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
        >
          <NuxtLink
            to="/profile"
            class="flex items-center gap-2.5 rounded-xl border border-white/12 bg-white/8 p-2 backdrop-blur-md transition-colors hover:bg-white/14"
            @click="close"
          >
            <ToneAvatarOrb
              :name="user.name"
              :avatar-file-id="user.avatarFileId ?? null"
              size="sm"
            />
            <div class="min-w-0 flex-1">
              <div class="truncate text-xs font-semibold text-white">{{ user.name }}</div>
              <div class="truncate text-[10px] text-white/68">{{ roleLabel }}</div>
            </div>
            <UIcon
              name="i-lucide-chevron-right"
              class="size-3.5 shrink-0 text-white/60"
              aria-hidden="true"
            />
          </NuxtLink>
        </div>
      </div>
    </template>
  </USlideover>

  <!-- Mobile Floating Glass Bottom Navigation Bar -->
  <nav
    :aria-label="t('brand.name')"
    class="lum-glass-topbar fixed right-2 bottom-2 left-2 z-20 grid grid-cols-5 rounded-2xl px-1 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:hidden"
  >
    <NuxtLink
      v-for="item in mobilePrimaryItems"
      :key="item.to"
      :to="item.to"
      :aria-current="isActive(item.to) ? 'page' : undefined"
      class="flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[10px] font-semibold transition-colors"
      :class="
        isActive(item.to)
          ? 'text-[var(--lum-primary)]'
          : 'text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
      "
    >
      <span
        class="grid h-7 w-10 place-items-center rounded-full transition-colors"
        :class="isActive(item.to) ? 'bg-[var(--lum-accent)]' : ''"
        aria-hidden="true"
      >
        <UIcon :name="item.icon" class="size-4" />
      </span>
      <span class="max-w-full truncate">{{ t(item.labelKey) }}</span>
    </NuxtLink>

    <button
      type="button"
      class="flex min-w-0 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[10px] font-semibold text-[var(--lum-muted)] transition-colors hover:text-[var(--lum-fg)]"
      :aria-label="t('nav.openMenu')"
      :aria-expanded="mobileOpen"
      @click="mobileOpen = true"
    >
      <span class="grid h-7 w-10 place-items-center rounded-full" aria-hidden="true">
        <UIcon name="i-lucide-more-horizontal" class="size-4" />
      </span>
      <span class="max-w-full truncate">{{ t('nav.more') }}</span>
    </button>
  </nav>
</template>
