<script setup lang="ts">
import LuminoviaLogo from '~/components/molecules/LuminoviaLogo.vue'
import type { UserRole } from '#shared/schemas/common'

interface NavItem {
  to: string
  labelKey: string
  icon: string
  iconBg: string
  roles?: UserRole[]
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
        iconBg: 'bg-blue-400/20 text-blue-300',
      },
      {
        to: '/board',
        labelKey: 'nav.board',
        icon: 'i-lucide-briefcase',
        iconBg: 'bg-emerald-400/20 text-emerald-300',
        roles: ['admin', 'lecturer'],
      },
      {
        to: '/courses',
        labelKey: 'nav.courses',
        icon: 'i-lucide-book-open',
        iconBg: 'bg-sky-400/20 text-sky-300',
      },
      {
        to: '/materials',
        labelKey: 'nav.materials',
        icon: 'i-lucide-folder-open',
        iconBg: 'bg-cyan-400/20 text-cyan-300',
      },
      {
        to: '/calendar',
        labelKey: 'nav.calendar',
        icon: 'i-lucide-calendar-days',
        iconBg: 'bg-indigo-400/20 text-indigo-300',
      },
      {
        to: '/directory',
        labelKey: 'nav.directory',
        icon: 'i-lucide-users',
        iconBg: 'bg-violet-400/20 text-violet-300',
        roles: ['admin', 'company'],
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
        iconBg: 'bg-amber-400/20 text-amber-300',
      },
      {
        to: '/import-export',
        labelKey: 'nav.importExport',
        icon: 'i-lucide-arrow-left-right',
        iconBg: 'bg-orange-400/20 text-orange-300',
        roles: ['admin', 'company'],
      },
      {
        to: '/support',
        labelKey: 'nav.support',
        icon: 'i-lucide-life-buoy',
        iconBg: 'bg-teal-400/20 text-teal-300',
      },
      {
        to: '/logs',
        labelKey: 'nav.logs',
        icon: 'i-lucide-scroll-text',
        iconBg: 'bg-rose-400/20 text-rose-300',
        roles: ['admin'],
      },
      {
        to: '/settings',
        labelKey: 'nav.settings',
        icon: 'i-lucide-settings',
        iconBg: 'bg-sky-500/20 text-sky-300',
        roles: ['admin'],
      },
      {
        to: '/profile',
        labelKey: 'nav.profile',
        icon: 'i-lucide-user',
        iconBg: 'bg-slate-400/20 text-slate-200',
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
  const role = user.value?.role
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
  <!-- Desktop Signature Navy Rail -->
  <aside
    :aria-label="t('brand.name')"
    class="sidebar-surface sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-white/10 text-white transition-[width] duration-200 lg:flex"
    :class="collapsed ? 'w-20' : 'w-68'"
  >
    <div
      class="flex h-16 shrink-0 items-center border-b border-white/10"
      :class="collapsed ? 'justify-center px-2' : 'gap-3 px-4'"
    >
      <NuxtLink
        to="/"
        class="flex min-w-0 items-center gap-3 rounded-xl focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:outline-none"
        :class="collapsed ? '' : 'flex-1'"
      >
        <LuminoviaLogo size="md" />
        <div v-if="!collapsed" class="min-w-0 flex-1">
          <div class="font-display truncate text-base leading-tight font-bold tracking-tight">
            {{ t('brand.name') }}
          </div>
          <div class="truncate text-[11px] font-medium text-white/65">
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
        class="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-white/70 transition-colors hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:outline-none"
        @click="toggleCollapsed"
      >
        <UIcon name="i-lucide-panel-left-close" class="size-4" aria-hidden="true" />
      </button>
    </div>

    <div v-if="collapsed" class="flex justify-center border-b border-white/10 py-2">
      <button
        type="button"
        :title="t('nav.collapseSidebar')"
        :aria-label="t('nav.collapseSidebar')"
        :aria-expanded="!collapsed"
        class="grid size-8 cursor-pointer place-items-center rounded-lg text-white/70 transition-colors hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:outline-none"
        @click="toggleCollapsed"
      >
        <UIcon name="i-lucide-panel-left-open" class="size-4" aria-hidden="true" />
      </button>
    </div>

    <nav class="flex-1 space-y-5 overflow-y-auto px-3 py-4">
      <div v-for="group in visibleGroups" :key="group.labelKey">
        <div
          v-if="!collapsed"
          class="mb-2 px-2.5 text-[11px] font-semibold tracking-wider text-white/50 uppercase"
        >
          {{ t(group.labelKey) }}
        </div>
        <ul class="space-y-1">
          <li v-for="item in group.items" :key="item.to">
            <NuxtLink
              :to="item.to"
              :title="collapsed ? t(item.labelKey) : undefined"
              :aria-label="collapsed ? t(item.labelKey) : undefined"
              :aria-current="isActive(item.to) ? 'page' : undefined"
              class="flex items-center rounded-xl text-sm font-medium transition-all focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:outline-none"
              :class="[
                collapsed ? 'justify-center p-2' : 'gap-2.5 px-2.5 py-2.5',
                isActive(item.to)
                  ? 'btn-brand-gradient text-white'
                  : 'text-white/85 hover:bg-white/10 hover:text-white',
              ]"
            >
              <span
                class="grid size-7 shrink-0 place-items-center rounded-lg"
                :class="isActive(item.to) ? 'bg-white/20 text-white' : item.iconBg"
                aria-hidden="true"
              >
                <UIcon :name="item.icon" class="size-4" />
              </span>
              <span v-if="!collapsed" class="truncate">{{ t(item.labelKey) }}</span>
            </NuxtLink>
          </li>
        </ul>
      </div>
    </nav>

    <div v-if="!collapsed && user" class="shrink-0 border-t border-white/10 p-3 pb-14">
      <NuxtLink
        to="/profile"
        class="flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/8 p-2.5 backdrop-blur-sm transition-colors hover:bg-white/14 focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:outline-none"
      >
        <ToneAvatarOrb :name="user.name" :avatar-file-id="user.avatarFileId ?? null" size="sm" />
        <div class="min-w-0 flex-1">
          <div class="truncate text-xs font-semibold text-white">{{ user.name }}</div>
          <div class="truncate text-[11px] text-white/65">{{ roleLabel }}</div>
        </div>
        <UIcon
          name="i-lucide-chevron-right"
          class="size-3.5 shrink-0 text-white/55"
          aria-hidden="true"
        />
      </NuxtLink>
    </div>
  </aside>

  <!-- Mobile Slide-in Drawer -->
  <USlideover
    v-model:open="mobileOpen"
    side="left"
    :title="t('brand.name')"
    :description="t('brand.subtitle')"
    :ui="{
      content: 'sidebar-surface w-72 max-w-[85vw] border-r border-white/10 p-0 text-white',
    }"
  >
    <template #content="{ close }">
      <div class="flex h-full flex-col">
        <div class="flex h-16 shrink-0 items-center justify-between border-b border-white/10 px-4">
          <NuxtLink to="/" class="flex min-w-0 items-center gap-3" @click="close">
            <LuminoviaLogo size="md" />
            <div class="min-w-0">
              <div class="font-display truncate text-base leading-tight font-bold tracking-tight">
                {{ t('brand.name') }}
              </div>
              <div class="truncate text-[11px] font-medium text-white/65">
                {{ t('brand.subtitle') }}
              </div>
            </div>
          </NuxtLink>

          <UButton
            color="neutral"
            variant="ghost"
            icon="i-lucide-x"
            class="text-white/80 hover:bg-white/10 hover:text-white"
            :aria-label="t('common.close')"
            @click="close"
          />
        </div>

        <nav class="flex-1 space-y-5 overflow-y-auto px-3 py-4">
          <div v-for="group in visibleGroups" :key="group.labelKey">
            <div
              class="mb-2 px-2.5 text-[11px] font-semibold tracking-wider text-white/50 uppercase"
            >
              {{ t(group.labelKey) }}
            </div>
            <ul class="space-y-1">
              <li v-for="item in group.items" :key="item.to">
                <NuxtLink
                  :to="item.to"
                  :aria-current="isActive(item.to) ? 'page' : undefined"
                  class="flex items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-sm font-medium transition-all"
                  :class="
                    isActive(item.to)
                      ? 'btn-brand-gradient text-white'
                      : 'text-white/85 hover:bg-white/10 hover:text-white'
                  "
                  @click="close"
                >
                  <span
                    class="grid size-7 shrink-0 place-items-center rounded-lg"
                    :class="isActive(item.to) ? 'bg-white/20 text-white' : item.iconBg"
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

        <div v-if="user" class="shrink-0 border-t border-white/10 p-3 pb-10">
          <NuxtLink
            to="/profile"
            class="flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/8 p-2.5 transition-colors hover:bg-white/14"
            @click="close"
          >
            <ToneAvatarOrb
              :name="user.name"
              :avatar-file-id="user.avatarFileId ?? null"
              size="sm"
            />
            <div class="min-w-0 flex-1">
              <div class="truncate text-xs font-semibold text-white">{{ user.name }}</div>
              <div class="truncate text-[11px] text-white/65">{{ roleLabel }}</div>
            </div>
            <UIcon
              name="i-lucide-chevron-right"
              class="size-3.5 shrink-0 text-white/55"
              aria-hidden="true"
            />
          </NuxtLink>
        </div>
      </div>
    </template>
  </USlideover>

  <!-- Mobile Bottom Navigation Bar -->
  <nav
    :aria-label="t('brand.name')"
    class="fixed right-0 bottom-0 left-0 z-20 grid grid-cols-5 border-t border-[var(--lum-hairline)] bg-[var(--lum-surface)]/92 px-1 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur-md lg:hidden"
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
