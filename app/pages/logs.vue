<script setup lang="ts">
import type { LuminoviaTone } from '#shared/schemas/common'
import { formatApiError } from '~/utils/error'

interface AuditChangeItem {
  field: string
  before: unknown
  after: unknown
}

interface AuditLogRow {
  id: string
  actorEmail: string
  actorRole: string
  actorAvatarFileId?: string | null
  action: string
  entityType: string
  entityId: string
  summary: string
  details?: { changes?: AuditChangeItem[] } | Record<string, unknown> | null
  createdAt: string
}

interface JobRow {
  id: string
  type: string
  payload: { to?: string; subject?: string }
  status: 'pending' | 'processing' | 'completed' | 'failed'
  attempts: number
  maxAttempts: number
  lastError: string | null
  createdAt: string
}

interface JobCounts {
  pending: number
  processing: number
  completed: number
  failed: number
  total: number
}

const { locale, t } = useLocale()
const { isAdmin, isManagement } = useAuthSession()
const toast = useToast()

const activeTab = ref<'audit' | 'jobs'>('audit')
const loading = ref(true)
const flushing = ref(false)
const retryingJobId = ref<string | null>(null)
const deletingJobId = ref<string | null>(null)
const deleteJobTarget = ref<JobRow | null>(null)
const deleteJobModalOpen = ref(false)
const auditLogs = ref<AuditLogRow[]>([])
const jobs = ref<JobRow[]>([])
const counts = ref<JobCounts>({ pending: 0, processing: 0, completed: 0, failed: 0, total: 0 })

function auditEntityTone(entityType: string): LuminoviaTone {
  const key = entityType.toLowerCase()
  if (key.includes('course') || key.includes('template')) return 'blue'
  if (key.includes('invoice') || key.includes('finance') || key.includes('system')) return 'mint'
  if (key.includes('rating')) return 'yellow'
  if (key.includes('user') || key.includes('company') || key.includes('lecturer')) return 'sky'
  return 'slate'
}

function auditEntityIcon(entityType: string): string {
  const key = entityType.toLowerCase()
  if (key.includes('template')) return 'i-lucide-bookmark-plus'
  if (key.includes('course')) return 'i-lucide-book-open'
  if (key.includes('invoice') || key.includes('finance')) return 'i-lucide-wallet'
  if (key.includes('rating')) return 'i-lucide-star'
  if (key.includes('company')) return 'i-lucide-building-2'
  if (key.includes('user') || key.includes('lecturer')) return 'i-lucide-user'
  if (key.includes('import')) return 'i-lucide-arrow-left-right'
  if (key.includes('wiki')) return 'i-lucide-book-text'
  if (key.includes('ticket') || key.includes('support')) return 'i-lucide-message-square'
  if (key.includes('system')) return 'i-lucide-badge-check'
  return 'i-lucide-activity'
}

function getDiffChanges(entry: AuditLogRow): AuditChangeItem[] {
  const raw = entry.details && typeof entry.details === 'object' ? entry.details.changes : null
  return Array.isArray(raw) ? (raw as AuditChangeItem[]) : []
}

async function loadLogs() {
  if (!isManagement.value) {
    loading.value = false
    return
  }
  loading.value = true
  try {
    const res = await $fetch<{ logs: AuditLogRow[]; jobs: JobRow[]; jobCounts: JobCounts }>(
      '/api/admin/logs',
    )
    auditLogs.value = Array.isArray(res?.logs) ? res.logs : []
    jobs.value = Array.isArray(res?.jobs) ? res.jobs : []
    counts.value = res?.jobCounts ?? {
      pending: 0,
      processing: 0,
      completed: 0,
      failed: 0,
      total: 0,
    }
  } catch {
    auditLogs.value = []
    jobs.value = []
    counts.value = { pending: 0, processing: 0, completed: 0, failed: 0, total: 0 }
  } finally {
    loading.value = false
  }
}

onMounted(loadLogs)

async function flushOutbox() {
  flushing.value = true
  try {
    const res = await $fetch<{
      result?: { completed?: number; failed?: number }
      completed?: number
      failed?: number
    }>('/api/admin/jobs-flush', { method: 'POST' })
    toast.add({
      color: 'success',
      title: t('logs.flushed', {
        completed: res?.result?.completed ?? res?.completed ?? 0,
        failed: res?.result?.failed ?? res?.failed ?? 0,
      }),
    })
    await loadLogs()
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    flushing.value = false
  }
}

