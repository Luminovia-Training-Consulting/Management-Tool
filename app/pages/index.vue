<script setup lang="ts">
import type { HealthResponse } from '../../shared/schemas/common'

const { data: health, status } = useFetch<HealthResponse>('/api/health')

const statusColor = computed(() => {
  if (status.value === 'pending') return 'neutral'
  return health.value?.ok ? 'success' : 'error'
})

const statusIcon = computed(() => {
  if (status.value === 'pending') return 'i-lucide-clock'
  return health.value?.ok ? 'i-lucide-check-circle' : 'i-lucide-alert-triangle'
})

const statusLabel = computed(() => {
  if (status.value === 'pending') return 'Checking SQLite WAL...'
  if (!health.value?.ok) return 'Database health check failed'
  return `SQLite ${health.value.database.sqliteVersion} (${health.value.database.journalMode.toUpperCase()})`
})
</script>

<template>
  <UContainer class="py-12">
    <div class="mx-auto max-w-2xl space-y-6">
      <div class="flex items-start justify-between gap-4">
        <div class="space-y-1">
          <h1 class="text-3xl font-semibold tracking-tight text-highlighted">
            Luminovia Management Tool
          </h1>
          <p class="text-sm text-muted">Nuxt 4 · Bun · SQLite (WAL) · Drizzle ORM · @nuxt/ui v4</p>
        </div>
        <UColorModeButton />
      </div>

      <UCard>
        <template #header>
          <div class="flex items-center justify-between gap-3">
            <span class="font-medium text-highlighted">System Baseline</span>
            <UBadge :color="statusColor" variant="subtle" size="md">
              <template #leading>
                <UIcon :name="statusIcon" class="size-4" />
              </template>
              {{ statusLabel }}
            </UBadge>
          </div>
        </template>

        <dl v-if="health" class="grid grid-cols-1 gap-4 text-sm sm:grid-cols-3">
          <div>
            <dt class="text-muted">Journal Mode</dt>
            <dd class="font-mono font-medium text-highlighted">
              {{ health.database.journalMode.toUpperCase() }}
            </dd>
          </div>
          <div>
            <dt class="text-muted">Foreign Keys</dt>
            <dd class="font-mono font-medium text-highlighted">
              {{ health.database.foreignKeys === 1 ? 'ON' : 'OFF' }}
            </dd>
          </div>
          <div>
            <dt class="text-muted">Timezone</dt>
            <dd class="font-mono font-medium text-highlighted">
              {{ health.timezone }}
            </dd>
          </div>
        </dl>
        <p v-else class="text-sm text-muted">Loading runtime diagnostics...</p>
      </UCard>
    </div>
  </UContainer>
</template>
