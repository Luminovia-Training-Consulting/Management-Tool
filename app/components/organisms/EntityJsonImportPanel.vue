<script setup lang="ts">
import {
  IMPORT_EXPORT_SCHEMA_VERSION,
  UNIVERSAL_IMPORT_ENTITIES,
  type UniversalImportEntity,
} from '#shared/schemas/import-export'
import { formatApiError } from '~/utils/error'

interface ImportEntityResult {
  entity: string
  importedCount: number
  details?: Record<string, unknown>
}

interface ParsedPreview {
  valid: boolean
  entity?: UniversalImportEntity
  schemaVersion?: string
  count?: number
  countKind?: 'items' | 'keys'
  error?: string
}

const emit = defineEmits<{
  imported: [result: ImportEntityResult]
}>()

const { locale, t } = useLocale()
const { isAdmin, isManagement, isCompany } = useAuthSession()
const toast = useToast()

const rawText = ref('')
const selectedFileName = ref('')
const submitting = ref(false)
const errorMsg = ref<string | null>(null)
const resultBanner = ref<ImportEntityResult | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)

const SAMPLE_WIKI_JSON = {
  schemaVersion: IMPORT_EXPORT_SCHEMA_VERSION,
  entity: 'wiki',
  items: [
    {
      slug: 'schnellstart-universeller-import',
      category: 'import_export',
      tone: 'peach',
      titleDe: 'Schnellstart: Universeller JSON-Import',
      titleEn: 'Quickstart: Universal JSON Import',
      summaryDe: 'So importierst du beliebige luminovia.v1 JSON-Dateien sicher und rollenbasiert.',
      summaryEn: 'How to import any luminovia.v1 JSON envelope securely with role checks.',
      bodyDe:
        'Lade eine exportierte luminovia.v1 JSON-Datei hoch oder füge den Inhalt direkt ein. Der Server prüft Schema und Rollenrechte automatisch innerhalb einer Transaktion.',
      bodyEn:
        'Upload an exported luminovia.v1 JSON file or paste its contents directly. The server validates schema and role permissions automatically inside a transaction.',
      sortOrder: 90,
    },
  ],
}

const SAMPLE_TEMPLATE_JSON = {
  schemaVersion: IMPORT_EXPORT_SCHEMA_VERSION,
  entity: 'templates',
  items: [
    {
      title: 'Cloud & Kubernetes Praxis-Workshop',
      description:
        'Zweitägiger Intensivkurs zu Container-Orchestrierung, Deployment-Pipelines und Observability.',
      requiresExam: false,
      requiresCertification: true,
      accessType: 'meeting_link',
      credentialsProvided: false,
      meetingLink: 'https://meet.luminovia.example/k8s-workshop',
      companyPriceCents: 360000,
      lecturerPayoutOverrideMode: 'auto',
      defaultSessions: [
        {
          startDate: '2027-05-10',
          endDate: '2027-05-11',
          startTime: '09:00',
          endTime: '16:30',
          label: 'Tag 1 & 2',
        },
      ],
      internalNotes: '',
    },
  ],
}

const validEntitySet = new Set<string>(UNIVERSAL_IMPORT_ENTITIES)

const preview = computed<ParsedPreview | null>(() => {
  const trimmed = rawText.value.trim()
  if (!trimmed) return null

  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return {
      valid: false,
      error: locale.value === 'en' ? 'Invalid JSON syntax.' : 'Ungültige JSON-Syntax.',
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      valid: false,
      error:
        locale.value === 'en'
          ? 'Expected a JSON envelope object.'
          : 'Erwartet ein JSON-Envelope-Objekt.',
    }
  }

  const record = parsed as Record<string, unknown>
  const entity = typeof record.entity === 'string' ? record.entity.trim() : ''
  if (entity === 'finance') {
    return {
      valid: false,
      error:
        locale.value === 'en'
          ? 'Finance exports are computed analytics summaries. Import courses, invoices, or ratings to populate financial records.'
          : 'Finanz-Exporte sind berechnete Auswertungen. Importiere Kurse, Rechnungen oder Bewertungen, um die Finanzdaten aufzubauen.',
    }
  }
  if (!validEntitySet.has(entity)) {
    return {
      valid: false,
      error:
        locale.value === 'en'
          ? `Unsupported or missing entity (${entity || 'none'}).`
          : `Nicht unterstützte oder fehlende Entität (${entity || 'keine'}).`,
    }
  }
  if (isCompany.value && ['companies', 'lecturers', 'invoices', 'wiki', 'logs'].includes(entity)) {
    return {
      valid: false,
      error:
        locale.value === 'en'
          ? `Companies cannot import "${entity}". Allowed: courses, templates, ratings, tickets, bundle.`
          : `Unternehmen können "${entity}" nicht importieren. Erlaubt: Kurse, Vorlagen, Bewertungen, Tickets, Bundle.`,
    }
  }
  if (!isAdmin.value && entity === 'logs') {
    return {
      valid: false,
      error:
        locale.value === 'en'
          ? 'Only admins can import audit logs.'
          : 'Nur Administratoren können Audit-Protokolle importieren.',
    }
  }

  let count = 0
  let countKind: 'items' | 'keys' = 'items'
  if (Array.isArray(record.items)) {
    count = record.items.length
    countKind = 'items'
  } else if (Array.isArray(record.data)) {
    count = record.data.length
    countKind = 'items'
  } else if (record.data && typeof record.data === 'object') {
    count = Object.keys(record.data as Record<string, unknown>).length
    countKind = 'keys'
  }

  return {
    valid: true,
    entity: entity as UniversalImportEntity,
    schemaVersion:
      typeof record.schemaVersion === 'string'
        ? record.schemaVersion
        : IMPORT_EXPORT_SCHEMA_VERSION,
    count,
    countKind,
  }
})

