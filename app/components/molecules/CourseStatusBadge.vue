<script setup lang="ts">
type BadgeColor = 'primary' | 'secondary' | 'success' | 'info' | 'warning' | 'error' | 'neutral'

interface StatusMeta {
  color: BadgeColor
  dot: string
}

const STATUS_META: Record<string, StatusMeta> = {
  draft: { color: 'neutral', dot: 'bg-slate-500' },
  published: { color: 'info', dot: 'bg-sky-500' },
  assigned: { color: 'primary', dot: 'bg-blue-500' },
  completed: { color: 'success', dot: 'bg-emerald-500' },
  cancelled: { color: 'error', dot: 'bg-rose-500' },
  open: { color: 'warning', dot: 'bg-amber-500' },
  paid: { color: 'success', dot: 'bg-emerald-500' },
  rejected: { color: 'error', dot: 'bg-rose-500' },
  in_progress: { color: 'info', dot: 'bg-sky-500' },
  resolved: { color: 'success', dot: 'bg-emerald-500' },
  closed: { color: 'neutral', dot: 'bg-slate-500' },
  current: { color: 'primary', dot: 'bg-blue-500' },
  upcoming: { color: 'info', dot: 'bg-sky-500' },
  past: { color: 'neutral', dot: 'bg-slate-500' },
  pending: { color: 'warning', dot: 'bg-amber-500' },
  processing: { color: 'info', dot: 'bg-sky-500' },
  failed: { color: 'error', dot: 'bg-rose-500' },
  template: { color: 'secondary', dot: 'bg-violet-500' },
}

const props = defineProps<{
  status: string
}>()

const { t } = useLocale()

const meta = computed<StatusMeta>(
  () => STATUS_META[props.status] ?? { color: 'neutral', dot: 'bg-slate-500' },
)

const label = computed(() => {
  const key = `statuses.${props.status}`
  const translated = t(key)
  return translated === key ? props.status : translated
})
</script>

<template>
  <UBadge :color="meta.color" variant="subtle" size="md" class="whitespace-nowrap">
    <template #leading>
      <span class="size-1.5 shrink-0 rounded-full" :class="meta.dot" aria-hidden="true" />
    </template>
    {{ label }}
  </UBadge>
</template>
