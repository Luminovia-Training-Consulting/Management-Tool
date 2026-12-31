<script setup lang="ts">
import { LUMINOVIA_TONES, type LuminoviaTone } from '#shared/schemas/common'
import type {
  TicketCategory,
  TicketPriority,
  TicketStatus,
  WikiCategory,
} from '#shared/schemas/support'

interface WikiArticle {
  id: string
  slug: string
  category: WikiCategory
  tone: LuminoviaTone
  titleDe: string
  titleEn: string
  summaryDe: string
  summaryEn: string
  bodyDe: string
  bodyEn: string
  sortOrder: number
  updatedAt: string
}

interface TicketRow {
  id: string
  ticketCode: string
  authorName: string
  authorRole: string
  authorAvatarFileId?: string | null
  subject: string
  category: TicketCategory
  priority: TicketPriority
  status: TicketStatus
  messageCount: number
  createdAt: string
  updatedAt: string
}

const { locale, t } = useLocale()
const { isAdmin } = useAuthSession()
const toast = useToast()

const activeTab = ref<'wiki' | 'tickets'>('wiki')
const wikiSearch = ref('')
const wikiCategory = ref<string>('all')

const articles = ref<WikiArticle[]>([])
const tickets = ref<TicketRow[]>([])
const loading = ref(true)

const selectedArticle = ref<WikiArticle | null>(null)
const articleModalOpen = ref(false)

const articleFormOpen = ref(false)
const editingArticle = ref(false)
const savingArticle = ref(false)
const deleteArticleOpen = ref(false)
const deleteArticleTarget = ref<WikiArticle | null>(null)
const deletingArticle = ref(false)
const articleForm = reactive({
  slug: '',
  category: 'workflow' as WikiCategory,
  tone: 'blue' as LuminoviaTone,
  titleDe: '',
  titleEn: '',
  summaryDe: '',
  summaryEn: '',
  bodyDe: '',
  bodyEn: '',
  sortOrder: 10,
})

const ticketSlideoverOpen = ref(false)
const selectedTicketId = ref<string | null>(null)

const newTicketOpen = ref(false)
const creatingTicket = ref(false)
const ticketForm = reactive({
  subject: '',
  category: 'course' as TicketCategory,
  priority: 'normal' as TicketPriority,
  body: '',
})

const wikiCategoryItems = computed(() => [
  { label: t('support.catWorkflow'), value: 'workflow' },
  { label: t('support.catLecturers'), value: 'lecturers' },
  { label: t('support.catCompanies'), value: 'companies' },
  { label: t('support.catBilling'), value: 'billing' },
  { label: t('support.catImportExport'), value: 'import_export' },
])

const toneItems = computed(() =>
  LUMINOVIA_TONES.map((tone) => ({
    label: tone.charAt(0).toUpperCase() + tone.slice(1),
    value: tone,
  })),
)

const ticketCategoryItems = computed(() => [
  { label: locale.value === 'en' ? 'Course' : 'Kurs', value: 'course' },
  { label: locale.value === 'en' ? 'Billing' : 'Abrechnung', value: 'billing' },
  { label: locale.value === 'en' ? 'Technical' : 'Technisch', value: 'technical' },
  { label: locale.value === 'en' ? 'Account' : 'Account', value: 'account' },
])

const priorityItems = computed(() => [
  { label: 'Normal', value: 'normal' },
  { label: locale.value === 'en' ? 'High' : 'Hoch', value: 'high' },
])

async function loadData() {
  loading.value = true
  try {
    const [wRes, tRes] = await Promise.all([
      $fetch<WikiArticle[]>('/api/wiki').catch(() => []),
      $fetch<TicketRow[]>('/api/support/tickets').catch(() => []),
    ])
    articles.value = Array.isArray(wRes) ? wRes : []
    tickets.value = Array.isArray(tRes) ? tRes : []
  } finally {
    loading.value = false
  }
}

onMounted(loadData)

