<script setup lang="ts">
import {
  resolveLabelTone as sharedResolveLabelTone,
  type LuminoviaTone,
} from '#shared/schemas/common'
import type { WizardTemplateOption } from '~/components/organisms/CourseWizardModal.vue'

const props = withDefaults(
  defineProps<{
    templates: WizardTemplateOption[]
    loading?: boolean
    labelTones?: Record<string, LuminoviaTone>
  }>(),
  {
    loading: false,
    labelTones: () => ({}),
  },
)

const emit = defineEmits<{
  use: [tpl: WizardTemplateOption]
  edit: [tpl: WizardTemplateOption]
  delete: [tpl: WizardTemplateOption]
}>()

const { locale, t } = useLocale()
const resolveLabelTone = (label: string): LuminoviaTone =>
  sharedResolveLabelTone(label, props.labelTones)
</script>

<template>
  <div v-if="loading" class="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3">
    <div v-for="i in 6" :key="i" class="surface-bento tone-slate space-y-4 rounded-3xl p-5">
      <div class="flex items-center justify-between gap-2">
        <div class="shimmer-bar size-10 rounded-full" />
        <div class="shimmer-bar h-7 w-24 rounded-full" />
      </div>
      <div class="space-y-2">
        <div class="shimmer-bar h-5 w-3/4 rounded-full" />
        <div class="shimmer-bar h-4 w-full rounded-full" />
      </div>
      <div class="shimmer-bar h-9 w-full rounded-full" />
    </div>
  </div>
  <EmptyStateCard
    v-else-if="templates.length === 0"
    icon="i-lucide-bookmark-plus"
    :title="t('courses.noTemplates')"
    :description="t('courses.noTemplatesDesc')"
    tone="slate"
  />
  <div v-else class="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3">
    <article
      v-for="tpl in templates"
      :key="tpl.id"
      :class="`tone-${resolveLabelTone(tpl.labels?.[0] || tpl.title)}`"
      class="surface-bento surface-bento-interactive relative flex flex-col justify-between gap-4 overflow-hidden rounded-3xl p-5"
    >
      <div class="relative space-y-3.5">
        <div class="flex items-center justify-between gap-2">
          <ToneAvatarOrb icon="i-lucide-bookmark-plus" :tone="tpl.companyTone" size="md" />
          <div class="lum-subtile rounded-full px-3 py-1">
            <MoneyText
              :cents="tpl.companyPriceCents"
              :currency="tpl.currency ?? 'EUR'"
              class="text-sm"
            />
          </div>
        </div>

        <div class="space-y-1.5">
          <h3
            class="font-display line-clamp-2 text-base leading-snug font-bold break-words text-[var(--lum-fg)] sm:text-lg"
          >
            {{ tpl.title }}
          </h3>
          <p class="line-clamp-2 text-sm leading-relaxed text-[var(--lum-muted)]">
            {{ tpl.description }}
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-1.5">
          <CompanyToneBadge
            :name="tpl.companyName"
            :code="tpl.companyCode"
            :tone="tpl.companyTone"
          />
          <span
            v-if="tpl.className?.trim()"
            class="lum-glass-pill font-mono-num inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold text-[var(--lum-fg)]"
          >
            <UIcon
              name="i-lucide-users"
              class="size-3 text-[var(--lum-primary)]"
              aria-hidden="true"
            />
            <span>{{ tpl.className.trim() }}</span>
          </span>
          <CourseStatusBadge status="template" />
        </div>

        <div v-if="tpl.labels && tpl.labels.length > 0" class="flex flex-wrap items-center gap-1.5">
          <span
            v-for="lbl in tpl.labels"
            :key="lbl"
            :class="`tone-${resolveLabelTone(lbl)}`"
            class="lum-pill-tone inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold"
          >
            <UIcon name="i-lucide-tag" class="size-2.5 shrink-0" aria-hidden="true" />
            <span>{{ lbl }}</span>
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-1.5">
          <UBadge
            color="neutral"
            variant="subtle"
            size="xs"
            icon="i-lucide-calendar"
            class="rounded-full"
          >
            {{ tpl.defaultSessions.length }} {{ t('courses.sessions') }}
          </UBadge>
          <UBadge
            v-if="tpl.accessType === 'meeting_link'"
            color="info"
            variant="subtle"
            size="xs"
            icon="i-lucide-link"
            class="rounded-full"
          >
            {{ locale === 'en' ? 'Meeting Link' : 'Meeting-Link' }}
          </UBadge>
          <UBadge
            v-else
            :color="tpl.credentialsProvided ? 'success' : 'neutral'"
            variant="subtle"
            size="xs"
            icon="i-lucide-key-round"
            class="rounded-full"
          >
            {{
              tpl.credentialsProvided
                ? locale === 'en'
                  ? 'Credentials ready'
                  : 'Zugangsdaten bereit'
                : locale === 'en'
                  ? 'Credentials'
                  : 'Zugangsdaten'
            }}
          </UBadge>
          <UBadge
            v-if="tpl.requiresExam"
            color="warning"
            variant="subtle"
            size="xs"
            icon="i-lucide-clipboard-check"
            class="rounded-full"
          >
            {{ locale === 'en' ? 'Exam' : 'Klausur' }}
          </UBadge>
          <UBadge
            v-if="tpl.requiresCertification"
            color="primary"
            variant="subtle"
            size="xs"
            icon="i-lucide-award"
            class="rounded-full"
          >
            {{ locale === 'en' ? 'Certificate' : 'Zertifikat' }}
          </UBadge>
        </div>
      </div>

      <div
        class="relative flex items-center justify-between gap-2 border-t border-[var(--lum-hairline)]/70 pt-3"
      >
        <UButton
          color="primary"
          variant="soft"
          size="sm"
          icon="i-lucide-plus"
          class="rounded-full"
          @click="emit('use', tpl)"
        >
          {{ t('courses.useTemplate') }}
        </UButton>
        <div class="flex items-center gap-1">
          <UButton
            color="neutral"
            variant="ghost"
            size="sm"
            icon="i-lucide-pencil"
            class="rounded-full"
            :aria-label="locale === 'en' ? 'Edit template' : 'Vorlage bearbeiten'"
            @click="emit('edit', tpl)"
          />
          <UButton
            color="error"
            variant="ghost"
            size="sm"
            icon="i-lucide-trash-2"
            class="rounded-full"
            :aria-label="t('courses.deleteTemplate')"
            @click="emit('delete', tpl)"
          />
        </div>
      </div>
    </article>
  </div>
</template>
