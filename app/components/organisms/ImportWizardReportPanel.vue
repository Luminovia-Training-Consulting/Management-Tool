<script setup lang="ts">
import type { ImportExecutionReportDto } from '#shared/schemas/import-export'
import { downloadJson } from '~/utils/download'

const props = defineProps<{
  report: ImportExecutionReportDto
}>()

const emit = defineEmits<{
  reset: []
}>()

const { locale } = useLocale()

const outcomeFilter = ref<'all' | 'imported' | 'skipped' | 'failed'>('all')

const filteredItems = computed(() =>
  outcomeFilter.value === 'all'
    ? props.report.items
    : props.report.items.filter((item) => item.outcome === outcomeFilter.value),
)

function downloadReportJson() {
  const datePart = props.report.executedAt.slice(0, 10) || 'report'
  downloadJson(props.report, `luminovia-import-report-${datePart}.json`)
}

function outcomeTone(item: ImportExecutionReportDto['items'][number]): string {
  if (item.outcome === 'imported') return item.reasonCode ? 'tone-sky' : 'tone-mint'
  if (item.outcome === 'skipped') return 'tone-yellow'
  return 'tone-pink'
}

function outcomeLabel(item: ImportExecutionReportDto['items'][number]): string {
  if (item.outcome === 'imported') {
    if (item.reasonCode) {
      return locale.value === 'en' ? 'Imported (adjusted)' : 'Angepasst importiert'
    }
    return locale.value === 'en' ? '100% Imported' : '100% Importiert'
  }
  if (item.outcome === 'skipped') return locale.value === 'en' ? 'Skipped' : 'Übersprungen'
  return locale.value === 'en' ? 'Failed' : 'Fehlgeschlagen'
}
</script>

