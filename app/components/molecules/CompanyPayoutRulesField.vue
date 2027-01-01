<script setup lang="ts">
import type { CoursePayoutMode } from '#shared/schemas/common'

const mode = defineModel<CoursePayoutMode>('mode', { default: 'auto' })
const standardRaw = defineModel<string>('standardRaw', { default: '50' })
const seniorRaw = defineModel<string>('seniorRaw', { default: '' })

const { locale, t } = useLocale()
</script>

<template>
  <div class="tone-mint surface-bento space-y-2.5 rounded-2xl p-3.5 text-xs">
    <div class="font-semibold text-[var(--lum-fg)]">
      {{
        locale === 'en'
          ? 'Default lecturer payout (optional company rule)'
          : 'Standard-Dozentenvergütung (Unternehmensregel)'
      }}
    </div>
    <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
      <UFormField :label="locale === 'en' ? 'Mode' : 'Modus'">
        <USelect
          v-model="mode"
          :items="[
            { label: locale === 'en' ? 'Auto (profile)' : 'Auto (Profil)', value: 'auto' },
            { label: t('courses.payoutPercent'), value: 'percent' },
            { label: t('courses.payoutFixed'), value: 'fixed' },
            { label: t('courses.payoutDaily'), value: 'daily' },
          ]"
          value-key="value"
          class="w-full"
        />
      </UFormField>
      <UFormField
        v-if="mode !== 'auto'"
        :label="locale === 'en' ? 'Standard lecturer' : 'Standard Dozent'"
      >
        <UInput v-model="standardRaw" class="font-mono-num w-full" placeholder="2000,00" />
      </UFormField>
      <UFormField
        v-if="mode !== 'auto'"
        :label="locale === 'en' ? 'Senior lecturer (opt.)' : 'Senior Dozent (opt.)'"
      >
        <UInput v-model="seniorRaw" class="font-mono-num w-full" placeholder="2500,00" />
      </UFormField>
    </div>
  </div>
</template>
