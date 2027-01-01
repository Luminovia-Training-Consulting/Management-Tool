<script setup lang="ts">
import type { LuminoviaTone } from '#shared/schemas/common'
import type {
  TicketCategory,
  TicketPriority,
  TicketStatus,
  WikiCategory,
} from '#shared/schemas/support'
import { formatApiError } from '~/utils/error'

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
  assignedToUserId?: string | null
  assignedToName?: string | null
  assignedToAvatarFileId?: string | null
  subject: string
  category: TicketCategory
  priority: TicketPriority
  status: TicketStatus
  messageCount: number
  createdAt: string
  updatedAt: string
}

type InlineSpan =
  | { kind: 'text'; text: string }
  | { kind: 'bold'; text: string }
  | { kind: 'code'; text: string }

type WikiBlock =
  | { kind: 'heading'; level: 2 | 3; spans: InlineSpan[] }
  | { kind: 'ul'; items: InlineSpan[][] }
  | { kind: 'ol'; items: InlineSpan[][] }
  | { kind: 'callout'; spans: InlineSpan[] }
  | { kind: 'paragraph'; spans: InlineSpan[] }

const route = useRoute()
const { locale, t, tr } = useLocale()
const { isAdmin, isManagement } = useAuthSession()
const toast = useToast()

const activeTab = ref<'wiki' | 'tickets'>(route.query.tab === 'tickets' ? 'tickets' : 'wiki')
const wikiSearch = ref(
  route.query.tab !== 'tickets' && typeof route.query.search === 'string' ? route.query.search : '',
)
const ticketSearch = ref(
  route.query.tab === 'tickets' && typeof route.query.search === 'string' ? route.query.search : '',
)

watch(
  () => [route.query.tab, route.query.search],
  ([tabVal, searchVal]) => {
    if (tabVal === 'wiki' || tabVal === 'tickets') activeTab.value = tabVal
    if (typeof searchVal === 'string') {
      if (activeTab.value === 'tickets') ticketSearch.value = searchVal
      else wikiSearch.value = searchVal
    }
  },
)
const wikiCategory = ref<string>('all')
const articles = ref<WikiArticle[]>([])
const tickets = ref<TicketRow[]>([])
const loading = ref(true)
const selectedArticle = ref<WikiArticle | null>(null)
const articleModalOpen = ref(false)
const articleFormOpen = ref(false)
const editingArticle = ref(false)
const editingArticleId = ref<string | null>(null)
const savingArticle = ref(false)
const deleteArticleOpen = ref(false)
const deleteArticleTarget = ref<WikiArticle | null>(null)
const deletingArticle = ref(false)
const articleForm = reactive({
  slug: '',
  category: 'workflow' as WikiCategory,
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
  { label: t('support.catWorkflow'), value: 'workflow' as WikiCategory },
  { label: t('support.catLecturers'), value: 'lecturers' as WikiCategory },
  { label: t('support.catCompanies'), value: 'companies' as WikiCategory },
  { label: t('support.catBilling'), value: 'billing' as WikiCategory },
  { label: t('support.catImportExport'), value: 'import_export' as WikiCategory },
])
const categoryCount = (cat: WikiCategory): number =>
  articles.value.filter((a) => a.category === cat).length
const ticketCategoryItems = computed(() => [
  { label: tr('Kurs', 'Course'), value: 'course' },
  { label: tr('Abrechnung', 'Billing'), value: 'billing' },
  { label: tr('Technisch', 'Technical'), value: 'technical' },
  { label: 'Account', value: 'account' },
])
const priorityItems = computed(() => [
  { label: 'Normal', value: 'normal' },
  { label: tr('Hoch', 'High'), value: 'high' },
])

const spanTag = (k: InlineSpan['kind']) =>
  k === 'bold' ? 'strong' : k === 'code' ? 'code' : 'span'
const spanCls = (k: InlineSpan['kind']) =>
  k === 'code'
    ? 'font-mono-num rounded-md bg-[var(--lum-surface-muted)] px-1.5 py-0.5 text-xs text-[var(--lum-primary)]'
    : k === 'bold'
      ? 'font-semibold'
      : ''

