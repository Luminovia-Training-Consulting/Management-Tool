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
          class="btn-brand-gradient"
          icon="i-lucide-plus"
          @click="openCreateArticle"
        >
          {{ t('support.newArticle') }}
        </UButton>
        <UButton
          v-else-if="activeTab === 'tickets'"
          class="btn-brand-gradient"
          icon="i-lucide-plus"
          @click="openNewTicket"
        >
          {{ t('support.newTicket') }}
        </UButton>
      </template>
    </PageHeroBanner>

    <!-- Tabs -->
    <div
      class="flex items-center gap-1.5 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] p-1.5"
    >
      <button
        type="button"
        class="cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold transition-colors"
        :class="
          activeTab === 'wiki'
            ? 'bg-[var(--lum-accent)] text-[var(--lum-primary)]'
            : 'text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
        "
        @click="activeTab = 'wiki'"
      >
        {{ t('support.tabWiki') }} ({{ articles.length }})
      </button>
      <button
        type="button"
        class="cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold transition-colors"
        :class="
          activeTab === 'tickets'
            ? 'bg-[var(--lum-accent)] text-[var(--lum-primary)]'
            : 'text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
        "
        @click="activeTab = 'tickets'"
      >
        {{ t('support.tabTickets') }} ({{ tickets.length }})
      </button>
    </div>

    <!-- Wiki Tab -->
    <template v-if="activeTab === 'wiki'">
      <div class="lum-card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <UInput
          v-model="wikiSearch"
          icon="i-lucide-search"
          :placeholder="t('common.search')"
          class="w-full sm:max-w-sm"
        />
        <div class="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            class="cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold"
            :class="
              wikiCategory === 'all'
                ? 'border-[var(--lum-primary)] bg-[var(--lum-accent)] text-[var(--lum-primary)]'
                : 'border-[var(--lum-hairline)] text-[var(--lum-muted)]'
            "
            @click="wikiCategory = 'all'"
          >
            {{ t('common.all') }}
          </button>
          <button
            v-for="cat in wikiCategoryItems"
            :key="cat.value"
            type="button"
            class="cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold"
            :class="
              wikiCategory === cat.value
                ? 'border-[var(--lum-primary)] bg-[var(--lum-accent)] text-[var(--lum-primary)]'
                : 'border-[var(--lum-hairline)] text-[var(--lum-muted)]'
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
      <div v-else class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        <button
          v-for="article in filteredArticles"
          :key="article.id"
          type="button"
          :class="`tone-${article.tone}`"
          class="lum-card lum-card-interactive flex h-full w-full cursor-pointer flex-col justify-between gap-3 border-t-[3px] border-t-[var(--tone)] p-5 text-left"
          @click="openArticle(article)"
        >
          <div class="space-y-2">
            <span
              class="lum-pill-tone inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase"
            >
              {{ article.category.replace('_', ' ') }}
            </span>
            <h2 class="font-display text-base font-bold text-[var(--lum-fg)]">
              {{ locale === 'en' ? article.titleEn : article.titleDe }}
            </h2>
            <p class="line-clamp-3 text-xs leading-relaxed text-[var(--lum-muted)]">
              {{ locale === 'en' ? article.summaryEn : article.summaryDe }}
            </p>
          </div>
          <span
            class="inline-flex items-center gap-1 text-xs font-semibold text-[var(--lum-primary)]"
          >
            {{ locale === 'en' ? 'Read article' : 'Artikel lesen' }}
            <UIcon name="i-lucide-chevron-right" class="size-3.5" />
          </span>
        </button>
      </div>
    </template>

    <!-- Tickets Tab -->
    <template v-else>
      <EmptyStateCard
        v-if="!loading && tickets.length === 0"
        icon="i-lucide-life-buoy"
        :title="t('support.noTickets')"
        tone="slate"
      >
        <template #action>
          <UButton color="primary" icon="i-lucide-plus" @click="openNewTicket">
            {{ t('support.newTicket') }}
          </UButton>
        </template>
      </EmptyStateCard>

      <div
        v-else
        tabindex="0"
        role="region"
        :aria-label="t('support.tabTickets')"
        class="lum-table-region lum-card"
      >
        <table class="w-full min-w-[680px] border-collapse text-left text-sm">
          <thead class="border-b border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)]">
            <tr>
              <th class="px-4 py-3 text-xs font-semibold text-[var(--lum-muted)] uppercase">ID</th>
              <th class="px-4 py-3 text-xs font-semibold text-[var(--lum-muted)] uppercase">
                {{ t('support.ticketSubject') }}
              </th>
              <th
                v-if="isAdmin"
                class="px-4 py-3 text-xs font-semibold text-[var(--lum-muted)] uppercase"
              >
                {{ t('logs.actor') }}
              </th>
              <th class="px-4 py-3 text-xs font-semibold text-[var(--lum-muted)] uppercase">
                {{ t('support.ticketPriority') }}
              </th>
              <th class="px-4 py-3 text-xs font-semibold text-[var(--lum-muted)] uppercase">
                {{ t('common.status') }}
              </th>
              <th
                class="px-4 py-3 text-right text-xs font-semibold text-[var(--lum-muted)] uppercase"
              >
                {{ locale === 'en' ? 'Replies' : 'Antworten' }}
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[var(--lum-hairline)]">
            <tr
              v-for="tk in tickets"
              :key="tk.id"
              class="cursor-pointer transition-colors hover:bg-[var(--lum-surface-muted)]/70"
              @click="openTicket(tk.id)"
            >
              <td class="font-mono-num px-4 py-3 text-xs font-semibold text-[var(--lum-primary)]">
                {{ tk.ticketCode }}
              </td>
              <td class="px-4 py-3 font-semibold text-[var(--lum-fg)]">{{ tk.subject }}</td>
              <td v-if="isAdmin" class="px-4 py-3 text-xs text-[var(--lum-muted)]">
                {{ tk.authorName }}
              </td>
              <td class="px-4 py-3">
                <UBadge
                  :color="tk.priority === 'high' ? 'error' : 'neutral'"
                  variant="subtle"
                  size="xs"
                >
                  {{ tk.priority === 'high' ? (locale === 'en' ? 'High' : 'Hoch') : 'Normal' }}
                </UBadge>
              </td>
              <td class="px-4 py-3">
                <CourseStatusBadge :status="tk.status" />
              </td>
              <td class="font-mono-num px-4 py-3 text-right text-xs text-[var(--lum-muted)]">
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
      :title="t('support.newArticle')"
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
