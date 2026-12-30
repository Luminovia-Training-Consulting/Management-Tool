<script setup lang="ts">
interface AuditLogRow {
  id: string
  actorEmail: string
  actorRole: string
  action: string
  entityType: string
  entityId: string
  summary: string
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
const { isAdmin } = useAuthSession()
const toast = useToast()

const activeTab = ref<'audit' | 'jobs'>('audit')
const loading = ref(true)
const flushing = ref(false)
const auditLogs = ref<AuditLogRow[]>([])
const jobs = ref<JobRow[]>([])
const counts = ref<JobCounts>({ pending: 0, processing: 0, completed: 0, failed: 0, total: 0 })

async function loadLogs() {
  if (!isAdmin.value) {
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
    const e = err as { data?: { message?: string }; message?: string }
    toast.add({ color: 'error', title: e?.data?.message ?? e?.message ?? 'Flush failed' })
  } finally {
    flushing.value = false
  }
}
</script>

<template>
  <div class="space-y-6">
    <PageHeroBanner
      :eyebrow="t('logs.eyebrow')"
      :title="t('logs.title')"
      :subtitle="t('logs.subtitle')"
      tone="pink"
    >
      <template v-if="isAdmin" #actions>
        <UButton
          to="/api/export/logs"
          external
          color="neutral"
          variant="outline"
          icon="i-lucide-file-down"
        >
          JSON
        </UButton>
        <UButton
          class="btn-brand-gradient"
          icon="i-lucide-send"
          :loading="flushing"
          @click="flushOutbox"
        >
          {{ t('logs.flushNow') }}
        </UButton>
      </template>
    </PageHeroBanner>

    <UAlert
      v-if="!isAdmin"
      color="error"
      variant="subtle"
      icon="i-lucide-shield-alert"
      :title="locale === 'en' ? 'Admin access required' : 'Nur für Management (Admin) sichtbar'"
    />

    <template v-else>
      <!-- Tabs -->
      <div
        class="flex items-center gap-1.5 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] p-1.5"
      >
        <button
          type="button"
          class="cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold transition-colors"
          :class="
            activeTab === 'audit'
              ? 'bg-[var(--lum-accent)] text-[var(--lum-primary)]'
              : 'text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
          "
          @click="activeTab = 'audit'"
        >
          {{ t('logs.tabAudit') }} ({{ auditLogs.length }})
        </button>
        <button
          type="button"
          class="cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold transition-colors"
          :class="
            activeTab === 'jobs'
              ? 'bg-[var(--lum-accent)] text-[var(--lum-primary)]'
              : 'text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
          "
          @click="activeTab = 'jobs'"
        >
          {{ t('logs.tabJobs') }} ({{ counts.total }})
        </button>
      </div>

      <!-- Audit Log Table -->
      <template v-if="activeTab === 'audit'">
        <div
          tabindex="0"
          role="region"
          :aria-label="t('logs.tabAudit')"
          class="lum-table-region lum-card"
        >
          <table class="w-full min-w-[780px] border-collapse text-left text-xs">
            <thead class="border-b border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)]">
              <tr>
                <th class="px-4 py-3 font-semibold text-[var(--lum-muted)] uppercase">
                  {{ t('logs.timestamp') }}
                </th>
                <th class="px-4 py-3 font-semibold text-[var(--lum-muted)] uppercase">
                  {{ t('logs.actor') }}
                </th>
                <th class="px-4 py-3 font-semibold text-[var(--lum-muted)] uppercase">
                  {{ t('logs.action') }}
                </th>
                <th class="px-4 py-3 font-semibold text-[var(--lum-muted)] uppercase">
                  {{ t('logs.entity') }}
                </th>
                <th class="px-4 py-3 font-semibold text-[var(--lum-muted)] uppercase">
                  {{ t('logs.summary') }}
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-[var(--lum-hairline)]">
              <tr v-if="loading">
                <td colspan="5" class="p-4">
                  <div class="shimmer-bar h-8 rounded-lg" />
                </td>
              </tr>
              <tr v-for="entry in auditLogs" v-else :key="entry.id">
                <td class="font-mono-num whitespace-nowrap px-4 py-3 text-[var(--lum-muted)]">
                  {{ entry.createdAt.slice(0, 19).replace('T', ' ') }}
                </td>
                <td class="px-4 py-3">
                  <div class="font-medium text-[var(--lum-fg)]">{{ entry.actorEmail }}</div>
                  <UBadge color="neutral" variant="subtle" size="xs" class="mt-0.5">
                    {{ entry.actorRole }}
                  </UBadge>
                </td>
                <td class="font-mono-num px-4 py-3 font-semibold text-[var(--lum-primary)]">
                  {{ entry.action }}
                </td>
                <td class="font-mono-num px-4 py-3 text-[var(--lum-muted)]">
                  {{ entry.entityType }}
                </td>
                <td class="px-4 py-3 text-[var(--lum-fg)]">{{ entry.summary }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>

      <!-- Mail Outbox Tab -->
      <template v-else>
        <div class="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <KpiToneTile
            :label="t('statuses.pending')"
            :value="counts.pending"
            icon="i-lucide-clock"
            tone="yellow"
            mono
          />
          <KpiToneTile
            :label="t('statuses.processing')"
            :value="counts.processing"
            icon="i-lucide-refresh-cw"
            tone="sky"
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
            :label="t('statuses.failed')"
            :value="counts.failed"
            icon="i-lucide-alert-triangle"
            tone="pink"
            mono
          />
        </div>

        <div
          tabindex="0"
          role="region"
          :aria-label="t('logs.tabJobs')"
          class="lum-table-region lum-card"
        >
          <table class="w-full min-w-[740px] border-collapse text-left text-xs">
            <thead class="border-b border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)]">
              <tr>
                <th class="px-4 py-3 font-semibold text-[var(--lum-muted)] uppercase">
                  {{ t('logs.timestamp') }}
                </th>
                <th class="px-4 py-3 font-semibold text-[var(--lum-muted)] uppercase">
                  {{ t('common.status') }}
                </th>
                <th class="px-4 py-3 font-semibold text-[var(--lum-muted)] uppercase">
                  {{ t('common.email') }}
                </th>
                <th class="px-4 py-3 font-semibold text-[var(--lum-muted)] uppercase">
                  {{ t('support.ticketSubject') }}
                </th>
                <th class="px-4 py-3 text-right font-semibold text-[var(--lum-muted)] uppercase">
                  Attempts
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-[var(--lum-hairline)]">
              <tr v-for="job in jobs" :key="job.id">
                <td class="font-mono-num whitespace-nowrap px-4 py-3 text-[var(--lum-muted)]">
                  {{ job.createdAt.slice(0, 19).replace('T', ' ') }}
                </td>
                <td class="px-4 py-3">
                  <CourseStatusBadge :status="job.status" />
                </td>
                <td class="font-mono-num px-4 py-3 text-[var(--lum-fg)]">
                  {{ job.payload?.to ?? '—' }}
                </td>
                <td class="px-4 py-3 text-[var(--lum-fg)]">
                  <div>{{ job.payload?.subject ?? job.type }}</div>
                  <div v-if="job.lastError" class="mt-0.5 text-[11px] text-[var(--lum-danger)]">
                    {{ job.lastError }}
                  </div>
                </td>
                <td class="font-mono-num px-4 py-3 text-right text-[var(--lum-muted)]">
                  {{ job.attempts }} / {{ job.maxAttempts }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </template>
  </div>
</template>