const detailChips = computed(() => {
  const details = resultBanner.value?.details
  if (!details || typeof details !== 'object') return []
  return Object.entries(details)
    .filter(([, val]) => val !== null && val !== undefined && typeof val !== 'object')
    .map(([key, val]) => ({ key, value: String(val) }))
})

const draggingFile = ref(false)

async function loadJsonFile(file: File | undefined | null) {
  if (!file) return
  errorMsg.value = null
  resultBanner.value = null
  if (file.size > 20 * 1024 * 1024) {
    errorMsg.value =
      locale.value === 'en'
        ? 'File exceeds maximum allowed size of 20 MB.'
        : 'Datei überschreitet die maximale Größe von 20 MB.'
    return
  }
  try {
    rawText.value = await file.text()
    selectedFileName.value = file.name
  } catch {
    errorMsg.value =
      locale.value === 'en' ? 'Could not read selected file.' : 'Datei konnte nicht gelesen werden.'
  }
}

async function onFileSelected(event: Event) {
  const input = event.target as HTMLInputElement
  await loadJsonFile(input.files?.[0])
  input.value = ''
}

async function onDropFile(event: DragEvent) {
  draggingFile.value = false
  await loadJsonFile(event.dataTransfer?.files?.[0])
}

function loadWikiSample() {
  errorMsg.value = null
  resultBanner.value = null
  selectedFileName.value = 'sample-wiki-luminovia-v1.json'
  rawText.value = JSON.stringify(SAMPLE_WIKI_JSON, null, 2)
}

function loadTemplateSample() {
  errorMsg.value = null
  resultBanner.value = null
  selectedFileName.value = 'sample-templates-luminovia-v1.json'
  rawText.value = JSON.stringify(SAMPLE_TEMPLATE_JSON, null, 2)
}

function clearInput() {
  rawText.value = ''
  selectedFileName.value = ''
  errorMsg.value = null
  resultBanner.value = null
}