async function retryJob(job: JobRow) {
  retryingJobId.value = job.id
  try {
    await $fetch(`/api/admin/jobs/${job.id}/retry`, { method: 'POST' })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Job queued for retry.' : 'Job erneut eingereiht.',
    })
    await loadLogs()
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    retryingJobId.value = null
  }
}

function promptDeleteJob(job: JobRow) {
  deleteJobTarget.value = job
  deleteJobModalOpen.value = true
}

async function confirmDeleteJob() {
  const job = deleteJobTarget.value
  if (!job) return
  deletingJobId.value = job.id
  try {
    await $fetch(`/api/admin/jobs/${job.id}`, { method: 'DELETE' })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Job deleted.' : 'Job gelöscht.',
    })
    deleteJobModalOpen.value = false
    deleteJobTarget.value = null
    await loadLogs()
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    deletingJobId.value = null
  }
}
</script>

<template>
  <div class="space-y-6">
    <PageHeroBanner
      :eyebrow="t('logs.eyebrow')"
      :title="t('logs.title')"
      :subtitle="t('logs.subtitle')"
      tone="slate"
    >
      <template v-if="isManagement" #actions>
        <UButton
          to="/api/export/logs"
          external
          color="neutral"
          variant="outline"
          icon="i-lucide-file-down"
          class="rounded-full bg-[var(--lum-surface)]/80 px-4"
        >
          JSON
        </UButton>
        <UButton
          class="btn-brand-gradient rounded-full px-5"
          icon="i-lucide-send"
          :loading="flushing"
          @click="flushOutbox"
        >
          {{ t('logs.flushNow') }}
        </UButton>
      </template>
    </PageHeroBanner>

    <UAlert
      v-if="!isManagement"
      color="error"
      variant="subtle"
      icon="i-lucide-shield-alert"
      class="rounded-2xl"
      :title="
        locale === 'en' ? 'Management access required' : 'Nur für Admin & Management sichtbar'
      "
    />

    <template v-else>
      <div class="grid grid-cols-1 gap-3.5 min-[420px]:grid-cols-2 sm:gap-4 @4xl:grid-cols-4">
        <KpiToneTile
          :label="locale === 'en' ? 'Audit events' : 'Audit-Ereignisse'"
          :value="auditLogs.length"
          icon="i-lucide-scroll-text"
          tone="slate"
          mono
        />
        <KpiToneTile
          :label="t('statuses.completed')"
          :value="counts.completed"
          icon="i-lucide-check-circle"
          tone="mint"
          mono
        />
        <KpiToneTile
          :label="t('statuses.pending')"
          :value="counts.pending"
          icon="i-lucide-clock"
          tone="yellow"
          mono
        />
        <KpiToneTile
          :label="t('statuses.failed')"
          :value="counts.failed"
          icon="i-lucide-alert-triangle"
          tone="pink"
          mono
        />
      </div>

      <div class="flex flex-wrap items-center justify-between gap-3">
        <div
          class="inline-flex flex-wrap items-center gap-1 rounded-full border border-[var(--lum-hairline)] bg-[var(--lum-surface)] p-1.5 shadow-xs"
        >
          <button
            type="button"
            class="cursor-pointer rounded-full px-4 py-2 text-xs font-semibold transition-all"
            :class="
              activeTab === 'audit'
                ? 'bg-[var(--lum-accent)] text-[var(--lum-primary)] shadow-xs'
                : 'text-[var(--lum-muted)] hover:bg-[var(--lum-surface-muted)] hover:text-[var(--lum-fg)]'
            "
            @click="activeTab = 'audit'"
          >
            {{ t('logs.tabAudit') }} ({{ auditLogs.length }})
          </button>
          <button
            type="button"
            class="cursor-pointer rounded-full px-4 py-2 text-xs font-semibold transition-all"
            :class="
              activeTab === 'jobs'
                ? 'bg-[var(--lum-accent)] text-[var(--lum-primary)] shadow-xs'
                : 'text-[var(--lum-muted)] hover:bg-[var(--lum-surface-muted)] hover:text-[var(--lum-fg)]'
            "
            @click="activeTab = 'jobs'"
          >
            {{ t('logs.tabJobs') }} ({{ counts.total }})
          </button>
        </div>
        <span
          class="inline-flex items-center gap-1.5 rounded-full border border-[var(--lum-hairline)] bg-[var(--lum-surface)]/75 px-3 py-1 font-mono text-xs font-semibold text-[var(--lum-muted)]"
        >
          <UIcon name="i-lucide-file-json-2" class="size-3.5 text-[var(--lum-primary)]" />
          /data/logs/audit.jsonl · 30d Auto-Cleanup · SQLite WAL
        </span>
      </div>

      <!-- Audit Log Activity Tile Grid -->
      <template v-if="activeTab === 'audit'">
        <div
          v-if="loading"
          role="region"
          :aria-label="t('logs.tabAudit')"
          class="grid grid-cols-1 gap-3.5 @4xl:grid-cols-2"
        >
          <div v-for="idx in 4" :key="idx" class="lum-card space-y-3 rounded-3xl p-4 sm:p-5">
            <div class="shimmer-bar h-6 w-2/3 rounded-full" />
            <div class="shimmer-bar h-4 w-full rounded-full" />
            <div class="shimmer-bar h-9 w-full rounded-2xl" />
          </div>
        </div>
        <EmptyStateCard
          v-else-if="auditLogs.length === 0"
          icon="i-lucide-scroll-text"
          :title="locale === 'en' ? 'No audit events yet' : 'Noch keine Audit-Ereignisse'"
          tone="slate"
        />
        <div
          v-else
          role="region"
          :aria-label="t('logs.tabAudit')"
          class="grid grid-cols-1 gap-3.5 @4xl:grid-cols-2"
        >
          <article
            v-for="entry in auditLogs"
            :key="entry.id"
            class="lum-card flex flex-col justify-between gap-3 rounded-3xl p-4 sm:p-5"
          >
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div class="flex min-w-0 flex-wrap items-center gap-2">
                <ToneAvatarOrb
                  :icon="auditEntityIcon(entry.entityType)"
                  :tone="auditEntityTone(entry.entityType)"
                  size="sm"
                />
                <span
                  :class="`tone-${auditEntityTone(entry.entityType)}`"
                  class="lum-pill-tone font-mono-num inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold"
                >
                  {{ entry.action }}
                </span>
                <span class="font-mono-num text-xs font-medium text-[var(--lum-muted)]">
                  {{ entry.entityType }}
                </span>
              </div>
              <span
                class="lum-subtile font-mono-num inline-flex shrink-0 items-center px-2.5 py-0.5 text-xs whitespace-nowrap text-[var(--lum-muted)]"
                style="border-radius: 9999px"
              >
                {{ entry.createdAt.slice(0, 19).replace('T', ' ') }}
              </span>
            </div>

            <p class="text-sm leading-relaxed text-[var(--lum-fg)]">{{ entry.summary }}</p>

            <div
              v-if="getDiffChanges(entry).length > 0"
              class="space-y-1.5 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)]/80 p-2.5 text-xs"
            >
              <div
                v-for="ch in getDiffChanges(entry)"
                :key="ch.field"
                class="flex flex-wrap items-center gap-1.5"
              >
                <span class="font-mono font-semibold text-[var(--lum-muted)]">{{ ch.field }}:</span>
                <span
                  class="rounded-md bg-rose-500/12 px-1.5 py-0.5 font-mono text-xs text-[var(--lum-danger)] line-through"
                >
                  {{ ch.before === null || ch.before === undefined ? '—' : String(ch.before) }}
                </span>
                <span class="text-[var(--lum-muted)]">→</span>
                <span
                  class="rounded-md bg-emerald-500/14 px-1.5 py-0.5 font-mono text-xs font-semibold text-[var(--lum-success)]"
                >
                  {{ ch.after === null || ch.after === undefined ? '—' : String(ch.after) }}
                </span>
              </div>
            </div>

            <div
              class="lum-subtile flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
            >
              <div class="flex min-w-0 items-center gap-2">
                <ToneAvatarOrb
                  :name="entry.actorEmail"
                  :avatar-file-id="entry.actorAvatarFileId ?? null"
                  size="sm"
                />
                <span class="truncate font-medium text-[var(--lum-fg)]">{{
                  entry.actorEmail
                }}</span>
              </div>
              <UBadge color="neutral" variant="subtle" size="xs" class="rounded-full">
                {{
                  entry.actorRole === 'system'
                    ? 'System'
                    : entry.actorRole === 'admin' ||
                        entry.actorRole === 'manager' ||
                        entry.actorRole === 'lecturer' ||
                        entry.actorRole === 'senior_lecturer' ||
                        entry.actorRole === 'company'
                      ? t(`roles.${entry.actorRole}`)
                      : entry.actorRole
                }}
              </UBadge>
            </div>
          </article>
        </div>
      </template>

      <!-- Mail Outbox Tab -->
      <template v-else>
        <EmptyStateCard
          v-if="!loading && jobs.length === 0"
          icon="i-lucide-inbox"
          :title="locale === 'en' ? 'No mail jobs queued' : 'Keine E-Mail-Jobs vorhanden'"
          tone="sky"
        />
        <div
          v-else
          tabindex="0"
          role="region"
          :aria-label="t('logs.tabJobs')"
          class="lum-table-region lum-card overflow-x-auto rounded-3xl p-3 sm:p-4"
        >
          <div class="rounded-2xl bg-[var(--lum-surface)] p-2 sm:p-3">
            <table
              class="w-full min-w-[820px] border-separate border-spacing-y-2 text-left text-xs"
            >
              <thead>
                <tr>
                  <th
                    class="px-4 py-2 font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
                  >
                    {{ t('logs.timestamp') }}
                  </th>
                  <th
                    class="px-4 py-2 font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
                  >
                    {{ t('common.status') }}
                  </th>
                  <th
                    class="px-4 py-2 font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
                  >
                    {{ t('common.email') }}
                  </th>
                  <th
                    class="px-4 py-2 font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
                  >
                    {{ t('support.ticketSubject') }}
                  </th>
                  <th
                    class="px-4 py-2 text-right font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
                  >
                    {{ locale === 'en' ? 'Attempts' : 'Versuche' }}
                  </th>
                  <th
                    class="px-4 py-2 text-right font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
                  >
                    {{ t('common.actions') }}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="job in jobs" :key="job.id" class="group">
                  <td
                    class="font-mono-num border-y border-l border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-4 py-3 whitespace-nowrap text-[var(--lum-muted)] transition-colors first:rounded-l-2xl group-hover:bg-[var(--lum-accent)]/25"
                  >
                    {{ job.createdAt.slice(0, 19).replace('T', ' ') }}
                  </td>
                  <td
                    class="border-y border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-4 py-3 transition-colors group-hover:bg-[var(--lum-accent)]/25"
                  >
                    <CourseStatusBadge :status="job.status" />
                  </td>
                  <td
                    class="font-mono-num border-y border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-4 py-3 text-[var(--lum-fg)] transition-colors group-hover:bg-[var(--lum-accent)]/25"
                  >
                    {{ job.payload?.to ?? '—' }}
                  </td>
                  <td
                    class="border-y border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-4 py-3 text-[var(--lum-fg)] transition-colors group-hover:bg-[var(--lum-accent)]/25"
                  >
                    <div class="font-medium">{{ job.payload?.subject ?? job.type }}</div>
                    <div v-if="job.lastError" class="mt-0.5 text-xs text-[var(--lum-danger)]">
                      {{ job.lastError }}
                    </div>
                  </td>
                  <td
                    class="font-mono-num border-y border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-4 py-3 text-right text-[var(--lum-muted)] transition-colors group-hover:bg-[var(--lum-accent)]/25"
                  >
                    {{ job.attempts }} / {{ job.maxAttempts }}
                  </td>
                  <td
                    class="border-y border-r border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-4 py-3 text-right transition-colors last:rounded-r-2xl group-hover:bg-[var(--lum-accent)]/25"
                  >
                    <div class="inline-flex items-center gap-1">
                      <UButton
                        color="primary"
                        variant="soft"
                        size="xs"
                        icon="i-lucide-refresh-cw"
                        class="rounded-full"
                        :loading="retryingJobId === job.id"
                        :disabled="deletingJobId === job.id"
                        :aria-label="locale === 'en' ? 'Retry job' : 'Erneut senden'"
                        @click="retryJob(job)"
                      />
                      <UButton
                        v-if="isAdmin"
                        color="error"
                        variant="soft"
                        size="xs"
                        icon="i-lucide-trash-2"
                        class="rounded-full"
                        :loading="deletingJobId === job.id"
                        :disabled="retryingJobId === job.id"
                        :aria-label="t('common.delete')"
                        @click="promptDeleteJob(job)"
                      />
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </template>
    </template>

    <ConfirmActionModal
      v-model:open="deleteJobModalOpen"
      :title="locale === 'en' ? 'Delete outbox job?' : 'Versand-Job löschen?'"
      :description="
        deleteJobTarget
          ? `${deleteJobTarget.payload?.subject ?? deleteJobTarget.type} (${deleteJobTarget.payload?.to ?? '—'})`
          : t('common.confirmDeleteDesc')
      "
      danger
      :loading="Boolean(deletingJobId)"
      @confirm="confirmDeleteJob"
    />
  </div>
</template>
