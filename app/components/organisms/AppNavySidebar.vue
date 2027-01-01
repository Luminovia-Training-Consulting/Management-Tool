<script setup lang="ts">
import LuminoviaLogo from '~/components/molecules/LuminoviaLogo.vue'
import { SIDEBAR_GROUPS, type AppRouteEntry } from '~/utils/navigation'
import type { UserRole } from '#shared/schemas/common'

const mobileOpen = defineModel<boolean>('mobileOpen', { default: false })

const route = useRoute()
const { t } = useLocale()
const { user, isCompany, roleLabel } = useAuthSession()
const { hasUnseenChangelog, openChangelog } = useChangelog()
const { commitHash, updateAvailable } = useAppUpdate()

const collapsed = useCookie<boolean>('lum_sidebar_collapsed', {
  default: () => false,
  maxAge: 60 * 60 * 24 * 365,
  sameSite: 'lax',
  path: '/',
})

const visibleGroups = computed(() => {
  const role = user.value?.role as UserRole | undefined
  return SIDEBAR_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => {
      if (!item.roles) return true
      return role ? item.roles.includes(role) : false
    }),
  })).filter((group) => group.items.length > 0)
})

const mobilePrimaryItems = computed<AppRouteEntry[]>(() => {
  const targets = isCompany.value
    ? ['/', '/courses', '/calendar', '/finance']
    : ['/', '/board', '/courses', '/calendar']
  const all = visibleGroups.value.flatMap((group) => group.items)
  return targets
    .map((target) => all.find((item) => item.to === target))
    .filter((item): item is AppRouteEntry => Boolean(item))
})

function isActive(to: string): boolean {
  if (to === '/') return route.path === '/'
  return route.path === to || route.path.startsWith(`${to}/`)
}

