<script setup lang="ts">
import { LUMINOVIA_TONES, type LuminoviaTone } from '#shared/schemas/common'

const props = withDefaults(
  defineProps<{
    name?: string
    code?: string
    icon?: string
    tone?: LuminoviaTone
    size?: 'sm' | 'md' | 'lg'
    avatarFileId?: string | null
  }>(),
  {
    name: undefined,
    code: undefined,
    icon: undefined,
    tone: undefined,
    size: 'md',
    avatarFileId: null,
  },
)

const imgFailed = ref(false)
watch(
  () => props.avatarFileId,
  () => {
    imgFailed.value = false
  },
)

const showImage = computed(() => Boolean(props.avatarFileId && !imgFailed.value))

const resolvedTone = computed<LuminoviaTone>(() => {
  if (props.tone && LUMINOVIA_TONES.includes(props.tone)) {
    return props.tone
  }
  return 'slate'
})

const initials = computed(() => {
  if (props.code) {
    const clean = props.code.replace(/[^a-zA-Z0-9]/g, '').toUpperCase()
    return clean.slice(0, 2) || 'LV'
  }
  if (!props.name) return 'LV'
  const parts = props.name
    .trim()
    .split(/\s+/)
    .filter((p) => !p.endsWith('.'))
  if (parts.length >= 2) {
    return `${parts[0]?.charAt(0) ?? ''}${parts[parts.length - 1]?.charAt(0) ?? ''}`.toUpperCase()
  }
  return (parts[0] ?? props.name).slice(0, 2).toUpperCase()
})

const sizeClasses = computed(() => {
  switch (props.size) {
    case 'sm':
      return { box: 'size-8 text-[11px]', icon: 'size-4' }
    case 'lg':
      return { box: 'size-12 text-sm', icon: 'size-5' }
    default:
      return { box: 'size-10 text-xs', icon: 'size-4.5' }
  }
})
</script>

<template>
  <span
    :class="[`tone-${resolvedTone}`, sizeClasses.box]"
    class="lum-orb font-display inline-grid shrink-0 place-items-center overflow-hidden rounded-full font-bold tracking-tight ring-2 ring-[var(--lum-surface)]"
    :aria-hidden="showImage ? undefined : 'true'"
  >
    <img
      v-if="showImage && avatarFileId"
      :src="`/api/files/${encodeURIComponent(avatarFileId)}?inline=1`"
      :alt="name || code || 'Avatar'"
      class="size-full object-cover"
      loading="lazy"
      @error="imgFailed = true"
    />
    <UIcon v-else-if="icon" :name="icon" :class="sizeClasses.icon" />
    <span v-else>{{ initials }}</span>
  </span>
</template>
