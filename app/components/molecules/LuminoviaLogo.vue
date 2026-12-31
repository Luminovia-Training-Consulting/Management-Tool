<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    size?: 'sm' | 'md' | 'lg'
  }>(),
  {
    size: 'md',
  },
)

const containerClasses = computed(() => {
  switch (props.size) {
    case 'sm':
      return 'size-7 rounded-lg p-1'
    case 'lg':
      return 'size-12 rounded-2xl p-2'
    default:
      return 'size-9 rounded-xl p-1.5'
  }
})
</script>

<template>
  <div
    class="grid shrink-0 place-items-center bg-white shadow-sm ring-1 ring-slate-200/80 dark:ring-white/15"
    :class="containerClasses"
  >
    <svg viewBox="0 0 64 64" class="size-full" aria-hidden="true">
      <path
        d="M10 32 A22 22 0 0 1 20 13"
        fill="none"
        stroke="#ff8e7b"
        stroke-width="3.5"
        stroke-linecap="round"
      />
      <path
        d="M23 11.5 A22 22 0 0 1 41 11.5"
        fill="none"
        stroke="#ffca28"
        stroke-width="3.5"
        stroke-linecap="round"
      />
      <path
        d="M44 13 A22 22 0 0 1 54 32"
        fill="none"
        stroke="#6fd8b4"
        stroke-width="3.5"
        stroke-linecap="round"
      />
      <path
        d="M53.5 36 A22 22 0 0 1 35 53.5"
        fill="none"
        stroke="#a294f9"
        stroke-width="3.5"
        stroke-linecap="round"
      />
      <path
        d="M29 53.5 A22 22 0 0 1 10.5 36"
        fill="none"
        stroke="#1749b5"
        stroke-width="3.5"
        stroke-linecap="round"
      />
      <path
        d="M32 14 L34.2 19.8 L40 22 L34.2 24.2 L32 30 L29.8 24.2 L24 22 L29.8 19.8 Z"
        fill="#ffca28"
      />
      <path d="M18 28 C23 26 28 27 31 30 L31 44 C27 42 22 41 18 42 Z" fill="#1749b5" />
      <path d="M46 28 C41 26 36 27 33 30 L33 44 C37 42 42 41 46 42 Z" fill="#a294f9" />
      <path
        d="M16 32 L16 44 C22 44 28 45 32 48 C36 45 42 44 48 44 L48 32"
        fill="none"
        stroke="#0c2047"
        stroke-width="3"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  </div>
</template>
