<script setup lang="ts">
import type { ChangeRequestDto, ChangeRequestType } from '#shared/schemas/courses'
import { formatApiError } from '~/utils/error'

const props = defineProps<{
  prefill?: {
    courseId?: string | null
    lecturerId?: string | null
    requestType?: ChangeRequestType
  } | null
}>()

const emit = defineEmits<{
  resolved: []
  clearPrefill: []
}>()

const { locale } = useLocale()
const { isManagement, isCompany } = useAuthSession()
const toast = useToast()

const requests = ref<ChangeRequestDto[]>([])
const busyId = ref<string | null>(null)
const noteById = reactive<Record<string, string>>({})

const createOpen = ref(false)
const submitting = ref(false)
const form = reactive<{
  courseId: string | null
  lecturerId: string | null
  requestType: ChangeRequestType
  reason: string
  patchTitle: string
  patchClassName: string
  patchDescription: string
  patchMeetingLink: string
}>({
  courseId: null,
  lecturerId: null,
  requestType: 'remove_lecturer',
  reason: '',
  patchTitle: '',
  patchClassName: '',
  patchDescription: '',
  patchMeetingLink: '',
})

const typeItems = computed<Array<{ label: string; value: ChangeRequestType; disabled?: boolean }>>(
  () => [
    {
      label: locale.value === 'en' ? 'Remove lecturer' : 'Dozent entfernen',
      value: 'remove_lecturer',
      disabled: !form.lecturerId,
    },
    {
      label: locale.value === 'en' ? 'Block lecturer' : 'Dozent sperren',
      value: 'block_lecturer',
      disabled: !form.lecturerId,
    },
    {
      label: locale.value === 'en' ? 'Cancel course' : 'Kurs stornieren',
      value: 'cancel_course',
    },
    {
      label: locale.value === 'en' ? 'Update course' : 'Kurs ändern',
      value: 'update_course',
    },
  ],
)

function typeLabel(type: ChangeRequestType): string {
  return typeItems.value.find((x) => x.value === type)?.label ?? type
}

async function load() {
  if (!isManagement.value && !isCompany.value) return
  try {
    const res = await $fetch<ChangeRequestDto[]>('/api/change-requests')
    requests.value = Array.isArray(res) ? res : []
  } catch {
    requests.value = []
  }
}

onMounted(load)
defineExpose({ reload: load })

watch(
  () => props.prefill,
  (p) => {
    if (!p || !isCompany.value) return
    form.courseId = p.courseId ?? null
    form.lecturerId = p.lecturerId ?? null
    const requestedType = p.requestType ?? (form.lecturerId ? 'remove_lecturer' : 'cancel_course')
    form.requestType =
      !form.lecturerId &&
      (requestedType === 'remove_lecturer' || requestedType === 'block_lecturer')
        ? 'cancel_course'
        : requestedType
    form.reason = ''
    form.patchTitle = ''
    form.patchClassName = ''
    form.patchDescription = ''
    form.patchMeetingLink = ''
    createOpen.value = true
  },
)

function closeModal() {
  createOpen.value = false
  emit('clearPrefill')
}

async function submitRequest() {
  if (form.reason.trim().length < 3) return
  const patch: Record<string, unknown> = {}
  if (form.requestType === 'update_course') {
    if (form.patchTitle.trim()) patch.title = form.patchTitle.trim()
    if (form.patchClassName.trim()) patch.className = form.patchClassName.trim()
    if (form.patchDescription.trim()) patch.description = form.patchDescription.trim()
    if (form.patchMeetingLink.trim()) patch.meetingLink = form.patchMeetingLink.trim()
    if (Object.keys(patch).length === 0) {
      toast.add({
        color: 'error',
        title:
          locale.value === 'en'
            ? 'Please specify at least one updated course field.'
            : 'Bitte mindestens ein zu änderndes Feld angeben.',
      })
      return
    }
  }
  submitting.value = true
  try {
    await $fetch('/api/change-requests', {
      method: 'POST',
      body: {
        courseId: form.courseId || null,
        lecturerId: form.lecturerId || null,
        requestType: form.requestType,
        reason: form.reason.trim(),
        ...(form.requestType === 'update_course' ? { patch } : {}),
      },
    })
    toast.add({
      color: 'success',
      title:
        locale.value === 'en'
          ? 'Change request sent to management.'
          : 'Änderungsantrag an das Management gesendet.',
    })
    closeModal()
    await load()
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    submitting.value = false
  }
}