function parseInlineSpans(raw: string): InlineSpan[] {
  const parts = raw
    .split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
    .filter(Boolean)
    .map((tok): InlineSpan =>
      tok.startsWith('**')
        ? { kind: 'bold', text: tok.slice(2, -2) }
        : tok.startsWith('`')
          ? { kind: 'code', text: tok.slice(1, -1) }
          : { kind: 'text', text: tok },
    )
  return parts.length > 0 ? parts : [{ kind: 'text', text: raw }]
}

function parseWikiBody(body: string): WikiBlock[] {
  const blocks: WikiBlock[] = []
  let ul: InlineSpan[][] = []
  let ol: InlineSpan[][] = []
  const flush = () => {
    if (ul.length) blocks.push({ kind: 'ul', items: ul })
    if (ol.length) blocks.push({ kind: 'ol', items: ol })
    ul = []
    ol = []
  }
  for (const rawLine of body.replace(/\r\n/g, '\n').split('\n')) {
    const line = rawLine.trim()
    if (!line) {
      flush()
    } else if (line.startsWith('### ')) {
      flush()
      blocks.push({ kind: 'heading', level: 3, spans: parseInlineSpans(line.slice(4).trim()) })
    } else if (line.startsWith('## ') || line.startsWith('# ')) {
      flush()
      blocks.push({
        kind: 'heading',
        level: 2,
        spans: parseInlineSpans(line.replace(/^#{1,2}\s+/, '').trim()),
      })
    } else if (/^[-•*]\s+/.test(line)) {
      if (ol.length) flush()
      ul.push(parseInlineSpans(line.replace(/^[-•*]\s+/, '').trim()))
    } else if (/^\d+[.)]\s+/.test(line)) {
      if (ul.length) flush()
      ol.push(parseInlineSpans(line.replace(/^\d+[.)]\s+/, '').trim()))
    } else if (line.startsWith('> ')) {
      flush()
      blocks.push({ kind: 'callout', spans: parseInlineSpans(line.slice(2).trim()) })
    } else {
      flush()
      blocks.push({ kind: 'paragraph', spans: parseInlineSpans(line) })
    }
  }
  flush()
  return blocks
}

const selectedArticleBlocks = computed<WikiBlock[]>(() =>
  selectedArticle.value
    ? parseWikiBody(
        locale.value === 'en' ? selectedArticle.value.bodyEn : selectedArticle.value.bodyDe,
      )
    : [],
)

async function loadWiki() {
  try {
    const wRes = await $fetch<WikiArticle[]>('/api/wiki')
    articles.value = Array.isArray(wRes) ? wRes : []
  } catch {
    articles.value = []
  }
}

async function loadTickets() {
  try {
    const tRes = await $fetch<TicketRow[]>('/api/support/tickets')
    tickets.value = Array.isArray(tRes) ? tRes : []
  } catch {
    tickets.value = []
  }
}

async function loadData() {
  loading.value = true
  try {
    await Promise.all([loadWiki(), loadTickets()])
  } finally {
    loading.value = false
  }
}

onMounted(loadData)

const filteredArticles = computed(() => {
  const q = wikiSearch.value.trim().toLowerCase()
  return articles.value.filter(
    (a) =>
      (wikiCategory.value === 'all' || a.category === wikiCategory.value) &&
      (!q ||
        [a.titleDe, a.titleEn, a.summaryDe, a.summaryEn, a.bodyDe, a.bodyEn].some((s) =>
          s.toLowerCase().includes(q),
        )),
  )
})

const filteredTickets = computed(() => {
  const q = ticketSearch.value.trim().toLowerCase()
  if (!q) return tickets.value
  return tickets.value.filter((tk) =>
    [
      tk.ticketCode,
      tk.subject,
      tk.authorName,
      tk.assignedToName ?? '',
      tk.category,
      tk.status,
    ].some((s) => s.toLowerCase().includes(q)),
  )
})

const wikiFilterChips = computed(() => [
  { label: t('common.all'), value: 'all', count: articles.value.length },
  ...wikiCategoryItems.value.map((c) => ({ ...c, count: categoryCount(c.value) })),
])

const tdBase =
  'border-y border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-4 py-3 transition-colors group-hover:bg-[var(--lum-accent)]/25'
