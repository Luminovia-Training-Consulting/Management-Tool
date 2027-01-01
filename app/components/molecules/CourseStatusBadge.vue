<script setup lang="ts">
import type { LuminoviaTone } from '#shared/schemas/common'

interface StatusMeta {
  tone: LuminoviaTone
  dot: string
}

const STATUS_META: Record<string, StatusMeta> = {
  draft: { tone: 'slate', dot: 'bg-slate-500' },
  published: { tone: 'sky', dot: 'bg-sky-500' },
  assigned: { tone: 'blue', dot: 'bg-blue-500' },
  completed: { tone: 'mint', dot: 'bg-emerald-500' },
  cancelled: { tone: 'pink', dot: 'bg-rose-500' },
  cancelled_billable: { tone: 'peach', dot: 'bg-orange-500' },
  cancelled_free: { tone: 'slate', dot: 'bg-slate-500' },
  archived: { tone: 'slate', dot: 'bg-slate-500' },
  open: { tone: 'yellow', dot: 'bg-amber-600' },
  checked: { tone: 'sky', dot: 'bg-sky-500' },
  unbilled: { tone: 'yellow', dot: 'bg-amber-600' },
  invoiced: { tone: 'blue', dot: 'bg-blue-500' },
  paid: { tone: 'mint', dot: 'bg-emerald-500' },
  rejected: { tone: 'pink', dot: 'bg-rose-500' },
  in_progress: { tone: 'sky', dot: 'bg-sky-500' },
  resolved: { tone: 'mint', dot: 'bg-emerald-500' },
  closed: { tone: 'slate', dot: 'bg-slate-500' },
  current: { tone: 'blue', dot: 'bg-blue-500' },
  upcoming: { tone: 'sky', dot: 'bg-sky-500' },
  past: { tone: 'slate', dot: 'bg-slate-500' },
  pending: { tone: 'yellow', dot: 'bg-amber-600' },
  processing: { tone: 'sky', dot: 'bg-sky-500' },
  failed: { tone: 'pink', dot: 'bg-rose-500' },
  template: { tone: 'lilac', dot: 'bg-violet-500' },
}

const props = defineProps<{
  status: string
}>()

const { t } = useLocale()

const meta = computed<StatusMeta>(
  () => STATUS_META[props.status] ?? { tone: 'slate', dot: 'bg-slate-500' },
)

const label = computed(() => {
  const key = `statuses.${props.status}`
  const translated = t(key)
  return translated === key ? props.status : translated
})
</script>

<template>
  <span
    class="lum-pill-tone inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap"
    :class="`tone-${meta.tone}`"
  >
    <span class="size-1.5 shrink-0 rounded-full" :class="meta.dot" aria-hidden="true" />
    {{ label }}
  </span>
</template>
