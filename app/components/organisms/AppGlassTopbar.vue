<script setup lang="ts">
import type { AppLocale } from '#shared/i18n/messages'
import { roleBadgeColor as getRoleBadgeColor } from '#shared/schemas/common'
import { APP_ROUTES } from '~/utils/navigation'

const emit = defineEmits<{
  openMobileMenu: []
}>()

const route = useRoute()
const { locale, setLocale, t } = useLocale()
const { user, isAdmin, roleLabel, logout } = useAuthSession()
const { currencies, displayCurrency, setDisplayCurrency, fetchRates } = useCurrency()
const { isInstalled, canInstall, promptInstall, triggerInstallOrGuide } = usePwaInstall()
const { hasUnseenChangelog, latestVersion, openChangelog } = useChangelog()
const colorMode = useColorMode()

const {
  isLoading: searchLoading,
  ensureIndex: ensureSearchIndex,
  search: runGlobalSearch,
} = useGlobalSearch()

const paletteOpen = ref(false)
const profileMenuOpen = ref(false)
const query = ref('')
const activeIndex = ref(0)

const currentRouteEntry = computed(
  () =>
    APP_ROUTES.find(
      (item) => item.to !== '/' && (route.path === item.to || route.path.startsWith(`${item.to}/`)),
    ) ?? APP_ROUTES[0],
)

const currentRouteTitle = computed(() =>
  currentRouteEntry.value ? t(currentRouteEntry.value.labelKey) : t('brand.name'),
)

const filteredResults = computed(() => runGlobalSearch(query.value, 24))

const searchKindLabels = computed<Record<string, string>>(() => ({
  route: locale.value === 'en' ? 'Page' : 'Seite',
  course: locale.value === 'en' ? 'Course' : 'Kurs',
  board: locale.value === 'en' ? 'Job Board' : 'Stellenbörse',
  lecturer: locale.value === 'en' ? 'Lecturer' : 'Dozent',
  company: locale.value === 'en' ? 'Company' : 'Unternehmen',
  invoice: locale.value === 'en' ? 'Invoice' : 'Rechnung',
  wiki: 'Wiki',
  ticket: 'Ticket',
}))

const themePreference = computed(() => colorMode.preference || 'system')

const themeOptions = computed(() => [
  { value: 'system', icon: 'i-lucide-monitor', label: t('accountPrefs.themeSystem') },
  { value: 'light', icon: 'i-lucide-sun', label: t('accountPrefs.themeLight') },
  { value: 'dark', icon: 'i-lucide-moon', label: t('accountPrefs.themeDark') },
])

const localeOptions: { value: AppLocale; label: string; aria: string }[] = [
  { value: 'de', label: 'DE', aria: 'Deutsch' },
  { value: 'en', label: 'EN', aria: 'English' },
]

const roleBadgeColor = computed(() => getRoleBadgeColor(user.value?.role))

watch(query, (val) => {
  activeIndex.value = 0
  if (paletteOpen.value && val.trim().length > 0) {
    void ensureSearchIndex()
  }
})