const ticketKpis = computed(() => [
  {
    label: t('statuses.open'),
    value: tickets.value.filter((tk) => tk.status === 'open').length,
    icon: 'i-lucide-clock',
    tone: 'yellow' as const,
  },
  {
    label: t('statuses.in_progress'),
    value: tickets.value.filter((tk) => tk.status === 'in_progress').length,
    icon: 'i-lucide-activity',
    tone: 'sky' as const,
  },
  {
    label: t('statuses.resolved'),
    value: tickets.value.filter((tk) => tk.status === 'resolved' || tk.status === 'closed').length,
    icon: 'i-lucide-check-circle',
    tone: 'mint' as const,
  },
])
const ticketCols = computed(() =>
  [
    { key: 'id', label: 'ID', show: true, right: false },
    { key: 'sub', label: t('support.ticketSubject'), show: true, right: false },
    { key: 'act', label: t('logs.actor'), show: isManagement.value, right: false },
    { key: 'asg', label: tr('Zuständig', 'Assigned'), show: true, right: false },
    { key: 'pri', label: t('support.ticketPriority'), show: true, right: false },
    { key: 'st', label: t('common.status'), show: true, right: false },
    { key: 'rep', label: tr('Antworten', 'Replies'), show: true, right: true },
  ].filter((c) => c.show),
)

const WIKI_ICONS: Record<WikiCategory, string> = {
  workflow: 'i-lucide-layers',
  lecturers: 'i-lucide-graduation-cap',
  companies: 'i-lucide-building-2',
  billing: 'i-lucide-wallet',
  import_export: 'i-lucide-arrow-left-right',
}
const wikiCategoryIcon = (cat: WikiCategory): string => WIKI_ICONS[cat] ?? 'i-lucide-book-open'
const wikiCategoryLabel = (cat: WikiCategory): string =>
  wikiCategoryItems.value.find((i) => i.value === cat)?.label ?? cat.replace('_', ' ')

const STATUS_TONES: Record<TicketStatus, LuminoviaTone> = {
  open: 'yellow',
  in_progress: 'sky',
  resolved: 'mint',
  closed: 'slate',
}
const ticketStatusTone = (status: TicketStatus): LuminoviaTone => STATUS_TONES[status] ?? 'slate'

function openArticle(article: WikiArticle) {
  selectedArticle.value = article
  articleModalOpen.value = true
}

function openArticleForm(a?: WikiArticle) {
  if (a) articleModalOpen.value = false
  Object.assign(articleForm, {
    slug: a?.slug ?? '',
    category: a?.category ?? 'workflow',
    titleDe: a?.titleDe ?? '',
    titleEn: a?.titleEn ?? '',
    summaryDe: a?.summaryDe ?? '',
    summaryEn: a?.summaryEn ?? '',
    bodyDe: a?.bodyDe ?? '',
    bodyEn: a?.bodyEn ?? '',
    sortOrder: a?.sortOrder ?? 10,
  })
  editingArticle.value = Boolean(a)
  editingArticleId.value = a?.id ?? null
  articleFormOpen.value = true
}

async function saveArticle() {
  savingArticle.value = true
  try {
    const payload = {
      slug: articleForm.slug.trim().toLowerCase(),
      category: articleForm.category,
      titleDe: articleForm.titleDe.trim(),
      titleEn: articleForm.titleEn.trim(),
      summaryDe: articleForm.summaryDe.trim(),
      summaryEn: articleForm.summaryEn.trim(),
      bodyDe: articleForm.bodyDe.trim(),
      bodyEn: articleForm.bodyEn.trim(),
      sortOrder: Number(articleForm.sortOrder) || 0,
    }
    const url =
      editingArticle.value && editingArticleId.value
        ? `/api/wiki/${editingArticleId.value}`
        : '/api/wiki'
    await $fetch(url, { method: editingArticle.value ? 'PUT' : 'POST', body: payload })
    clearGlobalSearchCache()
    toast.add({ color: 'success', title: tr('Wiki-Artikel gespeichert.', 'Wiki article saved.') })
    articleFormOpen.value = false
    await loadWiki()
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    savingArticle.value = false
  }
}

function askDeleteArticle(article: WikiArticle) {
  deleteArticleTarget.value = article
  deleteArticleOpen.value = true
}