const filteredArticles = computed(() => {
  const q = wikiSearch.value.trim().toLowerCase()
  return articles.value
    .filter((a) => wikiCategory.value === 'all' || a.category === wikiCategory.value)
    .filter((a) => {
      if (!q) return true
      return (
        a.titleDe.toLowerCase().includes(q) ||
        a.titleEn.toLowerCase().includes(q) ||
        a.summaryDe.toLowerCase().includes(q) ||
        a.summaryEn.toLowerCase().includes(q) ||
        a.bodyDe.toLowerCase().includes(q) ||
        a.bodyEn.toLowerCase().includes(q)
      )
    })
})

const openTicketsCount = computed(() => tickets.value.filter((tk) => tk.status === 'open').length)
const inProgressTicketsCount = computed(
  () => tickets.value.filter((tk) => tk.status === 'in_progress').length,
)
const resolvedTicketsCount = computed(
  () => tickets.value.filter((tk) => tk.status === 'resolved' || tk.status === 'closed').length,
)

function wikiCategoryIcon(category: WikiCategory): string {
  switch (category) {
    case 'workflow':
      return 'i-lucide-layers'
    case 'lecturers':
      return 'i-lucide-graduation-cap'
    case 'companies':
      return 'i-lucide-building-2'
    case 'billing':
      return 'i-lucide-wallet'
    case 'import_export':
      return 'i-lucide-arrow-left-right'
    default:
      return 'i-lucide-book-open'
  }
}

function wikiCategoryLabel(category: WikiCategory): string {
  const match = wikiCategoryItems.value.find((item) => item.value === category)
  return match?.label ?? category.replace('_', ' ')
}

function ticketStatusTone(status: TicketStatus): LuminoviaTone {
  switch (status) {
    case 'open':
      return 'yellow'
    case 'in_progress':
      return 'sky'
    case 'resolved':
      return 'mint'
    case 'closed':
    default:
      return 'slate'
  }
}

function openArticle(article: WikiArticle) {
  selectedArticle.value = article
  articleModalOpen.value = true
}

function openCreateArticle() {
  articleForm.slug = ''
  articleForm.category = 'workflow'
  articleForm.tone = 'blue'
  articleForm.titleDe = ''
  articleForm.titleEn = ''
  articleForm.summaryDe = ''
  articleForm.summaryEn = ''
  articleForm.bodyDe = ''
  articleForm.bodyEn = ''
  articleForm.sortOrder = 10
  editingArticle.value = false
  articleFormOpen.value = true
}

function openEditArticle(article: WikiArticle) {
  articleModalOpen.value = false
  articleForm.slug = article.slug
  articleForm.category = article.category
  articleForm.tone = article.tone
  articleForm.titleDe = article.titleDe
  articleForm.titleEn = article.titleEn
  articleForm.summaryDe = article.summaryDe
  articleForm.summaryEn = article.summaryEn
  articleForm.bodyDe = article.bodyDe
  articleForm.bodyEn = article.bodyEn
  articleForm.sortOrder = article.sortOrder
  editingArticle.value = true
  articleFormOpen.value = true
}

async function saveArticle() {
  savingArticle.value = true
  try {
    await $fetch('/api/wiki', {
      method: 'POST',
      body: {
        slug: articleForm.slug.trim().toLowerCase(),
        category: articleForm.category,
        tone: articleForm.tone,
        titleDe: articleForm.titleDe.trim(),
        titleEn: articleForm.titleEn.trim(),
        summaryDe: articleForm.summaryDe.trim(),
        summaryEn: articleForm.summaryEn.trim(),
        bodyDe: articleForm.bodyDe.trim(),
        bodyEn: articleForm.bodyEn.trim(),
        sortOrder: Number(articleForm.sortOrder) || 0,
      },
    })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Wiki article saved.' : 'Wiki-Artikel gespeichert.',
    })
    articleFormOpen.value = false
    await loadData()
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Save failed' })
  } finally {
    savingArticle.value = false
  }
}

function askDeleteArticle(article: WikiArticle) {
  deleteArticleTarget.value = article
  deleteArticleOpen.value = true
}