async function runUniversalImport() {
  if (submitting.value || !rawText.value.trim()) return
  errorMsg.value = null
  resultBanner.value = null
  submitting.value = true

  try {
    const res = await $fetch<ImportEntityResult>('/api/import/entity', {
      method: 'POST',
      body: { json: rawText.value },
    })
    const normalized: ImportEntityResult = {
      entity: res?.entity ?? preview.value?.entity ?? 'unknown',
      importedCount: typeof res?.importedCount === 'number' ? res.importedCount : 0,
      details: res?.details,
    }
    resultBanner.value = normalized
    toast.add({
      color: 'success',
      title: t('importExport.universalImported', {
        count: normalized.importedCount,
        entity: normalized.entity,
      }),
    })
    clearGlobalSearchCache()
    emit('imported', normalized)
  } catch (err) {
    errorMsg.value = formatApiError(err, locale.value)
    toast.add({ color: 'error', title: errorMsg.value })
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <div class="lum-card space-y-5 rounded-3xl p-5 sm:p-6">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="space-y-1">
        <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">
          {{ t('importExport.tabUniversalImport') }}
        </h2>
        <p class="text-xs leading-relaxed text-[var(--lum-muted)]">
          {{ t('importExport.universalDropHint') }}
        </p>
      </div>
      <span
        class="tone-slate lum-pill-tone font-mono-num inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
      >
        <UIcon name="i-lucide-file-code" class="size-3.5" aria-hidden="true" />
        luminovia.v1
      </span>
    </div>

    <UAlert
      v-if="errorMsg"
      color="error"
      variant="subtle"
      icon="i-lucide-alert-triangle"
      :title="errorMsg"
      class="rounded-2xl"
    />

    <UAlert
      v-if="resultBanner"
      color="success"
      variant="subtle"
      icon="i-lucide-check-circle"
      class="rounded-2xl"
      :title="
        t('importExport.universalImported', {
          count: resultBanner.importedCount,
          entity: resultBanner.entity,
        })
      "
    >
      <template v-if="detailChips.length > 0" #description>
        <div class="mt-2.5 flex flex-wrap gap-1.5">
          <span
            v-for="chip in detailChips"
            :key="chip.key"
            class="tone-mint lum-pill-tone font-mono-num inline-flex items-center rounded-full px-3 py-0.5 text-xs font-semibold"
          >
            {{ chip.key }}: {{ chip.value }}
          </span>
        </div>
      </template>
    </UAlert>

    <!-- File Picker & Quick Samples -->
    <div
      class="lum-card relative flex flex-wrap items-center justify-between gap-4 rounded-2xl border-dashed bg-[var(--lum-surface-muted)]/40 p-5 transition-colors"
      :class="draggingFile ? 'border-[var(--lum-primary)] bg-[var(--lum-accent)]/30' : ''"
      @dragover.prevent="draggingFile = true"
      @dragleave.prevent="draggingFile = false"
      @drop.prevent="onDropFile"
    >
      <div class="relative flex min-w-0 flex-wrap items-center gap-3">
        <ToneAvatarOrb icon="i-lucide-database" tone="slate" size="md" />
        <input
          id="universal-json-file"
          ref="fileInputRef"
          type="file"
          accept=".json,application/json"
          class="sr-only"
          :aria-label="t('importExport.universalDropHint')"
          @change="onFileSelected"
        />
        <div class="flex flex-wrap items-center gap-2">
          <UButton
            color="primary"
            icon="i-lucide-upload"
            size="sm"
            class="rounded-full px-4"
            @click="fileInputRef?.click()"
          >
            {{ t('common.upload') }}
          </UButton>
          <UButton
            v-if="isManagement"
            color="neutral"
            variant="outline"
            icon="i-lucide-book-text"
            size="sm"
            class="rounded-full bg-[var(--lum-surface)]/80 px-4"
            @click="loadWikiSample"
          >
            {{ locale === 'en' ? 'Wiki sample' : 'Wiki-Beispiel' }}
          </UButton>
          <UButton
            v-if="isManagement || isCompany"
            color="neutral"
            variant="outline"
            icon="i-lucide-bookmark-plus"
            size="sm"
            class="rounded-full bg-[var(--lum-surface)]/80 px-4"
            @click="loadTemplateSample"
          >
            {{ locale === 'en' ? 'Template sample' : 'Vorlagen-Beispiel' }}
          </UButton>
        </div>
      </div>

      <span
        v-if="selectedFileName"
        class="font-mono-num relative inline-flex max-w-full items-center gap-1.5 truncate rounded-full border border-[var(--lum-hairline)] bg-[var(--lum-surface)]/85 px-3 py-1 text-xs font-medium text-[var(--lum-fg)]"
      >
        <UIcon name="i-lucide-file-text" class="size-3.5 shrink-0" aria-hidden="true" />
        <span class="truncate">{{ selectedFileName }}</span>
      </span>
    </div>

    <!-- JSON Textarea -->
    <UFormField label="luminovia.v1 JSON">
      <UTextarea
        v-model="rawText"
        :rows="12"
        class="font-mono-num w-full text-xs"
        :ui="{ base: 'rounded-2xl' }"
        :placeholder="`{\n  &quot;schemaVersion&quot;: &quot;luminovia.v1&quot;,\n  &quot;entity&quot;: &quot;wiki&quot;,\n  &quot;items&quot;: []\n}`"
      />
    </UFormField>

    <!-- Live Client-Side Preview -->
    <div v-if="preview" class="flex flex-wrap items-center gap-2">
      <template v-if="preview.valid">
        <span
          class="tone-lilac lum-pill-tone inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
        >
          <UIcon name="i-lucide-database" class="size-3.5" aria-hidden="true" />
          {{ locale === 'en' ? 'Entity' : 'Entität' }}: {{ preview.entity }}
        </span>
        <span
          class="tone-mint lum-pill-tone font-mono-num inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
        >
          <UIcon name="i-lucide-check-circle" class="size-3.5" aria-hidden="true" />
          {{
            preview.countKind === 'keys'
              ? locale === 'en'
                ? `${preview.count} data key(s)`
                : `${preview.count} Bereich(e)`
              : locale === 'en'
                ? `${preview.count} record(s)`
                : `${preview.count} Datensätze`
          }}
        </span>
        <span
          class="tone-slate lum-pill-tone font-mono-num inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold"
        >
          {{ preview.schemaVersion }}
        </span>
      </template>
      <span
        v-else
        class="tone-pink lum-pill-tone inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
      >
        <UIcon name="i-lucide-alert-circle" class="size-3.5" aria-hidden="true" />
        {{ preview.error }}
      </span>
    </div>

    <!-- Actions -->
    <div
      class="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--lum-hairline)] pt-4"
    >
      <UButton
        color="neutral"
        variant="outline"
        size="sm"
        class="rounded-full px-4"
        :disabled="!rawText && !resultBanner && !errorMsg"
        @click="clearInput"
      >
        {{ t('common.reset') }}
      </UButton>
      <UButton
        class="btn-brand-gradient rounded-full px-5"
        icon="i-lucide-check-circle"
        :disabled="!preview?.valid || submitting"
        :loading="submitting"
        @click="runUniversalImport"
      >
        {{ t('importExport.startImport') }}
      </UButton>
    </div>
  </div>
</template>