async function confirmDeleteArticle() {
  if (!deleteArticleTarget.value || !isAdmin.value) return
  deletingArticle.value = true
  try {
    await $fetch(`/api/wiki/${deleteArticleTarget.value.id}`, { method: 'DELETE' })
    clearGlobalSearchCache()
    toast.add({ color: 'success', title: tr('Artikel gelöscht.', 'Article deleted.') })
    deleteArticleOpen.value = false
    articleModalOpen.value = false
    await loadWiki()
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    deletingArticle.value = false
  }
}

function openTicket(id: string) {
  selectedTicketId.value = id
  ticketSlideoverOpen.value = true
}

function openNewTicket() {
  Object.assign(ticketForm, { subject: '', category: 'course', priority: 'normal', body: '' })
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
    clearGlobalSearchCache()
    toast.add({ color: 'success', title: tr('Support-Ticket eröffnet.', 'Support ticket opened.') })
    newTicketOpen.value = false
    await loadTickets()
    openTicket(created.id)
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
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
          v-if="activeTab === 'tickets' || isManagement"
          class="btn-brand-gradient rounded-full px-5"
          icon="i-lucide-plus"
          @click="activeTab === 'tickets' ? openNewTicket() : openArticleForm()"
        >
          {{ activeTab === 'tickets' ? t('support.newTicket') : t('support.newArticle') }}
        </UButton>
      </template>
    </PageHeroBanner>

    <!-- Segmented Pill Tabs -->
    <div class="lum-glass-panel inline-flex flex-wrap items-center gap-1 rounded-full p-1.5">
      <button
        v-for="tb in [
          { id: 'wiki' as const, label: t('support.tabWiki'), count: articles.length },
          { id: 'tickets' as const, label: t('support.tabTickets'), count: tickets.length },
        ]"
        :key="tb.id"
        type="button"
        class="cursor-pointer rounded-full px-4 py-2 text-xs font-semibold transition-all"
        :class="
          activeTab === tb.id
            ? 'bg-[var(--lum-accent)] text-[var(--lum-primary)] shadow-xs'
            : 'text-[var(--lum-muted)] hover:bg-[var(--lum-surface-muted)] hover:text-[var(--lum-fg)]'
        "
        @click="activeTab = tb.id"
      >
        {{ tb.label }} ({{ tb.count }})
      </button>
    </div>

    <!-- Wiki Tab -->
    <template v-if="activeTab === 'wiki'">
      <search
        class="lum-glass-panel flex flex-col gap-3.5 rounded-3xl p-4 lg:flex-row lg:items-center lg:justify-between"
      >
        <div class="flex w-full items-center gap-2 lg:max-w-sm">
          <UInput
            v-model="wikiSearch"
            icon="i-lucide-search"
            :placeholder="t('common.search')"
            class="w-full"
            :ui="{ base: 'rounded-full' }"
          />
          <UButton
            v-if="wikiSearch"
            color="neutral"
            variant="ghost"
            size="xs"
            icon="i-lucide-x"
            class="rounded-full"
            :aria-label="t('common.reset')"
            @click="wikiSearch = ''"
          />
        </div>
        <div class="flex flex-wrap items-center gap-1.5">
          <button
            v-for="chip in wikiFilterChips"
            :key="chip.value"
            type="button"
            class="cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all"
            :class="
              wikiCategory === chip.value
                ? 'border-[var(--lum-primary)] bg-[var(--lum-accent)] text-[var(--lum-primary)] shadow-xs'
                : 'lum-glass-pill text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
            "
            @click="wikiCategory = chip.value"
          >
            {{ chip.label }}
            <span class="font-mono-num ml-1 opacity-75">({{ chip.count }})</span>
          </button>
        </div>
      </search>

      <EmptyStateCard
        v-if="!loading && filteredArticles.length === 0"
        icon="i-lucide-book-open"
        :title="t('support.noArticles')"
        tone="slate"
      />
      <div v-else class="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3">
        <button
          v-for="article in filteredArticles"
          :key="article.id"
          type="button"
          :class="`tone-${article.tone}`"
          class="group surface-bento surface-bento-interactive relative flex h-full w-full cursor-pointer flex-col justify-between gap-4 overflow-hidden rounded-3xl p-6 text-left"
          @click="openArticle(article)"
        >
          <div class="relative space-y-3">
            <div class="flex items-center justify-between gap-3">
              <ToneAvatarOrb
                :icon="wikiCategoryIcon(article.category)"
                :tone="article.tone"
                size="md"
              />
              <span
                :class="`tone-${article.tone}`"
                class="lum-pill-tone inline-flex rounded-full px-3 py-1 text-xs font-semibold tracking-wide uppercase"
              >
                {{ wikiCategoryLabel(article.category) }}
              </span>
            </div>
            <h2
              class="font-display text-base leading-snug font-bold text-[var(--lum-fg)] sm:text-lg"
            >
              {{ locale === 'en' ? article.titleEn : article.titleDe }}
            </h2>
            <p class="line-clamp-3 text-sm leading-relaxed text-[var(--lum-muted)]">
              {{ locale === 'en' ? article.summaryEn : article.summaryDe }}
            </p>
          </div>
          <span
            class="lum-pill-tone relative inline-flex w-fit items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-transform group-hover:translate-x-0.5"
          >
            {{ tr('Artikel lesen', 'Read article') }}
            <UIcon name="i-lucide-arrow-up-right" class="size-3.5" aria-hidden="true" />
          </span>
        </button>
      </div>
    </template>

    <!-- Tickets Tab -->
    <template v-else>
      <div class="grid grid-cols-1 gap-3.5 sm:gap-4 @xl:grid-cols-3">
        <KpiToneTile
          v-for="kpi in ticketKpis"
          :key="kpi.label"
          :label="kpi.label"
          :value="kpi.value"
          :icon="kpi.icon"
          :tone="kpi.tone"
          mono
        />
      </div>

      <search
        v-if="tickets.length > 0 || ticketSearch"
        class="lum-glass-panel flex flex-col gap-3 rounded-3xl p-4 sm:flex-row sm:items-center sm:justify-between"
      >
        <div class="flex w-full items-center gap-2 sm:max-w-sm">
          <UInput
            v-model="ticketSearch"
            icon="i-lucide-search"
            :placeholder="t('common.search')"
            class="w-full"
            :ui="{ base: 'rounded-full' }"
          />
          <UButton
            v-if="ticketSearch"
            color="neutral"
            variant="ghost"
            size="xs"
            icon="i-lucide-x"
            class="rounded-full"
            :aria-label="t('common.reset')"
            @click="ticketSearch = ''"
          />
        </div>
      </search>

      <EmptyStateCard
        v-if="!loading && tickets.length === 0"
        icon="i-lucide-life-buoy"
        :title="t('support.noTickets')"
        tone="lilac"
      >
        <template #action>
          <UButton color="primary" icon="i-lucide-plus" class="rounded-full" @click="openNewTicket">
            {{ t('support.newTicket') }}
          </UButton>
        </template>
      </EmptyStateCard>

      <EmptyStateCard
        v-else-if="!loading && filteredTickets.length === 0"
        icon="i-lucide-search-x"
        :title="t('common.noResults')"
        tone="slate"
      />

      <div
        v-else
        tabindex="0"
        role="region"
        :aria-label="t('support.tabTickets')"
        class="lum-table-region lum-card overflow-x-auto rounded-3xl p-3 sm:p-4"
      >
        <div class="rounded-2xl bg-[var(--lum-surface)] p-2 sm:p-3">
          <table class="w-full min-w-[740px] border-separate border-spacing-y-2 text-left text-sm">
            <thead>
              <tr>
                <th
                  v-for="col in ticketCols"
                  :key="col.key"
                  scope="col"
                  class="px-4 py-2 text-xs font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
                  :class="col.right ? 'text-right' : ''"
                >
                  {{ col.label }}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="tk in filteredTickets"
                :key="tk.id"
                class="group cursor-pointer"
                @click="openTicket(tk.id)"
              >
                <td
                  :class="`${tdBase} font-mono-num border-l text-xs font-semibold whitespace-nowrap text-[var(--lum-primary)] first:rounded-l-2xl`"
                >
                  <button
                    type="button"
                    class="cursor-pointer font-semibold text-[var(--lum-primary)] hover:underline focus-visible:ring-2 focus-visible:ring-[var(--lum-primary)] focus-visible:outline-none"
                    @click.stop="openTicket(tk.id)"
                  >
                    {{ tk.ticketCode }}
                  </button>
                </td>
                <td :class="tdBase">
                  <div class="flex items-center gap-3">
                    <ToneAvatarOrb
                      icon="i-lucide-message-square"
                      :tone="ticketStatusTone(tk.status)"
                      size="sm"
                    />
                    <span class="font-semibold text-[var(--lum-fg)]">{{ tk.subject }}</span>
                  </div>
                </td>
                <td v-if="isManagement" :class="`${tdBase} text-xs text-[var(--lum-muted)]`">
                  <div class="flex items-center gap-2">
                    <ToneAvatarOrb
                      :name="tk.authorName"
                      :avatar-file-id="tk.authorAvatarFileId ?? null"
                      size="sm"
                    />
                    <span>{{ tk.authorName }}</span>
                  </div>
                </td>
                <td :class="`${tdBase} text-xs`">
                  <span
                    v-if="tk.assignedToName"
                    class="tone-lilac lum-pill-tone inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap"
                  >
                    <UIcon name="i-lucide-user-check" class="size-3" aria-hidden="true" />
                    {{ tk.assignedToName }}
                  </span>
                  <span v-else class="text-[var(--lum-muted)]">—</span>
                </td>
                <td :class="tdBase">
                  <UBadge
                    :color="tk.priority === 'high' ? 'error' : 'neutral'"
                    variant="subtle"
                    size="xs"
                    class="rounded-full"
                  >
                    {{ tk.priority === 'high' ? tr('Hoch', 'High') : 'Normal' }}
                  </UBadge>
                </td>
                <td :class="tdBase"><CourseStatusBadge :status="tk.status" /></td>
                <td
                  :class="`${tdBase} font-mono-num border-r text-right text-xs text-[var(--lum-muted)] last:rounded-r-2xl`"
                >
                  {{ tk.messageCount }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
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
          class="lum-scrollbar max-h-[65vh] space-y-3.5 overflow-y-auto pr-1 text-sm leading-relaxed text-[var(--lum-fg)]"
        >
          <div class="flex flex-wrap items-center gap-2 pb-1">
            <span
              :class="`tone-${selectedArticle.tone}`"
              class="lum-pill-tone inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold uppercase"
            >
              <UIcon
                :name="wikiCategoryIcon(selectedArticle.category)"
                class="size-3.5"
                aria-hidden="true"
              />
              {{ wikiCategoryLabel(selectedArticle.category) }}
            </span>
            <span class="font-mono-num text-xs text-[var(--lum-muted)]">{{
              selectedArticle.slug
            }}</span>
          </div>

          <template v-for="(block, bIdx) in selectedArticleBlocks" :key="bIdx">
            <component
              :is="block.kind"
              v-if="block.kind === 'ul' || block.kind === 'ol'"
              role="list"
              class="space-y-1.5 pl-5 text-sm text-[var(--lum-fg)]"
              :class="block.kind === 'ul' ? 'list-disc' : 'list-decimal'"
            >
              <li v-for="(item, iIdx) in block.items" :key="iIdx">
                <component
                  :is="spanTag(sp.kind)"
                  v-for="(sp, sIdx) in item"
                  :key="sIdx"
                  :class="spanCls(sp.kind)"
                  >{{ sp.text }}</component
                >
              </li>
            </component>
            <component
              :is="
                block.kind === 'heading'
                  ? block.level === 2
                    ? 'h3'
                    : 'h4'
                  : block.kind === 'callout'
                    ? 'div'
                    : 'p'
              "
              v-else
              :class="
                block.kind === 'heading'
                  ? `font-display pt-2 font-bold text-[var(--lum-fg)] ${block.level === 2 ? 'text-base' : 'text-sm'}`
                  : block.kind === 'callout'
                    ? 'lum-subtile rounded-2xl border-l-4 border-l-[var(--lum-primary)] px-4 py-3 text-xs leading-relaxed'
                    : ''
              "
            >
              <component
                :is="spanTag(sp.kind)"
                v-for="(sp, sIdx) in block.spans"
                :key="sIdx"
                :class="spanCls(sp.kind)"
                >{{ sp.text }}</component
              >
            </component>
          </template>
        </div>
      </template>
      <template #footer>
        <div class="flex w-full items-center justify-between gap-2">
          <div v-if="isManagement && selectedArticle" class="flex items-center gap-2">
            <UButton
              color="primary"
              variant="soft"
              size="sm"
              icon="i-lucide-pencil"
              @click="openArticleForm(selectedArticle)"
              >{{ t('common.edit') }}</UButton
            >
            <UButton
              v-if="isAdmin"
              color="error"
              variant="soft"
              size="sm"
              icon="i-lucide-trash-2"
              @click="askDeleteArticle(selectedArticle)"
              >{{ t('common.delete') }}</UButton
            >
          </div>
          <div v-else />
          <UButton color="neutral" variant="outline" @click="articleModalOpen = false">{{
            t('common.close')
          }}</UButton>
        </div>
      </template>
    </UModal>

    <!-- Management Create / Edit Wiki Article Modal -->
    <UModal
      v-model:open="articleFormOpen"
      :title="
        editingArticle
          ? tr('Wiki-Artikel bearbeiten', 'Edit wiki article')
          : t('support.newArticle')
      "
      :ui="{ content: 'sm:max-w-2xl' }"
    >
      <template #body>
        <div class="space-y-3">
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <UFormField label="Slug" required
              ><UInput
                v-model="articleForm.slug"
                class="font-mono-num w-full"
                placeholder="my-guide"
            /></UFormField>
            <UFormField :label="t('support.ticketCategory')"
              ><USelect
                v-model="articleForm.category"
                :items="wikiCategoryItems"
                value-key="value"
                class="w-full"
            /></UFormField>
          </div>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <UFormField label="Titel (DE)" required
              ><UInput v-model="articleForm.titleDe" class="w-full"
            /></UFormField>
            <UFormField label="Title (EN)" required
              ><UInput v-model="articleForm.titleEn" class="w-full"
            /></UFormField>
          </div>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <UFormField label="Kurzbeschreibung (DE)" required
              ><UInput v-model="articleForm.summaryDe" class="w-full"
            /></UFormField>
            <UFormField label="Summary (EN)" required
              ><UInput v-model="articleForm.summaryEn" class="w-full"
            /></UFormField>
          </div>
          <UFormField label="Inhalt (DE)" required
            ><UTextarea v-model="articleForm.bodyDe" :rows="5" class="w-full"
          /></UFormField>
          <UFormField label="Content (EN)" required
            ><UTextarea v-model="articleForm.bodyEn" :rows="5" class="w-full"
          /></UFormField>
        </div>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="outline" @click="articleFormOpen = false">{{
            t('common.cancel')
          }}</UButton>
          <UButton color="primary" :loading="savingArticle" @click="saveArticle">{{
            t('common.save')
          }}</UButton>
        </div>
      </template>
    </UModal>

    <!-- Open Ticket Modal -->
    <UModal v-model:open="newTicketOpen" :title="t('support.newTicket')">
      <template #body>
        <div class="space-y-4">
          <UFormField :label="t('support.ticketSubject')" required
            ><UInput v-model="ticketForm.subject" class="w-full"
          /></UFormField>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <UFormField :label="t('support.ticketCategory')"
              ><USelect
                v-model="ticketForm.category"
                :items="ticketCategoryItems"
                value-key="value"
                class="w-full"
            /></UFormField>
            <UFormField :label="t('support.ticketPriority')"
              ><USelect
                v-model="ticketForm.priority"
                :items="priorityItems"
                value-key="value"
                class="w-full"
            /></UFormField>
          </div>
          <UFormField :label="t('support.ticketMessage')" required
            ><UTextarea v-model="ticketForm.body" :rows="4" class="w-full"
          /></UFormField>
        </div>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="outline" @click="newTicketOpen = false">{{
            t('common.cancel')
          }}</UButton>
          <UButton color="primary" :loading="creatingTicket" @click="submitTicket">{{
            t('common.create')
          }}</UButton>
        </div>
      </template>
    </UModal>

    <SupportTicketSlideover
      v-model:open="ticketSlideoverOpen"
      :ticket-id="selectedTicketId"
      @updated="loadTickets"
    />

    <ConfirmActionModal
      v-model:open="deleteArticleOpen"
      :title="t('common.confirmDeleteTitle')"
      :description="t('common.confirmDeleteDesc')"
      danger
      :loading="deletingArticle"
      @confirm="confirmDeleteArticle"
    />
  </div>
</template>
