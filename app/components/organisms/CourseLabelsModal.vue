<script setup lang="ts">
import type { WizardLabelOption } from '~/components/organisms/CourseWizardModal.vue'
import { formatApiError } from '~/utils/error'

const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{
  labels: WizardLabelOption[]
}>()
const emit = defineEmits<{
  updated: []
}>()

const { locale, t } = useLocale()
const { user, isManagement, isCompany } = useAuthSession()
const toast = useToast()

const newLabelName = ref('')
const creatingLabel = ref(false)
const deletingLabelId = ref<string | null>(null)

function canDeleteLabel(lbl: WizardLabelOption): boolean {
  if (isManagement.value) return true
  if (isCompany.value && user.value?.companyId) return lbl.companyId === user.value.companyId
  return false
}

async function handleCreateLabel() {
  const name = newLabelName.value.trim()
  if (!name) return
  creatingLabel.value = true
  try {
    await $fetch('/api/labels', { method: 'POST', body: { name } })
    newLabelName.value = ''
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Label created.' : 'Label angelegt.',
    })
    emit('updated')
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    creatingLabel.value = false
  }
}

async function handleDeleteLabel(id: string) {
  deletingLabelId.value = id
  try {
    await $fetch(`/api/labels/${id}`, { method: 'DELETE' })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Label deleted.' : 'Label gelöscht.',
    })
    emit('updated')
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    deletingLabelId.value = null
  }
}
</script>

<template>
  <UModal v-model:open="open" :title="t('courses.manageLabels')" :description="t('courses.labels')">
    <template #body>
      <div class="space-y-4">
        <form
          class="lum-glass-panel space-y-3 rounded-2xl p-3.5"
          @submit.prevent="handleCreateLabel"
        >
          <div class="flex items-center gap-2">
            <UInput
              v-model="newLabelName"
              size="sm"
              class="flex-1"
              :placeholder="
                locale === 'en' ? 'New label (e.g. Cloud, AI)…' : 'Neues Label (z. B. Cloud, KI)…'
              "
            />
            <UButton
              type="submit"
              color="primary"
              size="sm"
              icon="i-lucide-plus"
              class="rounded-full"
              :disabled="!newLabelName.trim()"
              :loading="creatingLabel"
            >
              {{ t('common.create') }}
            </UButton>
          </div>
        </form>

        <p
          v-if="props.labels.length === 0"
          class="py-4 text-center text-xs text-[var(--lum-muted)]"
        >
          {{ t('common.noResults') }}
        </p>
        <div v-else class="flex flex-wrap items-center gap-2">
          <span
            v-for="lbl in props.labels"
            :key="lbl.id"
            :class="`tone-${lbl.tone}`"
            class="lum-pill-tone inline-flex items-center gap-1.5 rounded-full py-1 pr-2 pl-3 text-xs font-semibold"
          >
            <UIcon name="i-lucide-tag" class="size-3 shrink-0" aria-hidden="true" />
            <span>{{ lbl.name }}</span>
            <button
              v-if="canDeleteLabel(lbl)"
              type="button"
              :aria-label="`${t('common.delete')} ${lbl.name}`"
              :disabled="deletingLabelId === lbl.id"
              class="grid size-4.5 cursor-pointer place-items-center rounded-full opacity-75 hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/15"
              @click="handleDeleteLabel(lbl.id)"
            >
              <UIcon name="i-lucide-x" class="size-3" aria-hidden="true" />
            </button>
          </span>
        </div>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end">
        <UButton color="neutral" variant="outline" @click="open = false">
          {{ t('common.close') }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>