async function resolveRequest(req: ChangeRequestDto, decision: 'approve' | 'reject') {
  busyId.value = req.id
  try {
    await $fetch(`/api/change-requests/${req.id}/resolve`, {
      method: 'POST',
      body: { decision, resolutionNote: noteById[req.id]?.trim() || '' },
    })
    toast.add({
      color: 'success',
      title:
        decision === 'approve'
          ? locale.value === 'en'
            ? 'Change request approved & removed.'
            : 'Änderungsantrag angenommen und ausgeführt.'
          : locale.value === 'en'
            ? 'Change request rejected & removed.'
            : 'Änderungsantrag abgelehnt.',
    })
    delete noteById[req.id]
    await load()
    emit('resolved')
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    busyId.value = null
  }
}

async function withdrawRequest(req: ChangeRequestDto) {
  busyId.value = req.id
  try {
    await $fetch(`/api/change-requests/${req.id}`, { method: 'DELETE' })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Request withdrawn.' : 'Antrag zurückgezogen.',
    })
    await load()
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    busyId.value = null
  }
}
</script>

<template>
  <section
    v-if="requests.length > 0"
    class="tone-yellow surface-bento space-y-3 rounded-3xl p-4 sm:p-5"
  >
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-2 text-sm font-bold text-[var(--lum-fg)]">
        <UIcon name="i-lucide-git-pull-request" class="size-4 text-[var(--lum-primary)]" />
        <span>{{ locale === 'en' ? 'Pending change requests' : 'Offene Änderungsanträge' }}</span>
        <UBadge color="warning" variant="subtle" size="xs" class="font-mono-num rounded-full">
          {{ requests.length }}
        </UBadge>
      </div>
      <span v-if="isManagement" class="font-mono text-xs text-[var(--lum-muted)]"
        >change-requests.json</span
      >
    </div>

    <div class="grid grid-cols-1 gap-3 lg:grid-cols-2">
      <div
        v-for="req in requests"
        :key="req.id"
        class="lum-subtile flex flex-col justify-between gap-3 rounded-2xl p-3.5"
      >
        <div class="space-y-1.5">
          <div class="flex flex-wrap items-center gap-2">
            <UBadge color="warning" variant="subtle" size="xs" class="rounded-full">
              {{ typeLabel(req.requestType) }}
            </UBadge>
            <span class="text-xs font-semibold text-[var(--lum-fg)]">{{ req.companyName }}</span>
            <span v-if="req.courseCode" class="font-mono-num text-xs text-[var(--lum-muted)]">
              · {{ req.courseCode }}
            </span>
          </div>
          <p v-if="req.lecturerName" class="text-xs text-[var(--lum-muted)]">
            {{ locale === 'en' ? 'Lecturer' : 'Dozent' }}: {{ req.lecturerName }}
          </p>
          <p class="text-xs text-[var(--lum-fg)]">{{ req.reason }}</p>
          <div
            v-if="req.patch && Object.keys(req.patch).length > 0"
            class="flex flex-wrap gap-1 pt-0.5"
          >
            <span
              v-for="(val, key) in req.patch"
              :key="String(key)"
              class="rounded-md bg-[var(--lum-surface)]/80 px-2 py-0.5 font-mono text-[11px] text-[var(--lum-muted)]"
            >
              {{ key }}: {{ typeof val === 'object' ? JSON.stringify(val) : String(val) }}
            </span>
          </div>
        </div>

        <div v-if="isManagement" class="flex flex-wrap items-center gap-2">
          <UInput
            v-model="noteById[req.id]"
            size="xs"
            class="min-w-36 flex-1"
            :placeholder="locale === 'en' ? 'Optional note…' : 'Optionaler Hinweis…'"
          />
          <UButton
            color="success"
            variant="soft"
            size="xs"
            icon="i-lucide-check"
            :loading="busyId === req.id"
            @click="resolveRequest(req, 'approve')"
          >
            {{ locale === 'en' ? 'Approve' : 'Annehmen' }}
          </UButton>
          <UButton
            color="error"
            variant="soft"
            size="xs"
            icon="i-lucide-x"
            :loading="busyId === req.id"
            @click="resolveRequest(req, 'reject')"
          >
            {{ locale === 'en' ? 'Reject' : 'Ablehnen' }}
          </UButton>
        </div>
        <div v-else class="flex justify-end">
          <UButton
            color="neutral"
            variant="ghost"
            size="xs"
            icon="i-lucide-trash-2"
            :loading="busyId === req.id"
            @click="withdrawRequest(req)"
          >
            {{ locale === 'en' ? 'Withdraw' : 'Zurückziehen' }}
          </UButton>
        </div>
      </div>
    </div>
  </section>

  <UModal
    v-model:open="createOpen"
    :title="locale === 'en' ? 'Submit change request' : 'Änderungsantrag stellen'"
    :ui="{ content: 'sm:max-w-lg rounded-3xl surface-glass-modal' }"
    @update:open="(val) => !val && emit('clearPrefill')"
  >
    <template #body>
      <div class="space-y-4">
        <p class="text-xs text-[var(--lum-muted)]">
          {{
            locale === 'en'
              ? 'Published or near-term courses require Management approval for direct changes.'
              : 'Veröffentlichte oder fristnahe Kurse erfordern bei Änderungen eine Freigabe durch das Management.'
          }}
        </p>
        <UFormField :label="locale === 'en' ? 'Request type' : 'Art des Antrags'">
          <USelect v-model="form.requestType" :items="typeItems" value-key="value" class="w-full" />
        </UFormField>
        <template v-if="form.requestType === 'update_course'">
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <UFormField
              :label="locale === 'en' ? 'New title (optional)' : 'Neuer Titel (optional)'"
            >
              <UInput v-model="form.patchTitle" class="w-full" />
            </UFormField>
            <UFormField :label="locale === 'en' ? 'Class (optional)' : 'Klasse (optional)'">
              <UInput v-model="form.patchClassName" class="w-full" />
            </UFormField>
          </div>
          <UFormField
            :label="locale === 'en' ? 'Meeting link (optional)' : 'Meeting-Link (optional)'"
          >
            <UInput v-model="form.patchMeetingLink" type="url" class="w-full" />
          </UFormField>
          <UFormField
            :label="locale === 'en' ? 'New description (optional)' : 'Neue Beschreibung (optional)'"
          >
            <UTextarea v-model="form.patchDescription" :rows="2" class="w-full" />
          </UFormField>
        </template>
        <UFormField :label="locale === 'en' ? 'Reason' : 'Begründung'" required>
          <UTextarea
            v-model="form.reason"
            :rows="4"
            class="w-full"
            :placeholder="
              locale === 'en'
                ? 'Briefly explain why this change is needed…'
                : 'Kurz begründen, warum diese Änderung erforderlich ist…'
            "
          />
        </UFormField>
        <div class="flex justify-end gap-2">
          <UButton color="neutral" variant="ghost" @click="closeModal">
            {{ locale === 'en' ? 'Cancel' : 'Abbrechen' }}
          </UButton>
          <UButton
            class="btn-brand-gradient rounded-full"
            :disabled="form.reason.trim().length < 3"
            :loading="submitting"
            @click="submitRequest"
          >
            {{ locale === 'en' ? 'Send request' : 'Antrag absenden' }}
          </UButton>
        </div>
      </div>
    </template>
  </UModal>
</template>