async function confirmDeleteArticle() {
  if (!deleteArticleTarget.value) return
  deletingArticle.value = true
  try {
    await $fetch(`/api/wiki/${deleteArticleTarget.value.id}`, { method: 'DELETE' })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Article deleted.' : 'Artikel gelöscht.',
    })
    deleteArticleOpen.value = false
    articleModalOpen.value = false
    await loadData()
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Delete failed' })
  } finally {
    deletingArticle.value = false
  }
}

function openTicket(id: string) {
  selectedTicketId.value = id
  ticketSlideoverOpen.value = true
}

function openNewTicket() {
  ticketForm.subject = ''
  ticketForm.category = 'course'
  ticketForm.priority = 'normal'
  ticketForm.body = ''
  newTicketOpen.value = true
}

async function submitTicket() {
  creatingTicket.value = true
  try {
    const created = await $fetch<TicketRow>('/api/support/tickets', {
      method: 'POST',
      body: {
        subject: ticketForm.subject.trim(),
        category: ticketForm.category,
        priority: ticketForm.priority,
        body: ticketForm.body.trim(),
      },
    })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Support ticket opened.' : 'Support-Ticket eröffnet.',
    })
    newTicketOpen.value = false
    await loadData()
    openTicket(created.id)
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Failed to open ticket' })
  } finally {
    creatingTicket.value = false
  }
}
</script>

