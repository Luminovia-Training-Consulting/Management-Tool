<script setup lang="ts">
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'
import { downloadBlob } from '~/utils/download'
import { formatApiError } from '~/utils/error'

const props = defineProps<{
  visibleCourses: CourseItem[]
  selectedIds: string[]
}>()

const emit = defineEmits<{
  'update:selectedIds': [ids: string[]]
  published: [courses: CourseItem[]]
  deleted: [ids: string[]]
}>()

const { locale } = useLocale()
const { user, isAdmin, isManager, isCompany, isLecturer } = useAuthSession()
const toast = useToast()

const publishing = ref(false)
const deleting = ref(false)
const exporting = ref(false)
const confirmDeleteOpen = ref(false)

const selectedCourses = computed(() => {
  const idSet = new Set(props.selectedIds)
  return props.visibleCourses.filter((c) => idSet.has(c.id))
})

const visibleSelectedIds = computed(() => selectedCourses.value.map((c) => c.id))

const draftSelected = computed(() => selectedCourses.value.filter((c) => c.status === 'draft'))

const deletableSelected = computed(() => {
  if (isLecturer.value) return []
  if (isAdmin.value) return selectedCourses.value
  if (isManager.value) return selectedCourses.value.filter((c) => c.status === 'draft')
  if (isCompany.value) {
    return selectedCourses.value.filter(
      (c) => c.companyId === user.value?.companyId && c.status === 'draft',
    )
  }
  return []
})

const canDeleteAllSelected = computed(
  () =>
    selectedCourses.value.length > 0 &&
    deletableSelected.value.length === selectedCourses.value.length,
)

const allVisibleSelected = computed(
  () =>
    props.visibleCourses.length > 0 &&
    props.visibleCourses.every((c) => props.selectedIds.includes(c.id)),
)

function toggleSelectAll() {
  if (allVisibleSelected.value) {
    emit('update:selectedIds', [])
  } else {
    emit(
      'update:selectedIds',
      props.visibleCourses.map((c) => c.id),
    )
  }
}

function clearSelection() {
  emit('update:selectedIds', [])
}

