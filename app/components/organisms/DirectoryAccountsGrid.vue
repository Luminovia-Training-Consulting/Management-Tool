<script setup lang="ts">
import type { LuminoviaTone, UserRole } from '#shared/schemas/common'

export interface AccountUserRow {
  id: string
  email: string
  name: string
  role: UserRole
  companyId: string | null
  companyName: string | null
  isLecturer?: boolean
  canBookCourses?: boolean
  bio: string
  avatarFileId: string | null
  isActive: boolean
  createdAt: string
}

const props = defineProps<{
  users: AccountUserRow[]
  loading: boolean
  currentUserId: string
}>()

const emit = defineEmits<{
  editUser: [user: AccountUserRow]
  sendInvite: [user: AccountUserRow]
  toggleStatus: [user: AccountUserRow]
  deleteUser: [user: AccountUserRow]
}>()

const { locale, t } = useLocale()
const { isAdmin } = useAuthSession()

function roleTone(role: UserRole): LuminoviaTone {
  switch (role) {
    case 'admin':
      return 'blue'
    case 'manager':
      return 'sky'
    case 'lecturer':
      return 'mint'
    case 'company':
      return 'lilac'
  }
}

function roleColor(role: UserRole): 'primary' | 'info' | 'success' | 'warning' {
  switch (role) {
    case 'admin':
      return 'primary'
    case 'manager':
      return 'warning'
    case 'lecturer':
      return 'success'
    case 'company':
      return 'info'
  }
}

function canModifyTarget(acc: AccountUserRow): boolean {
  if (isAdmin.value) return true
  return acc.role !== 'admin'
}
</script>

<template>
  <div v-if="loading" class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
    <div v-for="n in 6" :key="n" class="tone-slate surface-bento space-y-4 rounded-3xl p-5">
      <div class="flex items-center gap-3">
        <div class="shimmer-bar size-12 shrink-0 rounded-full" />
        <div class="flex-1 space-y-2">
          <div class="shimmer-bar h-4 w-2/3 rounded-full" />
          <div class="shimmer-bar h-3 w-1/2 rounded-full" />
        </div>
      </div>
      <div class="shimmer-bar h-10 rounded-2xl" />
    </div>
  </div>

  <EmptyStateCard
    v-else-if="users.length === 0"
    icon="i-lucide-users"
    :title="t('common.noResults')"
    tone="blue"
  />

  <div
    v-else
    role="region"
    :aria-label="locale === 'en' ? 'Accounts' : 'Accounts'"
    class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
  >
    <article
      v-for="acc in props.users"
      :key="acc.id"
      :class="`tone-${roleTone(acc.role)}`"
      class="surface-tile surface-tile-interactive relative flex h-full flex-col justify-between gap-4 overflow-hidden rounded-3xl p-5"
    >
      <span
        class="pointer-events-none absolute -top-10 -right-10 size-28 rounded-full opacity-20 blur-2xl"
        style="background: var(--tone)"
        aria-hidden="true"
      />

      <div class="relative space-y-3">
        <div class="flex items-start justify-between gap-3">
          <div class="flex min-w-0 items-center gap-3">
            <ToneAvatarOrb
              :name="acc.name"
              :avatar-file-id="acc.avatarFileId"
              :tone="roleTone(acc.role)"
              size="lg"
            />
            <div class="min-w-0">
              <div class="font-display truncate text-base font-bold text-[var(--lum-fg)]">
                {{ acc.name }}
              </div>
              <div class="font-mono-num truncate text-xs text-[var(--lum-muted)]">
                {{ acc.email }}
              </div>
            </div>
          </div>

          <UBadge
            :color="acc.isActive ? 'success' : 'error'"
            variant="subtle"
            size="sm"
            :icon="acc.isActive ? 'i-lucide-check-circle' : 'i-lucide-lock'"
            class="shrink-0 rounded-full"
          >
            {{
              acc.isActive
                ? locale === 'en'
                  ? 'Active'
                  : 'Aktiv'
                : locale === 'en'
                  ? 'Locked'
                  : 'Gesperrt'
            }}
          </UBadge>
        </div>

        <div class="flex flex-wrap items-center gap-1.5">
          <UBadge :color="roleColor(acc.role)" variant="subtle" size="xs" class="rounded-full">
            {{ t(`roles.${acc.role}`) }}
          </UBadge>
          <UBadge
            v-if="acc.role !== 'lecturer' && acc.isLecturer"
            color="success"
            variant="subtle"
            size="xs"
            icon="i-lucide-graduation-cap"
            class="rounded-full"
          >
            {{ locale === 'en' ? 'Dual Role (Lecturer)' : 'Dual-Account (Dozent)' }}
          </UBadge>
          <UBadge
            v-if="acc.role === 'lecturer' || acc.isLecturer"
            :color="acc.canBookCourses ? 'success' : 'warning'"
            variant="subtle"
            size="xs"
            :icon="acc.canBookCourses ? 'i-lucide-calendar-check' : 'i-lucide-clock'"
            class="rounded-full"
          >
            {{ acc.canBookCourses ? t('directory.bookingActive') : t('directory.bookingLocked') }}
          </UBadge>
          <span v-if="acc.companyName" class="truncate text-xs text-[var(--lum-muted)]">
            {{ acc.companyName }}
          </span>
        </div>

        <p v-if="acc.bio" class="line-clamp-2 text-xs leading-relaxed text-[var(--lum-muted)]">
          {{ acc.bio }}
        </p>
      </div>

      <div
        class="relative flex flex-wrap items-center justify-between gap-2 border-t border-[var(--lum-hairline)] pt-3"
      >
        <span class="font-mono-num text-[11px] text-[var(--lum-muted)]">
          {{ acc.createdAt.slice(0, 10) }}
        </span>

        <div class="flex items-center gap-1.5">
          <UButton
            v-if="canModifyTarget(acc)"
            color="primary"
            variant="soft"
            size="xs"
            icon="i-lucide-mail"
            class="rounded-full"
            :title="locale === 'en' ? 'Send invite link' : 'Einladungslink senden'"
            :aria-label="locale === 'en' ? 'Send invite link' : 'Einladungslink senden'"
            @click="emit('sendInvite', acc)"
          />
          <UButton
            v-if="canModifyTarget(acc)"
            color="neutral"
            variant="soft"
            size="xs"
            icon="i-lucide-pencil"
            class="rounded-full"
            :aria-label="t('common.edit')"
            @click="emit('editUser', acc)"
          />
          <UButton
            v-if="canModifyTarget(acc)"
            :disabled="acc.id === currentUserId"
            :color="acc.isActive ? 'warning' : 'success'"
            variant="soft"
            size="xs"
            :icon="acc.isActive ? 'i-lucide-lock' : 'i-lucide-lock-open'"
            class="rounded-full"
            @click="emit('toggleStatus', acc)"
          >
            {{
              acc.isActive
                ? locale === 'en'
                  ? 'Lock'
                  : 'Sperren'
                : locale === 'en'
                  ? 'Unlock'
                  : 'Entsperren'
            }}
          </UButton>
          <UButton
            v-if="isAdmin"
            :disabled="acc.id === currentUserId"
            color="error"
            variant="soft"
            size="xs"
            icon="i-lucide-trash-2"
            class="rounded-full"
            :aria-label="t('common.delete')"
            @click="emit('deleteUser', acc)"
          />
        </div>
      </div>
    </article>
  </div>
</template>
