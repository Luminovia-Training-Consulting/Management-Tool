<script setup lang="ts">
import type { LuminoviaTone } from '#shared/schemas/common'
import type { NotificationCategory } from '#shared/schemas/settings'
import { formatApiError } from '~/utils/error'

interface NotificationItem {
  id: string
  userId: string
  category: NotificationCategory
  title: string
  body: string
  link: string
  isRead: boolean
  readAt: string | null
  createdAt: string
}

interface NotificationResponse {
  items: NotificationItem[]
  unreadCount: number
}

const { locale, t } = useLocale()
const { user } = useAuthSession()
const toast = useToast()

const open = ref(false)
const tab = ref<'all' | 'unread'>('all')
const loading = ref(false)
const busy = ref(false)
const items = ref<NotificationItem[]>([])
const unreadCount = ref(0)

let pollTimer: ReturnType<typeof setInterval> | null = null
let lastFetchedAt = 0
let inFlight: Promise<void> | null = null
let inFlightLimit = 0
let fetchSeq = 0
const SILENT_FETCH_COOLDOWN_MS = 10_000

const hasReadItems = computed(() => items.value.some((n) => n.isRead))
const filteredItems = computed(() =>
  tab.value === 'unread' ? items.value.filter((n) => !n.isRead) : items.value,
)

const badgeLabel = computed(() => (unreadCount.value > 99 ? '99+' : String(unreadCount.value)))

function categoryTone(cat: NotificationCategory): LuminoviaTone {
  switch (cat) {
    case 'tender':
      return 'mint'
    case 'course':
      return 'blue'
    case 'finance':
      return 'lilac'
    case 'rating':
      return 'yellow'
    case 'support':
      return 'pink'
    default:
      return 'sky'
  }
}

function categoryIcon(cat: NotificationCategory): string {
  switch (cat) {
    case 'tender':
      return 'i-lucide-briefcase'
    case 'course':
      return 'i-lucide-book-open'
    case 'finance':
      return 'i-lucide-wallet'
    case 'rating':
      return 'i-lucide-star'
    case 'support':
      return 'i-lucide-message-square'
    default:
      return 'i-lucide-bell'
  }
}