<template>
  <div class="space-y-6">
    <PageHeroBanner
      :eyebrow="t('support.eyebrow')"
      :title="t('support.title')"
      :subtitle="t('support.subtitle')"
      tone="sky"
    >
      <template #actions>
        <UButton
          v-if="activeTab === 'wiki' && isAdmin"
          class="btn-brand-gradient rounded-full px-5"
          icon="i-lucide-plus"
          @click="openCreateArticle"
        >
          {{ t('support.newArticle') }}
        </UButton>
        <UButton
          v-else-if="activeTab === 'tickets'"
          class="btn-brand-gradient rounded-full px-5"
          icon="i-lucide-plus"
          @click="openNewTicket"
        >
          {{ t('support.newTicket') }}
        </UButton>
      </template>
    </PageHeroBanner>

    <!-- Segmented Pill Tabs -->
    <div
      class="inline-flex flex-wrap items-center gap-1 rounded-full border border-[var(--lum-hairline)] bg-[var(--lum-surface)] p-1.5 shadow-xs"
    >
      <button
        type="button"
        class="cursor-pointer rounded-full px-4 py-2 text-xs font-semibold transition-all"
        :class="
          activeTab === 'wiki'
            ? 'bg-[var(--lum-accent)] text-[var(--lum-primary)] shadow-xs'
            : 'text-[var(--lum-muted)] hover:bg-[var(--lum-surface-muted)] hover:text-[var(--lum-fg)]'
        "
        @click="activeTab = 'wiki'"
      >
        {{ t('support.tabWiki') }} ({{ articles.length }})
      </button>
      <button
        type="button"
        class="cursor-pointer rounded-full px-4 py-2 text-xs font-semibold transition-all"
        :class="
          activeTab === 'tickets'
            ? 'bg-[var(--lum-accent)] text-[var(--lum-primary)] shadow-xs'
            : 'text-[var(--lum-muted)] hover:bg-[var(--lum-surface-muted)] hover:text-[var(--lum-fg)]'
        "
        @click="activeTab = 'tickets'"
      >
        {{ t('support.tabTickets') }} ({{ tickets.length }})
      </button>
    </div>

    <!-- Wiki Tab -->
    <template v-if="activeTab === 'wiki'">
      <div
        class="lum-card flex flex-col gap-3.5 rounded-3xl p-4 sm:flex-row sm:items-center sm:justify-between"
      >
        <UInput
          v-model="wikiSearch"
          icon="i-lucide-search"
          :placeholder="t('common.search')"
          class="w-full sm:max-w-sm"
          :ui="{ base: 'rounded-full' }"
        />
        <div class="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            class="cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all"
            :class="
              wikiCategory === 'all'
                ? 'border-[var(--lum-primary)] bg-[var(--lum-accent)] text-[var(--lum-primary)] shadow-xs'
                : 'border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)]/60 text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
            "
            @click="wikiCategory = 'all'"
          >
            {{ t('common.all') }}
          </button>
          <button
            v-for="cat in wikiCategoryItems"
            :key="cat.value"
            type="button"
            class="cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all"
            :class="
              wikiCategory === cat.value
                ? 'border-[var(--lum-primary)] bg-[var(--lum-accent)] text-[var(--lum-primary)] shadow-xs'
                : 'border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)]/60 text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
            "
            @click="wikiCategory = cat.value"
          >
            {{ cat.label }}
          </button>
        </div>
      </div>

      <EmptyStateCard
        v-if="!loading && filteredArticles.length === 0"
        icon="i-lucide-book-open"
        :title="t('support.noArticles')"
        tone="slate"
      />
      <div v-else class="grid grid-cols-1 gap-4 md:grid-cols-2">
        <button
          v-for="article in filteredArticles"
          :key="article.id"
          type="button"
          :class="`tone-${article.tone}`"
          class="group surface-tile surface-tile-interactive relative flex h-full w-full cursor-pointer flex-col justify-between gap-4 overflow-hidden rounded-3xl p-6 text-left"
          @click="openArticle(article)"
        >
          <span
            class="pointer-events-none absolute -top-8 -right-8 size-28 rounded-full opacity-20 blur-2xl"
            style="background: var(--tone)"
            aria-hidden="true"
          />

          <div class="relative space-y-3">
            <div class="flex items-center justify-between gap-3">
              <ToneAvatarOrb
                :icon="wikiCategoryIcon(article.category)"
                :tone="article.tone"
                size="md"
              />
              <span
                class="lum-pill-tone inline-flex rounded-full px-3 py-1 text-[11px] font-semibold tracking-wide uppercase"
              >
                {{ wikiCategoryLabel(article.category) }}
              </span>
            </div>
            <h2 class="font-display text-lg leading-snug font-bold text-[var(--lum-fg)]">
              {{ locale === 'en' ? article.titleEn : article.titleDe }}
            </h2>
            <p class="line-clamp-3 text-xs leading-relaxed text-[var(--lum-muted)]">
              {{ locale === 'en' ? article.summaryEn : article.summaryDe }}
            </p>
          </div>
          <span
            class="lum-pill-tone relative inline-flex w-fit items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-transform group-hover:translate-x-0.5"
          >
            {{ locale === 'en' ? 'Read article' : 'Artikel lesen' }}
            <UIcon name="i-lucide-arrow-up-right" class="size-3.5" aria-hidden="true" />
          </span>
        </button>
      </div>
    </template>

    <!-- Tickets Tab -->
    <template v-else>
      <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <KpiToneTile
          :label="t('statuses.open')"
          :value="openTicketsCount"
          icon="i-lucide-clock"
          tone="yellow"
          mono
        />
        <KpiToneTile
          :label="t('statuses.in_progress')"
          :value="inProgressTicketsCount"
          icon="i-lucide-activity"
          tone="sky"
          mono
        />
        <KpiToneTile
          :label="t('statuses.resolved')"
          :value="resolvedTicketsCount"
          icon="i-lucide-check-circle"
          tone="mint"
          mono
        />
      </div>

      <EmptyStateCard
        v-if="!loading && tickets.length === 0"
        icon="i-lucide-life-buoy"
        :title="t('support.noTickets')"
        tone="slate"
      >
        <template #action>
          <UButton color="primary" icon="i-lucide-plus" class="rounded-full" @click="openNewTicket">
            {{ t('support.newTicket') }}
          </UButton>
        </template>
      </EmptyStateCard>

      <div
        v-else
        tabindex="0"
        role="region"
        :aria-label="t('support.tabTickets')"
        class="lum-table-region tone-sky surface-bento overflow-x-auto rounded-3xl p-3 sm:p-4"
      >
        <table class="w-full min-w-[680px] border-separate border-spacing-y-2.5 text-left text-sm">
          <thead>
            <tr>
              <th
                class="px-4 py-2 text-[11px] font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                ID
              </th>
              <th
                class="px-4 py-2 text-[11px] font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ t('support.ticketSubject') }}
              </th>
              <th
                v-if="isAdmin"
                class="px-4 py-2 text-[11px] font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ t('logs.actor') }}
              </th>
              <th
                class="px-4 py-2 text-[11px] font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ t('support.ticketPriority') }}
              </th>
              <th
                class="px-4 py-2 text-[11px] font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ t('common.status') }}
              </th>
              <th
                class="px-4 py-2 text-right text-[11px] font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ locale === 'en' ? 'Replies' : 'Antworten' }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="tk in tickets"
              :key="tk.id"
              class="group cursor-pointer"
              @click="openTicket(tk.id)"
            >
              <td
                class="font-mono-num border-y border-l border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-4 py-3 text-xs font-semibold whitespace-nowrap text-[var(--lum-primary)] transition-colors first:rounded-l-2xl group-hover:bg-[var(--lum-accent)]/25"
              >
                {{ tk.ticketCode }}
              </td>
              <td
                class="border-y border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-4 py-3 transition-colors group-hover:bg-[var(--lum-accent)]/25"
              >
                <div class="flex items-center gap-3">
                  <ToneAvatarOrb
                    icon="i-lucide-message-square"
                    :tone="ticketStatusTone(tk.status)"
                    size="sm"
                  />
                  <span class="font-semibold text-[var(--lum-fg)]">{{ tk.subject }}</span>
                </div>
              </td>
              <td
                v-if="isAdmin"
                class="border-y border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-4 py-3 text-xs text-[var(--lum-muted)] transition-colors group-hover:bg-[var(--lum-accent)]/25"
              >
                <div class="flex items-center gap-2">
                  <ToneAvatarOrb
                    :name="tk.authorName"
                    :avatar-file-id="tk.authorAvatarFileId ?? null"
                    size="sm"
                  />
                  <span>{{ tk.authorName }}</span>
                </div>
              </td>
              <td
                class="border-y border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-4 py-3 transition-colors group-hover:bg-[var(--lum-accent)]/25"
              >
                <UBadge
                  :color="tk.priority === 'high' ? 'error' : 'neutral'"
                  variant="subtle"
                  size="xs"
                  class="rounded-full"
                >
                  {{ tk.priority === 'high' ? (locale === 'en' ? 'High' : 'Hoch') : 'Normal' }}
                </UBadge>
              </td>
              <td
                class="border-y border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-4 py-3 transition-colors group-hover:bg-[var(--lum-accent)]/25"
              >
                <CourseStatusBadge :status="tk.status" />
              </td>
              <td
                class="font-mono-num border-y border-r border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-4 py-3 text-right text-xs text-[var(--lum-muted)] transition-colors last:rounded-r-2xl group-hover:bg-[var(--lum-accent)]/25"
              >
                {{ tk.messageCount }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <!-- Wiki Article Reader Modal -->
    <UModal
      v-model:open="articleModalOpen"
      :title="
        selectedArticle ? (locale === 'en' ? selectedArticle.titleEn : selectedArticle.titleDe) : ''
      "
      :description="
        selectedArticle
          ? locale === 'en'
            ? selectedArticle.summaryEn
            : selectedArticle.summaryDe
          : ''
      "
      :ui="{ content: 'sm:max-w-2xl' }"
    >
      <template #body>
        <div
          v-if="selectedArticle"
          class="whitespace-pre-line text-sm leading-relaxed text-[var(--lum-fg)]"
        >
          {{ locale === 'en' ? selectedArticle.bodyEn : selectedArticle.bodyDe }}
        </div>
      </template>
      <template #footer>
        <div class="flex w-full items-center justify-between gap-2">
          <div v-if="isAdmin && selectedArticle" class="flex items-center gap-2">
            <UButton
              color="primary"
              variant="soft"
              size="sm"
              icon="i-lucide-pencil"
              @click="openEditArticle(selectedArticle)"
            >
              {{ t('common.edit') }}
            </UButton>
            <UButton
              color="error"
              variant="soft"
              size="sm"
              icon="i-lucide-trash-2"
              @click="askDeleteArticle(selectedArticle)"
            >
              {{ t('common.delete') }}
            </UButton>
          </div>
          <div v-else />
          <UButton color="neutral" variant="outline" @click="articleModalOpen = false">
            {{ t('common.close') }}
          </UButton>
        </div>
      </template>
    </UModal>

    <!-- Admin Create / Edit Wiki Article Modal -->
    <UModal
      v-model:open="articleFormOpen"
      :title="
        editingArticle
          ? locale === 'en'
            ? 'Edit wiki article'
            : 'Wiki-Artikel bearbeiten'
          : t('support.newArticle')
      "
      :ui="{ content: 'sm:max-w-2xl' }"
    >
      <template #body>
        <div class="space-y-3">
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <UFormField label="Slug" required>
              <UInput
                v-model="articleForm.slug"
                class="font-mono-num w-full"
                placeholder="my-guide"
              />
            </UFormField>
            <UFormField :label="t('support.ticketCategory')">
              <USelect
                v-model="articleForm.category"
                :items="wikiCategoryItems"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <UFormField :label="t('directory.labelTone')">
              <USelect
                v-model="articleForm.tone"
                :items="toneItems"
                value-key="value"
                class="w-full"
              />
            </UFormField>
          </div>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <UFormField label="Titel (DE)" required>
              <UInput v-model="articleForm.titleDe" class="w-full" />
            </UFormField>
            <UFormField label="Title (EN)" required>
              <UInput v-model="articleForm.titleEn" class="w-full" />
            </UFormField>
          </div>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <UFormField label="Kurzbeschreibung (DE)" required>
              <UInput v-model="articleForm.summaryDe" class="w-full" />
            </UFormField>
            <UFormField label="Summary (EN)" required>
              <UInput v-model="articleForm.summaryEn" class="w-full" />
            </UFormField>
          </div>
          <UFormField label="Inhalt (DE)" required>
            <UTextarea v-model="articleForm.bodyDe" :rows="4" class="w-full" />
          </UFormField>
          <UFormField label="Content (EN)" required>
            <UTextarea v-model="articleForm.bodyEn" :rows="4" class="w-full" />
          </UFormField>
        </div>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="outline" @click="articleFormOpen = false">
            {{ t('common.cancel') }}
          </UButton>
          <UButton color="primary" :loading="savingArticle" @click="saveArticle">
            {{ t('common.save') }}
          </UButton>
        </div>
      </template>
    </UModal>

    <!-- Open Ticket Modal -->
    <UModal v-model:open="newTicketOpen" :title="t('support.newTicket')">
      <template #body>
        <div class="space-y-4">
          <UFormField :label="t('support.ticketSubject')" required>
            <UInput v-model="ticketForm.subject" class="w-full" />
          </UFormField>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <UFormField :label="t('support.ticketCategory')">
              <USelect
                v-model="ticketForm.category"
                :items="ticketCategoryItems"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <UFormField :label="t('support.ticketPriority')">
              <USelect
                v-model="ticketForm.priority"
                :items="priorityItems"
                value-key="value"
                class="w-full"
              />
            </UFormField>
          </div>
          <UFormField :label="t('support.ticketMessage')" required>
            <UTextarea v-model="ticketForm.body" :rows="4" class="w-full" />
          </UFormField>
        </div>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="outline" @click="newTicketOpen = false">
            {{ t('common.cancel') }}
          </UButton>
          <UButton color="primary" :loading="creatingTicket" @click="submitTicket">
            {{ t('common.create') }}
          </UButton>
        </div>
      </template>
    </UModal>

    <SupportTicketSlideover
      v-model:open="ticketSlideoverOpen"
      :ticket-id="selectedTicketId"
      @updated="loadData"
    />

    <ConfirmActionModal
      v-model:open="deleteArticleOpen"
      :title="t('common.confirmDeleteTitle')"
      :description="
        deleteArticleTarget
          ? locale === 'en'
            ? deleteArticleTarget.titleEn
            : deleteArticleTarget.titleDe
          : ''
      "
      danger
      :loading="deletingArticle"
      @confirm="confirmDeleteArticle"
    />
  </div>
</template>