async function downloadExport(format: 'json' | 'zip') {
  const ids = visibleSelectedIds.value
  if (ids.length === 0) return
  exporting.value = true
  const query = new URLSearchParams({ ids: ids.join(',') })
  if (format === 'zip') query.set('format', 'zip')
  const url = `/api/export/courses?${query.toString()}`
  try {
    const res = await fetch(url, { credentials: 'include' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const blob = await res.blob()
    downloadBlob(
      blob,
      format === 'zip' ? 'luminovia-courses-selected.zip' : 'luminovia-courses-selected.json',
    )
    toast.add({
      color: 'success',
      title:
        locale.value === 'en'
          ? `Exported ${ids.length} course(s) (${format.toUpperCase()}).`
          : `${ids.length} Kurs(e) als ${format.toUpperCase()} exportiert.`,
    })
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    exporting.value = false
  }
}

async function handleBulkPublish() {
  const ids = draftSelected.value.map((c) => c.id)
  if (ids.length === 0) return
  publishing.value = true
  try {
    const res = await $fetch<{ published: number; courses: CourseItem[] }>('/api/courses/bulk', {
      method: 'PUT',
      body: { ids },
    })
    toast.add({
      color: 'success',
      title:
        locale.value === 'en'
          ? `${res.published} draft(s) published.`
          : `${res.published} Entwurf/Entwürfe veröffentlicht.`,
    })
    emit('published', res.courses)
    emit('update:selectedIds', [])
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    publishing.value = false
  }
}

async function handleBulkDelete() {
  const ids = deletableSelected.value.map((c) => c.id)
  if (ids.length === 0) return
  deleting.value = true
  try {
    const res = await $fetch<{ deleted: true; count: number; ids: string[] }>('/api/courses/bulk', {
      method: 'DELETE',
      body: { ids },
    })
    toast.add({
      color: 'success',
      title:
        locale.value === 'en'
          ? `${res.count} course(s) deleted.`
          : `${res.count} Kurs(e) gelöscht.`,
    })
    confirmDeleteOpen.value = false
    emit('deleted', res.ids)
    emit('update:selectedIds', [])
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    deleting.value = false
  }
}

const deleteDescription = computed(() => {
  if (canDeleteAllSelected.value) {
    return locale.value === 'en'
      ? `Permanently delete ${deletableSelected.value.length} selected course(s)? Exclusive materials will also be removed.`
      : `${deletableSelected.value.length} ausgewählte(n) Kurs(e) unwiderruflich löschen? Exklusive Kursunterlagen werden mit entfernt.`
  }
  const skipped = selectedCourses.value.length - deletableSelected.value.length
  return locale.value === 'en'
    ? `Only ${deletableSelected.value.length} of ${selectedCourses.value.length} selected course(s) can be deleted with your role/deadline (${skipped} will remain). Continue?`
    : `Mit Ihrer Rolle/Frist dürfen ${deletableSelected.value.length} von ${selectedCourses.value.length} ausgewählten Kursen gelöscht werden (${skipped} bleiben erhalten). Fortfahren?`
})
</script>

<template>
  <div
    v-if="visibleCourses.length > 0"
    class="lum-glass-panel flex flex-wrap items-center justify-between gap-2.5 rounded-2xl px-4 py-2.5"
    role="region"
    :aria-label="locale === 'en' ? 'Bulk course actions' : 'Mehrfachauswahl Kurse'"
  >
    <div class="flex flex-wrap items-center gap-2">
      <UButton
        color="neutral"
        variant="ghost"
        size="xs"
        :icon="allVisibleSelected ? 'i-lucide-check-square' : 'i-lucide-square'"
        class="rounded-full"
        @click="toggleSelectAll"
      >
        {{
          allVisibleSelected
            ? locale === 'en'
              ? 'Deselect all'
              : 'Auswahl aufheben'
            : locale === 'en'
              ? 'Select all'
              : 'Alle auswählen'
        }}
      </UButton>
      <span
        v-if="visibleSelectedIds.length > 0"
        class="lum-pill-tone tone-blue font-mono-num inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold"
      >
        {{
          locale === 'en'
            ? `${visibleSelectedIds.length} selected`
            : `${visibleSelectedIds.length} ausgewählt`
        }}
      </span>
      <UButton
        v-if="visibleSelectedIds.length > 0"
        color="neutral"
        variant="ghost"
        size="xs"
        icon="i-lucide-x"
        class="rounded-full"
        @click="clearSelection"
      >
        {{ locale === 'en' ? 'Clear' : 'Leeren' }}
      </UButton>
    </div>

    <div v-if="visibleSelectedIds.length > 0" class="flex flex-wrap items-center gap-1.5">
      <UButton
        color="neutral"
        variant="outline"
        size="xs"
        icon="i-lucide-download"
        class="rounded-full"
        :loading="exporting"
        :disabled="publishing || deleting"
        @click="downloadExport('json')"
      >
        JSON
      </UButton>
      <UButton
        color="neutral"
        variant="outline"
        size="xs"
        icon="i-lucide-file-archive"
        class="rounded-full"
        :loading="exporting"
        :disabled="publishing || deleting"
        @click="downloadExport('zip')"
      >
        ZIP
      </UButton>
      <UButton
        v-if="!isLecturer && draftSelected.length > 0"
        color="primary"
        variant="soft"
        size="xs"
        icon="i-lucide-send"
        class="rounded-full"
        :loading="publishing"
        :disabled="deleting || exporting"
        @click="handleBulkPublish"
      >
        {{
          locale === 'en'
            ? `Publish (${draftSelected.length})`
            : `Veröffentlichen (${draftSelected.length})`
        }}
      </UButton>
      <UButton
        v-if="!isLecturer && deletableSelected.length > 0"
        color="error"
        variant="soft"
        size="xs"
        icon="i-lucide-trash-2"
        class="rounded-full"
        :loading="deleting"
        :disabled="publishing || exporting"
        @click="confirmDeleteOpen = true"
      >
        {{
          locale === 'en'
            ? `Delete (${deletableSelected.length})`
            : `Löschen (${deletableSelected.length})`
        }}
      </UButton>
    </div>

    <ConfirmActionModal
      v-model:open="confirmDeleteOpen"
      :title="locale === 'en' ? 'Delete selected courses?' : 'Ausgewählte Kurse löschen?'"
      :description="deleteDescription"
      danger
      :loading="deleting"
      @confirm="handleBulkDelete"
    />
  </div>
</template>