function formatTimestamp(iso: string): string {
  try {
    const dt = new Date(iso)
    return new Intl.DateTimeFormat(locale.value === 'en' ? 'en-GB' : 'de-DE', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(dt)
  } catch {
    return iso.slice(0, 16).replace('T', ' ')
  }
}

async function loadNotifications(silent = true) {
  const targetUserId = user.value?.id
  if (!targetUserId) return
  const requestedLimit = open.value ? 50 : 1
  if (silent && requestedLimit === 1 && Date.now() - lastFetchedAt < SILENT_FETCH_COOLDOWN_MS) {
    return
  }
  if (inFlight) {
    if (inFlightLimit >= requestedLimit) return inFlight
    await inFlight
  }
  if (user.value?.id !== targetUserId) return
  if (!silent && items.value.length === 0) loading.value = true
  const mySeq = ++fetchSeq
  inFlightLimit = requestedLimit
  const run = (async () => {
    try {
      const res = await $fetch<NotificationResponse>('/api/notifications', {
        query: { limit: requestedLimit },
      })
      if (mySeq !== fetchSeq || user.value?.id !== targetUserId) return
      if (requestedLimit > 1) {
        items.value = Array.isArray(res?.items) ? res.items : []
      }
      unreadCount.value = Number(res?.unreadCount ?? 0)
      lastFetchedAt = Date.now()
    } catch {
      if (user.value?.id === targetUserId && !silent && items.value.length === 0) {
        items.value = []
      }
    } finally {
      if (loading.value) loading.value = false
      if (fetchSeq === mySeq) {
        inFlight = null
        inFlightLimit = 0
      }
    }
  })()
  inFlight = run
  return run
}

watch(
  () => user.value?.id,
  (nextId, prevId) => {
    if (nextId !== prevId) {
      fetchSeq += 1
      items.value = []
      unreadCount.value = 0
      lastFetchedAt = 0
      if (nextId) void loadNotifications(false)
    }
  },
)

async function toggleRead(item: NotificationItem) {
  if (busy.value) return
  const nextRead = !item.isRead
  busy.value = true
  fetchSeq += 1
  try {
    const updated = await $fetch<NotificationItem>(`/api/notifications/${item.id}`, {
      method: 'PATCH',
      body: { isRead: nextRead },
    })
    const idx = items.value.findIndex((x) => x.id === item.id)
    if (idx >= 0) items.value[idx] = updated
    unreadCount.value = Math.max(0, unreadCount.value + (nextRead ? -1 : 1))
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    busy.value = false
  }
}

async function openNotification(item: NotificationItem) {
  if (!item.isRead) {
    await toggleRead(item)
  }
  open.value = false
  if (item.link) {
    await navigateTo(item.link)
  }
}

async function markAllRead() {
  if (busy.value || unreadCount.value === 0) return
  busy.value = true
  fetchSeq += 1
  try {
    await $fetch('/api/notifications/read-all', { method: 'POST' })
    const nowIso = new Date().toISOString()
    items.value = items.value.map((n) => ({
      ...n,
      isRead: true,
      readAt: n.readAt ?? nowIso,
    }))
    unreadCount.value = 0
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    busy.value = false
  }
}

async function removeOne(item: NotificationItem) {
  if (busy.value) return
  busy.value = true
  fetchSeq += 1
  try {
    await $fetch(`/api/notifications/${item.id}`, { method: 'DELETE' })
    items.value = items.value.filter((n) => n.id !== item.id)
    if (!item.isRead) unreadCount.value = Math.max(0, unreadCount.value - 1)
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    busy.value = false
  }
}

async function clearRead() {
  if (busy.value) return
  busy.value = true
  fetchSeq += 1
  try {
    await $fetch('/api/notifications/clear-read', { method: 'DELETE' })
    items.value = items.value.filter((n) => !n.isRead)
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    busy.value = false
  }
}

function handleWindowFocus() {
  void loadNotifications(true)
}

watch(open, (isOpen) => {
  if (isOpen) void loadNotifications(false)
})

onMounted(() => {
  void loadNotifications(true)
  pollTimer = setInterval(() => {
    if (document.visibilityState === 'visible') {
      void loadNotifications(true)
    }
  }, 60_000)
  window.addEventListener('focus', handleWindowFocus)
})

onBeforeUnmount(() => {
  if (pollTimer) clearInterval(pollTimer)
  window.removeEventListener('focus', handleWindowFocus)
})
</script>

<template>
  <div class="relative shrink-0">
    <UButton
      color="neutral"
      variant="outline"
      size="sm"
      :icon="unreadCount > 0 ? 'i-lucide-bell-ring' : 'i-lucide-bell'"
      :aria-label="t('notifications.title')"
      :title="t('notifications.title')"
      class="relative"
      @click="open = true"
    />
    <span
      v-if="unreadCount > 0"
      class="font-mono-num pointer-events-none absolute -top-1.5 -right-1.5 grid min-w-5 place-items-center rounded-full bg-[var(--lum-primary)] px-1 py-0.5 text-xs leading-none font-bold text-[var(--lum-primary-fg)] shadow-sm"
      aria-live="polite"
    >
      {{ badgeLabel }}
    </span>
  </div>

  <USlideover
    v-model:open="open"
    :title="t('notifications.title')"
    :description="
      unreadCount > 0
        ? locale === 'en'
          ? `${unreadCount} unread`
          : `${unreadCount} ungelesen`
        : locale === 'en'
          ? 'All caught up'
          : 'Alles gelesen'
    "
    :ui="{ overlay: 'z-[75]', content: 'lum-glass-popover z-[75] sm:max-w-md' }"
  >
    <template #body>
      <div class="space-y-4">
        <!-- Segmented filter + quick actions -->
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="lum-subtile inline-flex items-center gap-1 rounded-full p-1">
            <button
              type="button"
              class="cursor-pointer rounded-full px-3 py-1 text-xs font-semibold transition-colors"
              :class="
                tab === 'all'
                  ? 'bg-[var(--lum-primary)] text-[var(--lum-primary-fg)]'
                  : 'text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
              "
              @click="tab = 'all'"
            >
              {{ t('notifications.tabAll') }} ({{ items.length }})
            </button>
            <button
              type="button"
              class="cursor-pointer rounded-full px-3 py-1 text-xs font-semibold transition-colors"
              :class="
                tab === 'unread'
                  ? 'bg-[var(--lum-primary)] text-[var(--lum-primary-fg)]'
                  : 'text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
              "
              @click="tab = 'unread'"
            >
              {{ t('notifications.tabUnread') }} ({{ unreadCount }})
            </button>
          </div>

          <div class="flex items-center gap-1.5">
            <UButton
              v-if="unreadCount > 0"
              color="primary"
              variant="soft"
              size="xs"
              icon="i-lucide-check-check"
              :loading="busy"
              class="rounded-full"
              @click="markAllRead"
            >
              {{ t('notifications.markAllRead') }}
            </UButton>
            <UButton
              v-if="hasReadItems"
              color="neutral"
              variant="ghost"
              size="xs"
              icon="i-lucide-trash-2"
              :loading="busy"
              :title="t('notifications.clearRead')"
              :aria-label="t('notifications.clearRead')"
              class="rounded-full"
              @click="clearRead"
            />
          </div>
        </div>

        <div v-if="loading" class="space-y-2.5">
          <div v-for="n in 4" :key="n" class="shimmer-bar h-20 rounded-2xl" />
        </div>

        <EmptyStateCard
          v-else-if="filteredItems.length === 0"
          icon="i-lucide-bell"
          :title="t('notifications.empty')"
          tone="sky"
        />

        <div v-else class="space-y-2.5">
          <article
            v-for="item in filteredItems"
            :key="item.id"
            :class="[`tone-${categoryTone(item.category)}`, item.isRead ? 'opacity-75' : '']"
            class="surface-bento relative rounded-2xl p-3.5 transition-all"
          >
            <div class="flex items-start gap-3">
              <ToneAvatarOrb
                :icon="categoryIcon(item.category)"
                :tone="categoryTone(item.category)"
                size="sm"
              />

              <button
                type="button"
                class="min-w-0 flex-1 cursor-pointer text-left"
                @click="openNotification(item)"
              >
                <div class="flex items-center gap-1.5">
                  <span
                    v-if="!item.isRead"
                    class="size-2 shrink-0 rounded-full bg-[var(--lum-primary)]"
                    aria-hidden="true"
                  />
                  <span class="truncate text-xs font-bold text-[var(--lum-fg)]">
                    {{ item.title }}
                  </span>
                </div>
                <p class="mt-1 line-clamp-2 text-xs leading-relaxed text-[var(--lum-muted)]">
                  {{ item.body }}
                </p>
                <div class="mt-2 flex flex-wrap items-center gap-2 text-xs">
                  <span class="lum-pill-tone rounded-full px-2 py-0.5 font-semibold">
                    {{ t(`notifications.cat_${item.category}`) }}
                  </span>
                  <span class="font-mono-num text-[var(--lum-muted)]">
                    {{ formatTimestamp(item.createdAt) }}
                  </span>
                </div>
              </button>

              <div class="flex shrink-0 flex-col items-center gap-1">
                <UButton
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  :icon="item.isRead ? 'i-lucide-mail-open' : 'i-lucide-check'"
                  :title="item.isRead ? t('notifications.markUnread') : t('notifications.markRead')"
                  :aria-label="
                    item.isRead ? t('notifications.markUnread') : t('notifications.markRead')
                  "
                  :disabled="busy"
                  @click="toggleRead(item)"
                />
                <UButton
                  color="error"
                  variant="ghost"
                  size="xs"
                  icon="i-lucide-trash-2"
                  :title="t('common.delete')"
                  :aria-label="t('common.delete')"
                  :disabled="busy"
                  @click="removeOne(item)"
                />
              </div>
            </div>
          </article>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex w-full justify-end">
        <UButton color="neutral" variant="outline" @click="open = false">
          {{ t('common.close') }}
        </UButton>
      </div>
    </template>
  </USlideover>
</template>