<template>
  <section
    class="lum-card space-y-4 rounded-3xl p-5"
    :aria-label="locale === 'en' ? 'Import execution report' : 'Import-Bericht'"
  >
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center gap-2.5">
        <ToneAvatarOrb icon="i-lucide-file-check-2" tone="mint" size="sm" />
        <div>
          <h3 class="font-display text-base font-bold text-[var(--lum-fg)]">
            {{ locale === 'en' ? 'Import Report (luminovia.v1)' : 'Import-Bericht (luminovia.v1)' }}
          </h3>
          <p class="text-xs text-[var(--lum-muted)]">
            {{
              locale === 'en'
                ? `${report.summary.totalCandidates} total item(s) processed`
                : `${report.summary.totalCandidates} Einträge insgesamt ausgewertet`
            }}
          </p>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <UButton
          color="primary"
          variant="soft"
          size="sm"
          icon="i-lucide-file-down"
          class="rounded-full px-4"
          @click="downloadReportJson"
        >
          {{
            locale === 'en' ? 'Download report as JSON' : 'Import-Bericht als JSON herunterladen'
          }}
        </UButton>
        <UButton
          color="neutral"
          variant="outline"
          size="sm"
          icon="i-lucide-rotate-ccw"
          class="rounded-full px-4"
          @click="emit('reset')"
        >
          {{ locale === 'en' ? 'Start another import' : 'Weiteren Import starten' }}
        </UButton>
      </div>
    </div>

    <div class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="lum-glass-pill font-mono-num inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
        :class="
          outcomeFilter === 'all'
            ? 'bg-[var(--lum-primary)] text-[var(--lum-primary-fg)] border-transparent'
            : 'text-[var(--lum-fg)]'
        "
        @click="outcomeFilter = 'all'"
      >
        {{ locale === 'en' ? 'All' : 'Alle' }}: {{ report.summary.totalCandidates }}
      </button>
      <button
        type="button"
        class="tone-mint lum-pill-tone font-mono-num inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
        :class="outcomeFilter === 'imported' ? 'ring-2 ring-[var(--tone-vivid)]/60' : ''"
        @click="outcomeFilter = 'imported'"
      >
        <UIcon name="i-lucide-check-circle-2" class="size-3.5" aria-hidden="true" />
        {{ locale === 'en' ? 'Imported' : 'Importiert' }}: {{ report.summary.imported }}
      </button>
      <button
        type="button"
        class="tone-yellow lum-pill-tone font-mono-num inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
        :class="outcomeFilter === 'skipped' ? 'ring-2 ring-[var(--tone-vivid)]/60' : ''"
        @click="outcomeFilter = 'skipped'"
      >
        <UIcon name="i-lucide-skip-forward" class="size-3.5" aria-hidden="true" />
        {{ locale === 'en' ? 'Skipped' : 'Übersprungen' }}: {{ report.summary.skipped }}
      </button>
      <button
        type="button"
        class="tone-pink lum-pill-tone font-mono-num inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
        :class="outcomeFilter === 'failed' ? 'ring-2 ring-[var(--tone-vivid)]/60' : ''"
        @click="outcomeFilter = 'failed'"
      >
        <UIcon name="i-lucide-x-circle" class="size-3.5" aria-hidden="true" />
        {{ locale === 'en' ? 'Failed' : 'Fehlgeschlagen' }}: {{ report.summary.failed }}
      </button>
      <span
        v-if="report.summary.createdCompanies > 0"
        class="tone-peach lum-pill-tone font-mono-num inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
      >
        <UIcon name="i-lucide-building-2" class="size-3.5" aria-hidden="true" />
        +{{ report.summary.createdCompanies }}
        {{ locale === 'en' ? 'companies' : 'Unternehmen' }}
      </span>
      <span
        v-if="report.summary.createdCompanyAccounts > 0"
        class="tone-sky lum-pill-tone font-mono-num inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
      >
        <UIcon name="i-lucide-user-plus" class="size-3.5" aria-hidden="true" />
        +{{ report.summary.createdCompanyAccounts }}
        {{ locale === 'en' ? 'company logins' : 'Unternehmens-Accounts' }}
      </span>
      <span
        v-if="report.summary.createdLecturerAccounts > 0"
        class="tone-lilac lum-pill-tone font-mono-num inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
      >
        <UIcon name="i-lucide-graduation-cap" class="size-3.5" aria-hidden="true" />
        +{{ report.summary.createdLecturerAccounts }}
        {{ locale === 'en' ? 'lecturer accounts' : 'Dozenten-Accounts' }}
      </span>
    </div>

    <div
      v-if="report.createdCompanies.length > 0 || report.createdAccounts.length > 0"
      class="lum-subtile flex flex-wrap gap-1.5 rounded-2xl p-3 text-xs"
    >
      <span
        v-for="co in report.createdCompanies"
        :key="`co-${co.id}`"
        class="tone-peach lum-pill-tone inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-medium"
      >
        {{ co.code }} · {{ co.name }}
      </span>
      <span
        v-for="acc in report.createdAccounts"
        :key="`acc-${acc.id}`"
        class="tone-sky lum-pill-tone font-mono-num inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-medium"
      >
        {{ acc.email }} ({{
          acc.role === 'senior_lecturer'
            ? locale === 'en'
              ? 'Senior Lecturer'
              : 'Senior-Dozent'
            : acc.role === 'lecturer'
              ? locale === 'en'
                ? 'Lecturer'
                : 'Dozent'
              : acc.role === 'company'
                ? locale === 'en'
                  ? 'Company'
                  : 'Unternehmen'
                : acc.role
        }})
      </span>
    </div>

    <div class="lum-scrollbar max-h-72 space-y-1.5 overflow-y-auto pr-1">
      <div
        v-for="item in filteredItems"
        :key="`${item.clientKey}-${item.outcome}-${item.reasonCode ?? ''}`"
        class="lum-subtile flex flex-wrap items-start justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-xs"
      >
        <div class="min-w-0 flex-1 space-y-0.5">
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-semibold text-[var(--lum-fg)]">{{ item.title }}</span>
            <span v-if="item.courseCode" class="font-mono-num text-[var(--lum-muted)]">
              {{ item.courseCode }}
            </span>
          </div>
          <p class="text-[var(--lum-muted)]">
            <span class="font-mono-num">{{ item.sourceFile }}</span> · {{ item.message }}
            <span v-if="item.reasonCode" class="font-mono-num ml-1 opacity-80">
              [{{ item.reasonCode }}]
            </span>
          </p>
        </div>
        <span
          :class="outcomeTone(item)"
          class="lum-pill-tone shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold"
        >
          {{ outcomeLabel(item) }}
        </span>
      </div>
    </div>
  </section>
</template>
