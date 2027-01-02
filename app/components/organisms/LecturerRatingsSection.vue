<script setup lang="ts">
import { formatApiError } from '~/utils/error'

export interface LecturerRatingItem {
  id: string
  companyId: string | null
  courseId: string | null
  authorName: string
  authorAvatarFileId?: string | null
  stars: number
  comment: string
  createdAt: string
}

const props = defineProps<{
  lecturerId: string
  ratings: LecturerRatingItem[]
}>()

const emit = defineEmits<{
  updated: []
}>()

const { locale, t } = useLocale()
const { user, isAdmin, isManagement, isCompany } = useAuthSession()
const toast = useToast()

const ratingStars = ref(5)
const ratingComment = ref('')
const savingRating = ref(false)

const editingRatingId = ref<string | null>(null)
const editStars = ref(5)
const editComment = ref('')
const savingEdit = ref(false)
const deleteConfirmOpen = ref(false)
const deleteTarget = ref<LecturerRatingItem | null>(null)
const deletingRating = ref(false)

function isOwnCompanyRating(r: LecturerRatingItem): boolean {
  return isCompany.value && Boolean(r.companyId && r.companyId === user.value?.companyId)
}

function canEdit(r: LecturerRatingItem): boolean {
  if (props.lecturerId === user.value?.id && !isAdmin.value) return false
  return isManagement.value || isOwnCompanyRating(r)
}

function canDelete(r: LecturerRatingItem): boolean {
  return isAdmin.value || isOwnCompanyRating(r)
}

function startEdit(r: LecturerRatingItem) {
  editingRatingId.value = r.id
  editStars.value = r.stars
  editComment.value = r.comment
}

async function submitRating() {
  if (!ratingComment.value.trim()) return
  savingRating.value = true
  try {
    await $fetch('/api/ratings', {
      method: 'POST',
      body: {
        lecturerId: props.lecturerId,
        stars: ratingStars.value,
        comment: ratingComment.value.trim(),
      },
    })
    ratingComment.value = ''
    ratingStars.value = 5
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Rating saved.' : 'Bewertung gespeichert.',
    })
    emit('updated')
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    savingRating.value = false
  }
}

async function saveEdit() {
  if (!editingRatingId.value || !editComment.value.trim()) return
  savingEdit.value = true
  try {
    await $fetch(`/api/ratings/${editingRatingId.value}`, {
      method: 'PUT',
      body: { stars: editStars.value, comment: editComment.value.trim() },
    })
    editingRatingId.value = null
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Rating updated.' : 'Bewertung aktualisiert.',
    })
    emit('updated')
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    savingEdit.value = false
  }
}

function promptDeleteRating(r: LecturerRatingItem) {
  deleteTarget.value = r
  deleteConfirmOpen.value = true
}

async function confirmDeleteRating() {
  if (!deleteTarget.value) return
  const ratingId = deleteTarget.value.id
  deletingRating.value = true
  try {
    await $fetch(`/api/ratings/${ratingId}`, { method: 'DELETE' })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Rating deleted.' : 'Bewertung gelöscht.',
    })
    deleteConfirmOpen.value = false
    deleteTarget.value = null
    emit('updated')
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    deletingRating.value = false
  }
}
</script>

<template>
  <div class="space-y-3">
    <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
      {{ t('directory.ratingsHeading') }}
    </h3>

    <div
      v-if="(isManagement || isCompany) && props.lecturerId !== user?.id"
      class="space-y-2.5 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] p-3.5"
    >
      <div class="text-xs font-semibold text-[var(--lum-fg)]">
        {{ t('directory.addRating') }}
      </div>
      <StarRatingInput v-model="ratingStars" />
      <UTextarea
        v-model="ratingComment"
        :rows="2"
        class="w-full"
        :placeholder="t('directory.commentLabel')"
      />
      <div class="flex justify-end">
        <UButton
          color="primary"
          size="sm"
          icon="i-lucide-star"
          :disabled="!ratingComment.trim()"
          :loading="savingRating"
          @click="submitRating"
        >
          {{ t('directory.addRating') }}
        </UButton>
      </div>
    </div>

    <p v-if="ratings.length === 0" class="text-xs text-[var(--lum-muted)]">
      {{ t('directory.noRatings') }}
    </p>
    <div v-else class="space-y-2">
      <div
        v-for="r in ratings"
        :key="r.id"
        class="rounded-xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] p-3"
      >
        <div class="flex items-start justify-between gap-2">
          <div class="flex min-w-0 items-center gap-2.5">
            <ToneAvatarOrb
              :name="r.authorName"
              :avatar-file-id="r.authorAvatarFileId ?? null"
              tone="yellow"
              size="sm"
            />
            <div class="min-w-0 space-y-0.5">
              <StarRatingInput
                v-if="editingRatingId !== r.id"
                :model-value="r.stars"
                readonly
                size="sm"
              />
              <div class="truncate text-xs font-medium text-[var(--lum-muted)]">
                {{ r.authorName }} ·
                <span class="font-mono-num">{{ r.createdAt.slice(0, 10) }}</span>
              </div>
            </div>
          </div>
          <div v-if="canEdit(r) || canDelete(r)" class="flex shrink-0 items-center gap-1">
            <UButton
              v-if="canEdit(r)"
              color="neutral"
              variant="ghost"
              size="xs"
              icon="i-lucide-pencil"
              :aria-label="t('common.edit')"
              @click="editingRatingId === r.id ? (editingRatingId = null) : startEdit(r)"
            />
            <UButton
              v-if="canDelete(r)"
              color="error"
              variant="ghost"
              size="xs"
              icon="i-lucide-trash-2"
              :aria-label="t('common.delete')"
              @click="promptDeleteRating(r)"
            />
          </div>
        </div>

        <div
          v-if="editingRatingId === r.id"
          class="mt-2.5 space-y-2 border-t border-[var(--lum-hairline)] pt-2.5"
        >
          <StarRatingInput v-model="editStars" size="sm" />
          <UTextarea v-model="editComment" :rows="2" class="w-full" />
          <div class="flex justify-end gap-2">
            <UButton color="neutral" variant="outline" size="xs" @click="editingRatingId = null">
              {{ t('common.cancel') }}
            </UButton>
            <UButton
              color="primary"
              size="xs"
              icon="i-lucide-save"
              :disabled="!editComment.trim()"
              :loading="savingEdit"
              @click="saveEdit"
            >
              {{ t('common.save') }}
            </UButton>
          </div>
        </div>
        <p v-else class="mt-2 text-xs leading-relaxed text-[var(--lum-fg)]">{{ r.comment }}</p>
      </div>
    </div>

    <ConfirmActionModal
      v-model:open="deleteConfirmOpen"
      :title="locale === 'en' ? 'Delete rating?' : 'Bewertung löschen?'"
      :description="
        deleteTarget
          ? `${deleteTarget.authorName} (${deleteTarget.stars}/5) — ${t('common.confirmDeleteDesc')}`
          : t('common.confirmDeleteDesc')
      "
      danger
      :loading="deletingRating"
      @confirm="confirmDeleteRating"
    />
  </div>
</template>