function toggleCollapsed() {
  collapsed.value = !collapsed.value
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
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <!-- Desktop Obsidian-Navy Rail -->
  <aside
    :aria-label="t('brand.name')"
    class="sidebar-surface sticky top-3 hidden h-[calc(100dvh-1.5rem)] shrink-0 flex-col overflow-hidden rounded-2xl border border-white/10 text-white transition-[width] duration-200 lg:my-3 lg:ml-3 lg:flex"
    :class="collapsed ? 'w-[4.5rem]' : 'w-60'"
  >
    <!-- Brand Header -->
    <div
      class="relative z-10 flex h-12 shrink-0 items-center border-b border-white/10"
      :class="collapsed ? 'justify-center px-2' : 'gap-2.5 px-3'"
    >
      <NuxtLink
        to="/"
        class="flex min-w-0 items-center gap-2 rounded-lg focus-visible:ring-2 focus-visible:ring-white/75 focus-visible:outline-none"
        :class="collapsed ? '' : 'flex-1'"
      >
        <LuminoviaLogo size="sm" />
        <div v-if="!collapsed" class="min-w-0 flex-1">
          <div class="font-display truncate text-sm leading-tight font-bold tracking-tight">
            {{ t('brand.name') }}
          </div>
          <div class="truncate text-[10px] font-medium tracking-wide text-white/60">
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
        class="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md border border-white/10 bg-white/[0.06] text-white/75 transition-colors hover:bg-white/[0.12] hover:text-white focus-visible:ring-2 focus-visible:ring-white/75 focus-visible:outline-none"
        @click="toggleCollapsed"
      >
        <UIcon name="i-lucide-panel-left-close" class="size-3.5" aria-hidden="true" />
      </button>
    </div>

    <!-- Collapsed Toggle -->
    <div v-if="collapsed" class="relative z-10 flex justify-center border-b border-white/10 py-1.5">
      <button
        type="button"
        :title="t('nav.collapseSidebar')"
        :aria-label="t('nav.collapseSidebar')"
        :aria-expanded="!collapsed"
        class="grid size-6 cursor-pointer place-items-center rounded-md border border-white/10 bg-white/[0.06] text-white/75 transition-colors hover:bg-white/[0.12] hover:text-white focus-visible:ring-2 focus-visible:ring-white/75 focus-visible:outline-none"
        @click="toggleCollapsed"
      >
        <UIcon name="i-lucide-panel-left-open" class="size-3.5" aria-hidden="true" />
      </button>
    </div>

    <!-- Compact Navigation (no scrollbar on ~760px-820px heights) -->
    <nav class="lum-scrollbar-dark relative z-10 flex-1 space-y-2.5 overflow-y-auto px-2 py-2">
      <div v-for="group in visibleGroups" :key="group.labelKey">
        <div
          v-if="!collapsed"
          class="mb-1 px-2 text-[10px] font-semibold tracking-[0.12em] text-white/55 uppercase"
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
              class="group relative flex items-center rounded-lg text-[13px] font-medium transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-white/75 focus-visible:outline-none"
              :class="[
                `tone-${item.tone}`,
                collapsed ? 'justify-center p-1.5' : 'gap-2.5 px-2 py-1',
                isActive(item.to)
                  ? 'lum-glass-nav-active text-white'
                  : 'border border-transparent text-slate-300 hover:bg-white/[0.07] hover:text-white',
              ]"
            >
              <span
                v-if="isActive(item.to) && !collapsed"
                class="absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-full bg-[var(--tone)]"
                aria-hidden="true"
              />
              <span
                class="grid size-6 shrink-0 place-items-center rounded-md transition-all duration-150"
                :style="
                  isActive(item.to)
                    ? 'color: #ffffff; background: color-mix(in oklab, var(--tone) 32%, rgba(255,255,255,0.08)); box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--tone) 52%, rgba(255,255,255,0.16));'
                    : 'color: color-mix(in oklab, var(--tone) 78%, white); background: color-mix(in oklab, var(--tone) 18%, rgba(255,255,255,0.05)); box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--tone) 32%, rgba(255,255,255,0.08));'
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

    <!-- Bottom Profile Card & 6-Char Commit Version Footer -->
    <div class="relative z-10 shrink-0 border-t border-white/10 p-2">
      <NuxtLink
        v-if="user"
        to="/profile"
        :title="collapsed ? user.name : undefined"
        :aria-label="collapsed ? user.name : undefined"
        class="flex items-center rounded-xl border border-white/10 bg-white/[0.06] transition-colors hover:border-white/20 hover:bg-white/[0.1] focus-visible:ring-2 focus-visible:ring-white/75 focus-visible:outline-none"
        :class="collapsed ? 'justify-center p-1.5' : 'gap-2 p-1.5'"
      >
        <ToneAvatarOrb :name="user.name" :avatar-file-id="user.avatarFileId ?? null" size="sm" />
        <template v-if="!collapsed">
          <div class="min-w-0 flex-1">
            <div class="truncate text-xs leading-tight font-semibold text-white">
              {{ user.name }}
            </div>
            <div class="truncate text-[10px] font-medium text-white/60">{{ roleLabel }}</div>
          </div>
          <UIcon
            name="i-lucide-chevron-right"
            class="size-3.5 shrink-0 text-white/55"
            aria-hidden="true"
          />
        </template>
      </NuxtLink>

      <button
        v-if="!collapsed"
        type="button"
        data-testid="sidebar-version"
        class="mt-1.5 flex w-full cursor-pointer items-center justify-between rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1 text-[10px] text-white/55 transition-colors hover:border-white/25 hover:bg-white/[0.09] hover:text-white/90 focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-none"
        @click="openChangelog()"
      >
        <span class="inline-flex items-center gap-1.5">
          <span
            v-if="hasUnseenChangelog || updateAvailable"
            class="size-1.5 rounded-full bg-emerald-400"
            aria-hidden="true"
          />
          <span>{{ t('brand.version') }}</span>
        </span>
        <code class="font-mono-num tracking-wider text-white/85">{{ commitHash }}</code>
      </button>
      <button
        v-else
        type="button"
        data-testid="sidebar-version"
        class="font-mono-num relative mt-1.5 w-full cursor-pointer rounded-lg border border-white/10 bg-white/[0.04] py-1 text-center text-[9px] tracking-tight text-white/70 transition-colors hover:border-white/25 hover:bg-white/[0.09] hover:text-white focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-none"
        :title="`${t('brand.version')} ${commitHash}`"
        @click="openChangelog()"
      >
        <span
          v-if="hasUnseenChangelog || updateAvailable"
          class="absolute top-1 right-1 size-1.5 rounded-full bg-emerald-400"
          aria-hidden="true"
        />
        {{ commitHash }}
      </button>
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
      <div class="relative flex h-full flex-col overflow-hidden">
        <div
          class="relative z-10 flex h-12 shrink-0 items-center justify-between border-b border-white/10 px-4"
        >
          <NuxtLink to="/" class="flex min-w-0 items-center gap-2.5" @click="close">
            <LuminoviaLogo size="sm" />
            <div class="min-w-0">
              <div class="font-display truncate text-sm leading-tight font-bold tracking-tight">
                {{ t('brand.name') }}
              </div>
              <div class="truncate text-[10px] font-medium text-white/60">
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

        <nav class="lum-scrollbar-dark relative z-10 flex-1 space-y-3 overflow-y-auto px-3 py-3">
          <div v-for="group in visibleGroups" :key="group.labelKey">
            <div
              class="mb-1 px-2 text-[10px] font-semibold tracking-[0.12em] text-white/55 uppercase"
            >
              {{ t(group.labelKey) }}
            </div>
            <ul class="space-y-0.5">
              <li v-for="item in group.items" :key="item.to">
                <NuxtLink
                  :to="item.to"
                  :aria-current="isActive(item.to) ? 'page' : undefined"
                  class="relative flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm font-medium transition-colors"
                  :class="[
                    `tone-${item.tone}`,
                    isActive(item.to)
                      ? 'lum-glass-nav-active text-white'
                      : 'border border-transparent text-slate-300 hover:bg-white/[0.07] hover:text-white',
                  ]"
                  @click="close"
                >
                  <span
                    class="grid size-6 shrink-0 place-items-center rounded-md"
                    :style="
                      isActive(item.to)
                        ? 'color: #ffffff; background: color-mix(in oklab, var(--tone) 32%, rgba(255,255,255,0.08)); box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--tone) 52%, rgba(255,255,255,0.16));'
                        : 'color: color-mix(in oklab, var(--tone) 78%, white); background: color-mix(in oklab, var(--tone) 18%, rgba(255,255,255,0.05)); box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--tone) 32%, rgba(255,255,255,0.08));'
                    "
                    aria-hidden="true"
                  >
                    <UIcon :name="item.icon" class="size-3.5" />
                  </span>
                  <span class="truncate">{{ t(item.labelKey) }}</span>
                </NuxtLink>
              </li>
            </ul>
          </div>
        </nav>

        <div
          class="relative z-10 shrink-0 border-t border-white/10 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
        >
          <NuxtLink
            v-if="user"
            to="/profile"
            class="flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.06] p-2 transition-colors hover:bg-white/[0.1]"
            @click="close"
          >
            <ToneAvatarOrb
              :name="user.name"
              :avatar-file-id="user.avatarFileId ?? null"
              size="sm"
            />
            <div class="min-w-0 flex-1">
              <div class="truncate text-xs font-semibold text-white">{{ user.name }}</div>
              <div class="truncate text-[10px] text-white/60">{{ roleLabel }}</div>
            </div>
            <UIcon
              name="i-lucide-chevron-right"
              class="size-3.5 shrink-0 text-white/55"
              aria-hidden="true"
            />
          </NuxtLink>

          <button
            type="button"
            data-testid="sidebar-version-mobile"
            class="mt-1.5 flex w-full cursor-pointer items-center justify-between rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1 text-[10px] text-white/55 transition-colors hover:border-white/25 hover:bg-white/[0.09] hover:text-white/90 focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-none"
            @click="
              () => {
                mobileOpen = false
                openChangelog()
              }
            "
          >
            <span class="inline-flex items-center gap-1.5">
              <span
                v-if="hasUnseenChangelog || updateAvailable"
                class="size-1.5 rounded-full bg-emerald-400"
                aria-hidden="true"
              />
              <span>{{ t('brand.version') }}</span>
            </span>
            <code class="font-mono-num tracking-wider text-white/85">{{ commitHash }}</code>
          </button>
        </div>
      </div>
    </template>
  </USlideover>

  <!-- Mobile Bottom Navigation Bar -->
  <nav
    :aria-label="t('brand.name')"
    class="lum-glass-topbar fixed right-2 bottom-2 left-2 z-20 grid grid-cols-5 rounded-2xl pt-1.5 pr-[max(0.25rem,env(safe-area-inset-right))] pb-[max(0.5rem,env(safe-area-inset-bottom))] pl-[max(0.25rem,env(safe-area-inset-left))] sm:right-4 sm:left-4 lg:hidden"
  >
    <NuxtLink
      v-for="item in mobilePrimaryItems"
      :key="item.to"
      :to="item.to"
      :aria-current="isActive(item.to) ? 'page' : undefined"
      class="flex min-h-11 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[10px] font-semibold transition-colors"
      :class="[
        `tone-${item.tone}`,
        isActive(item.to)
          ? 'text-[var(--tone)]'
          : 'text-[var(--lum-muted)] hover:text-[var(--lum-fg)]',
      ]"
    >
      <span
        class="grid h-7 w-10 place-items-center rounded-full transition-colors"
        :style="
          isActive(item.to)
            ? 'background: color-mix(in oklab, var(--tone) 16%, transparent); box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--tone) 28%, transparent);'
            : ''
        "
        aria-hidden="true"
      >
        <UIcon :name="item.icon" class="size-4" />
      </span>
      <span class="max-w-full truncate">{{ t(item.labelKey) }}</span>
    </NuxtLink>

    <button
      type="button"
      class="flex min-h-11 min-w-0 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[10px] font-semibold text-[var(--lum-muted)] transition-colors hover:text-[var(--lum-fg)]"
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