watch(paletteOpen, (isOpen) => {
  if (isOpen) {
    void ensureSearchIndex()
  } else {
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

function scrollActiveSearchOption() {
  void nextTick(() => {
    document.getElementById(`lum-cmd-item-${activeIndex.value}`)?.scrollIntoView({
      block: 'nearest',
    })
  })
}

function onSearchKeydown(event: KeyboardEvent) {
  if (event.isComposing) return
  const list = filteredResults.value
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    if (list.length > 0) {
      activeIndex.value = (activeIndex.value + 1) % list.length
      scrollActiveSearchOption()
    }
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    if (list.length > 0) {
      activeIndex.value = (activeIndex.value - 1 + list.length) % list.length
      scrollActiveSearchOption()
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
  if (user.value) void fetchRates(false)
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
        class="min-h-10 min-w-10 justify-center rounded-xl hover:bg-[var(--lum-accent)]/60 lg:hidden"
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
        class="lum-glass-pill inline-flex h-10 cursor-pointer items-center gap-2 rounded-full px-3 text-[var(--lum-muted)] hover:text-[var(--lum-fg)] focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none sm:h-9"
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
          class="lum-glass-pill flex h-10 cursor-pointer items-center gap-2 rounded-full pr-2.5 pl-1 text-left focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none sm:h-9"
        >
          <ToneAvatarOrb :name="user.name" :avatar-file-id="user.avatarFileId ?? null" size="sm" />
          <div class="hidden min-w-0 md:block">
            <div class="max-w-32 truncate text-xs leading-tight font-semibold text-[var(--lum-fg)]">
              {{ user.name }}
            </div>
            <div class="max-w-32 truncate text-xs leading-tight text-[var(--lum-muted)]">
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
                <div class="truncate text-xs text-[var(--lum-muted)]">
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
                class="flex items-center justify-between text-xs font-semibold tracking-wide text-[var(--lum-muted)] uppercase"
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
                  <span class="font-sans text-xs font-medium opacity-80">{{ opt.aria }}</span>
                </button>
              </div>
            </div>

            <!-- Theme Segmented Toggle -->
            <div class="space-y-1.5 px-1">
              <div
                class="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-[var(--lum-muted)] uppercase"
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
                  class="flex cursor-pointer flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-xs font-semibold transition-all focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none"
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

            <!-- Display Currency Segmented Toggle -->
            <div class="space-y-1.5 px-1">
              <div
                class="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-[var(--lum-muted)] uppercase"
              >
                <UIcon name="i-lucide-coins" class="size-3.5" aria-hidden="true" />
                {{ locale === 'en' ? 'Currency' : 'Währung' }}
              </div>
              <div
                role="group"
                :aria-label="locale === 'en' ? 'Display currency' : 'Anzeigewährung'"
                class="grid grid-cols-4 gap-1 rounded-xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] p-1"
              >
                <button
                  v-for="cur in currencies"
                  :key="cur"
                  type="button"
                  :aria-pressed="displayCurrency === cur"
                  class="font-mono-num cursor-pointer rounded-lg py-1 text-xs font-semibold transition-all focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none"
                  :class="
                    displayCurrency === cur
                      ? 'bg-[var(--lum-surface)] text-[var(--lum-primary)] shadow-sm ring-1 ring-[var(--lum-hairline)] dark:bg-[var(--lum-elevated)]'
                      : 'text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
                  "
                  @click="setDisplayCurrency(cur)"
                >
                  {{ cur }}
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
                <span>System & SMTP</span>
                <UIcon
                  name="i-lucide-chevron-right"
                  class="ml-auto size-3.5 text-[var(--lum-muted)]"
                  aria-hidden="true"
                />
              </NuxtLink>

              <button
                type="button"
                data-testid="changelog-menu-item"
                class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-medium text-[var(--lum-fg)] transition-colors hover:bg-[var(--lum-accent)]/60 focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none"
                @click="
                  () => {
                    close()
                    openChangelog()
                  }
                "
              >
                <UIcon
                  name="i-lucide-sparkles"
                  class="size-4 text-[var(--lum-primary)]"
                  aria-hidden="true"
                />
                <span>{{
                  locale === 'en' ? "What's new (Update log)" : 'Update-Log & Neuigkeiten'
                }}</span>
                <span class="ml-auto inline-flex items-center gap-1.5">
                  <span
                    v-if="hasUnseenChangelog"
                    class="size-1.5 rounded-full bg-emerald-500"
                    aria-hidden="true"
                  />
                  <span class="font-mono-num text-xs text-[var(--lum-muted)]">{{
                    latestVersion
                  }}</span>
                </span>
              </button>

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
          role="combobox"
          aria-autocomplete="list"
          :aria-expanded="filteredResults.length > 0"
          aria-controls="lum-cmd-listbox"
          :aria-activedescendant="
            filteredResults.length > 0 ? `lum-cmd-item-${activeIndex}` : undefined
          "
          icon="i-lucide-search"
          :placeholder="t('common.searchPlaceholder')"
          autofocus
          class="w-full"
          @keydown="onSearchKeydown"
        />

        <ul
          v-if="filteredResults.length > 0"
          id="lum-cmd-listbox"
          role="listbox"
          :aria-label="t('common.search')"
          class="lum-scrollbar max-h-80 space-y-1 overflow-y-auto pr-0.5"
        >
          <li v-for="(item, index) in filteredResults" :key="item.id" role="none">
            <button
              :id="`lum-cmd-item-${index}`"
              type="button"
              role="option"
              :aria-selected="index === activeIndex"
              class="flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm transition-colors"
              :class="
                index === activeIndex
                  ? 'bg-[var(--lum-accent)] text-[var(--lum-fg)]'
                  : 'text-[var(--lum-fg)] hover:bg-[var(--lum-surface-muted)]/80'
              "
              :aria-current="item.kind === 'route' && route.path === item.to ? 'page' : undefined"
              @mouseenter="activeIndex = index"
              @click="selectRoute(item.to)"
            >
              <span class="flex min-w-0 items-center gap-2.5">
                <span
                  :class="`tone-${item.tone}`"
                  class="lum-orb grid size-7 shrink-0 place-items-center rounded-lg"
                  aria-hidden="true"
                >
                  <UIcon :name="item.icon" class="size-3.5" />
                </span>
                <span class="min-w-0">
                  <span class="block truncate font-medium">{{ item.title }}</span>
                  <span v-if="item.subtitle" class="block truncate text-xs text-[var(--lum-muted)]">
                    {{ item.subtitle }}
                  </span>
                </span>
              </span>
              <span class="flex shrink-0 items-center gap-1.5 text-xs text-[var(--lum-muted)]">
                <span
                  :class="`tone-${item.tone}`"
                  class="lum-pill-tone hidden rounded-full px-2 py-0.5 font-semibold sm:inline-flex"
                >
                  {{ searchKindLabels[item.kind] ?? item.kind }}
                </span>
                <span
                  v-if="item.code"
                  class="font-mono-num hidden max-w-28 truncate opacity-75 md:inline"
                >
                  {{ item.code }}
                </span>
                <UIcon name="i-lucide-chevron-right" class="size-3.5" aria-hidden="true" />
              </span>
            </button>
          </li>
        </ul>

        <p v-else-if="searchLoading" class="py-6 text-center text-sm text-[var(--lum-muted)]">
          {{ locale === 'en' ? 'Indexing results…' : 'Suche wird aktualisiert…' }}
        </p>

        <p v-else class="py-6 text-center text-sm text-[var(--lum-muted)]">
          {{ t('common.noResults') }}
        </p>
      </div>
    </template>
  </UModal>
</template>
