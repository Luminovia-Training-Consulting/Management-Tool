<script setup lang="ts">
import {
  SAMPLE_COURSE_IMPORT_JSON,
  type ImportCourseItem,
  type ImportDetectedEntityDto,
  type ImportExecutionReportDto,
  type ImportParseError,
  type ImportTargetMode,
} from '#shared/schemas/import-export'

interface ImportCompanyOption {
  id: string
  code: string
  name: string
}

interface ImportLecturerOption {
  id: string
  name: string
  email: string
}

type ParsedImportItemExtended = Omit<ImportCourseItem, 'className' | 'labels'> & {
  className?: string
  labels?: string[]
}

interface EditableImportRow extends ParsedImportItemExtended {
  selected: boolean
  overrideCompanyId: string
  overrideLecturerId: string
  overrideTargetMode: string
}

const props = defineProps<{
  companies: ImportCompanyOption[]
  lecturers: ImportLecturerOption[]
}>()

const emit = defineEmits<{
  imported: [count: number]
}>()

const { locale, t } = useLocale()
const { user, isManagement, isCompany } = useAuthSession()
const toast = useToast()

const SENTINEL_GLOBAL = '__global__'
const SENTINEL_NONE = '__none__'
const SENTINEL_IGNORE = '__ignore__'

const step = ref<1 | 2 | 3 | 4>(1)
const parsing = ref(false)
const executing = ref(false)
const errorMsg = ref<string | null>(null)
const parseSourceName = ref<string>('')
const resultBanner = ref<{ courses: number; templates: number } | null>(null)
const executionReport = ref<ImportExecutionReportDto | null>(null)
const initialParseErrors = ref<ImportParseError[]>([])
const detectedCompanies = ref<ImportDetectedEntityDto[]>([])
const detectedLecturers = ref<ImportDetectedEntityDto[]>([])

const rows = ref<EditableImportRow[]>([])
const globalTargetMode = ref<ImportTargetMode>('draft')
const globalCompanyId = ref<string>(SENTINEL_NONE)
const globalLecturerId = ref<string>(SENTINEL_NONE)
const autoCreateCompanies = ref(true)
const autoCreateCompanyAccounts = ref(true)
const autoCreateLecturers = ref(true)
const skipDuplicates = ref(false)

const fileInputRef = ref<HTMLInputElement | null>(null)

const targetModeItems = computed(() => {
  const base = [
    { label: t('importExport.modeDraft'), value: 'draft' },
    { label: t('importExport.modePublished'), value: 'published' },
  ]
  if (isManagement.value) {
    base.push({ label: t('importExport.modeAssigned'), value: 'assigned' })
  }
  base.push({ label: t('importExport.modeTemplate'), value: 'template' })
  return base
})

const rowTargetModeItems = computed(() => [
  { label: locale.value === 'en' ? 'Global default' : 'Global', value: SENTINEL_GLOBAL },
  ...targetModeItems.value,
])

const globalCompanyItems = computed(() => [
  {
    label: locale.value === 'en' ? '— Keep from file —' : '— Aus Datei übernehmen —',
    value: SENTINEL_NONE,
  },
  ...props.companies.map((c) => ({ label: `${c.code} · ${c.name}`, value: c.id })),
])

const rowCompanyItems = computed(() => [
  { label: locale.value === 'en' ? 'Global default' : 'Global', value: SENTINEL_GLOBAL },
  ...props.companies.map((c) => ({ label: `${c.code} · ${c.name}`, value: c.id })),
])

const globalLecturerItems = computed(() => [
  {
    label: locale.value === 'en' ? '— Detect from file —' : '— Aus Datei erkennen —',
    value: SENTINEL_NONE,
  },
  {
    label:
      locale.value === 'en'
        ? '— Company only (ignore file lecturers) —'
        : '— Nur Unternehmen (Dozenten aus Datei ignorieren) —',
    value: SENTINEL_IGNORE,
  },
  ...props.lecturers.map((l) => ({ label: `${l.name} (${l.email})`, value: l.id })),
])

const rowLecturerItems = computed(() => [
  { label: locale.value === 'en' ? 'Global default' : 'Global', value: SENTINEL_GLOBAL },
  { label: locale.value === 'en' ? '— Unassigned —' : '— Offen —', value: SENTINEL_NONE },
  ...props.lecturers.map((l) => ({ label: l.name, value: l.id })),
])

const selectedRows = computed(() => rows.value.filter((r) => r.selected))

watch(
  () => props.companies,
  (list) => {
    if (
      isManagement.value &&
      rows.value.length === 0 &&
      globalCompanyId.value === SENTINEL_NONE &&
      list[0]
    ) {
      globalCompanyId.value = list[0].id
    }
  },
  { immediate: true },
)

function hydrateRows(items: ParsedImportItemExtended[]) {
  rows.value = items.map((item, idx) => ({
    ...item,
    clientKey: item.clientKey ?? `import-row-${idx + 1}`,
    selected: true,
    overrideCompanyId: SENTINEL_GLOBAL,
    overrideLecturerId: SENTINEL_GLOBAL,
    overrideTargetMode: SENTINEL_GLOBAL,
  }))
  const hasFileCompany = items.some((i) => Boolean(i.companyName || i.companyCode || i.companyId))
  if (isManagement.value) {
    globalCompanyId.value = hasFileCompany
      ? SENTINEL_NONE
      : (props.companies[0]?.id ?? SENTINEL_NONE)
  }
  if (rows.value.length > 0) {
    step.value = 2
  }
}

async function onFileSelected(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return

  errorMsg.value = null
  resultBanner.value = null
  executionReport.value = null
  initialParseErrors.value = []
  detectedCompanies.value = []
  detectedLecturers.value = []
  parsing.value = true
  parseSourceName.value = file.name

  try {
    const fd = new FormData()
    fd.append('file', file)
    const res = await $fetch<{
      items: ParsedImportItemExtended[]
      errors?: Array<{
        file?: string
        sourceFile?: string
        index?: number
        title?: string
        message: string
      }>
      detectedCompanies?: ImportDetectedEntityDto[]
      detectedLecturers?: ImportDetectedEntityDto[]
    }>('/api/import/parse', {
      method: 'POST',
      body: fd,
    })
    const items = res.items ?? []
    const parseErrors = res.errors ?? []
    initialParseErrors.value = parseErrors.map((err, idx) => ({
      sourceFile: err.sourceFile ?? err.file ?? file.name,
      index: err.index ?? idx,
      ...(err.title ? { title: err.title } : {}),
      message: err.message,
    }))
    detectedCompanies.value = res.detectedCompanies ?? []
    detectedLecturers.value = res.detectedLecturers ?? []
    if (parseErrors.length > 0) {
      errorMsg.value = parseErrors
        .map((err) => `${err.file ?? err.sourceFile ?? `#${(err.index ?? 0) + 1}`}: ${err.message}`)
        .join(' · ')
    }
    hydrateRows(items)
    if (items.length === 0 && parseErrors.length > 0) {
      toast.add({
        color: 'error',
        title:
          locale.value === 'en'
            ? `No valid courses found (${parseErrors.length} error(s)).`
            : `Keine gültigen Kurse erkannt (${parseErrors.length} Fehler).`,
      })
    } else {
      toast.add({
        color: parseErrors.length > 0 ? 'warning' : 'success',
        title: t('importExport.parsedSummary', { count: items.length }),
      })
    }
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    errorMsg.value = e?.data?.message ?? e?.message ?? 'Failed to parse file'
    toast.add({ color: 'error', title: errorMsg.value })
  } finally {
    parsing.value = false
    input.value = ''
  }
}

async function loadSampleJson() {
  errorMsg.value = null
  resultBanner.value = null
  executionReport.value = null
  initialParseErrors.value = []
  detectedCompanies.value = []
  detectedLecturers.value = []
  parsing.value = true
  parseSourceName.value = 'sample-luminovia-v1.json'
  try {
    const res = await $fetch<{
      items: ParsedImportItemExtended[]
      errors?: Array<{
        file?: string
        sourceFile?: string
        index?: number
        title?: string
        message: string
      }>
      detectedCompanies?: ImportDetectedEntityDto[]
      detectedLecturers?: ImportDetectedEntityDto[]
    }>('/api/import/parse', {
      method: 'POST',
      body: { json: SAMPLE_COURSE_IMPORT_JSON },
    })
    const items = res.items ?? []
    const parseErrors = res.errors ?? []
    detectedCompanies.value = res.detectedCompanies ?? []
    detectedLecturers.value = res.detectedLecturers ?? []
    if (parseErrors.length > 0) {
      errorMsg.value = parseErrors
        .map((err) => `${err.file ?? err.sourceFile ?? `#${(err.index ?? 0) + 1}`}: ${err.message}`)
        .join(' · ')
    }
    hydrateRows(items)
    toast.add({
      color: parseErrors.length > 0 ? 'warning' : 'success',
      title: t('importExport.parsedSummary', { count: items.length }),
    })
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    errorMsg.value = e?.data?.message ?? e?.message ?? 'Failed to load sample JSON'
    toast.add({ color: 'error', title: errorMsg.value })
  } finally {
    parsing.value = false
  }
}

function effectiveMode(row: EditableImportRow): ImportTargetMode {
  if (row.overrideTargetMode !== SENTINEL_GLOBAL) {
    return row.overrideTargetMode as ImportTargetMode
  }
  return globalTargetMode.value
}

async function runImport() {
  if (selectedRows.value.length === 0) {
    errorMsg.value =
      locale.value === 'en'
        ? 'Select at least one course to import.'
        : 'Bitte wähle mindestens einen Kurs zum Import aus.'
    return
  }

  errorMsg.value = null
  executing.value = true
  const ignoreFileLecturers = globalLecturerId.value === SENTINEL_IGNORE
  try {
    const payload = {
      globalTargetMode: globalTargetMode.value,
      globalCompanyId: isCompany.value
        ? (user.value?.companyId ?? null)
        : globalCompanyId.value === SENTINEL_NONE
          ? null
          : globalCompanyId.value,
      globalLecturerId:
        isCompany.value || globalLecturerId.value === SENTINEL_NONE || ignoreFileLecturers
          ? null
          : globalLecturerId.value,
      ignoreFileLecturers,
      autoCreateCompanies: isManagement.value ? autoCreateCompanies.value : false,
      autoCreateCompanyAccounts: isManagement.value ? autoCreateCompanyAccounts.value : false,
      autoCreateLecturers: isManagement.value ? autoCreateLecturers.value : false,
      skipDuplicates: skipDuplicates.value,
      continueOnError: true,
      initialParseErrors: initialParseErrors.value,
      items: rows.value.map((row) => ({
        clientKey: row.clientKey,
        sourceFile: row.sourceFile,
        courseCode: row.courseCode,
        title: row.title,
        description: row.description,
        ...(row.className !== undefined ? { className: row.className } : {}),
        ...(Array.isArray(row.labels) ? { labels: row.labels } : {}),
        companyCode: row.companyCode,
        companyName: row.companyName,
        companyId: row.companyId,
        companyContactPerson: row.companyContactPerson,
        companyContactEmail: row.companyContactEmail,
        companyPhone: row.companyPhone,
        companyAddress: row.companyAddress,
        lecturerEmail: row.lecturerEmail,
        lecturerName: row.lecturerName,
        lecturerId: row.lecturerId,
        lecturerRole: row.lecturerRole,
        lecturerPhone: row.lecturerPhone,
        lecturerBio: row.lecturerBio,
        lecturerSkills: row.lecturerSkills,
        requiresExam: row.requiresExam,
        requiresCertification: row.requiresCertification,
        accessType: row.accessType,
        credentialsProvided: row.credentialsProvided,
        meetingLink: row.meetingLink,
        companyPriceCents: row.companyPriceCents,
        lecturerPayoutMode: row.lecturerPayoutMode,
        lecturerPayoutValue: row.lecturerPayoutValue,
        seniorLecturerPayoutValue: row.seniorLecturerPayoutValue,
        internalNotes: row.internalNotes,
        sessions: row.sessions,
        targetMode: row.targetMode,
        selected: row.selected,
        overrideCompanyId:
          isCompany.value || row.overrideCompanyId === SENTINEL_GLOBAL
            ? undefined
            : row.overrideCompanyId === SENTINEL_NONE
              ? null
              : row.overrideCompanyId,
        overrideLecturerId:
          isCompany.value || row.overrideLecturerId === SENTINEL_GLOBAL
            ? undefined
            : row.overrideLecturerId === SENTINEL_NONE
              ? null
              : row.overrideLecturerId,
        overrideTargetMode:
          row.overrideTargetMode === SENTINEL_GLOBAL
            ? undefined
            : (row.overrideTargetMode as ImportTargetMode),
      })),
    }

    const res = await $fetch<{
      importedCount: number
      courses: unknown[]
      templates: unknown[]
      report?: ImportExecutionReportDto
    }>('/api/import/execute', { method: 'POST', body: payload })
    const coursesCount = res.courses?.length ?? 0
    const templatesCount = res.templates?.length ?? 0
    resultBanner.value = { courses: coursesCount, templates: templatesCount }
    executionReport.value = res.report ?? null
    toast.add({
      color: (res.report?.summary.failed ?? 0) > 0 ? 'warning' : 'success',
      title: t('importExport.importSuccess', {
        created: coursesCount,
        templates: templatesCount,
      }),
    })
    emit('imported', res.importedCount)
  } catch (err) {
    const e = err as { data?: { message?: string }; message?: string }
    errorMsg.value = e?.data?.message ?? e?.message ?? 'Import failed'
    toast.add({ color: 'error', title: errorMsg.value })
  } finally {
    executing.value = false
  }
}

function resetWizard() {
  step.value = 1
  rows.value = []
  errorMsg.value = null
  resultBanner.value = null
  executionReport.value = null
  initialParseErrors.value = []
  detectedCompanies.value = []
  detectedLecturers.value = []
  parseSourceName.value = ''
}

const steps = computed(() => [
  { num: 1 as const, label: t('importExport.step1') },
  { num: 2 as const, label: t('importExport.step2') },
  { num: 3 as const, label: t('importExport.step3') },
  { num: 4 as const, label: t('importExport.step4') },
])
</script>

<template>
  <div class="tone-blue surface-bento space-y-6 rounded-3xl p-5 sm:p-6">
    <!-- 4-step stepper -->
    <ol class="grid grid-cols-1 gap-2.5 @xl:grid-cols-2 @4xl:grid-cols-4">
      <li v-for="s in steps" :key="s.num">
        <button
          type="button"
          class="flex w-full cursor-pointer items-center gap-3 rounded-2xl px-3.5 py-2.5 text-left text-xs font-semibold transition-all"
          style="border-radius: 1rem"
          :class="
            step === s.num
              ? 'tone-blue surface-tile text-[var(--lum-fg)] shadow-xs'
              : step > s.num
                ? 'tone-mint surface-bento text-[var(--lum-fg)]'
                : 'border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)]/60 text-[var(--lum-muted)]'
          "
          @click="s.num < step ? (step = s.num) : undefined"
        >
          <span
            class="font-mono-num grid size-8 shrink-0 place-items-center rounded-full text-xs font-bold transition-all"
            :class="
              step === s.num
                ? 'btn-brand-gradient ring-2 ring-[var(--lum-surface)]'
                : step > s.num
                  ? 'tone-mint lum-orb ring-2 ring-[var(--lum-surface)]'
                  : 'border border-[var(--lum-hairline)] bg-[var(--lum-surface)] text-[var(--lum-muted)]'
            "
          >
            <UIcon v-if="step > s.num" name="i-lucide-check" class="size-4" />
            <span v-else>{{ s.num }}</span>
          </span>
          <span class="truncate">{{ s.label }}</span>
        </button>
      </li>
    </ol>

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
        t('importExport.importSuccess', {
          created: resultBanner.courses,
          templates: resultBanner.templates,
        })
      "
    />

    <!-- Step 1: Upload / Sample -->
    <div v-show="step === 1" class="space-y-4">
      <div
        class="tone-peach surface-hero relative flex flex-col items-center justify-center gap-5 overflow-hidden rounded-3xl p-8 text-center sm:p-10"
        style="border: 2px dashed color-mix(in oklab, var(--tone) 45%, var(--lum-hairline))"
      >
        <div
          class="lum-orb relative grid size-16 place-items-center rounded-full ring-4 ring-[var(--lum-surface)]/80"
          aria-hidden="true"
        >
          <UIcon name="i-lucide-file-up" class="size-7" />
        </div>
        <div class="relative max-w-2xl space-y-2.5">
          <h3 class="font-display text-lg font-bold text-[var(--lum-fg)]">
            {{ t('importExport.dropHint') }}
          </h3>
          <div class="flex flex-wrap items-center justify-center gap-1.5">
            <span
              class="lum-pill-tone font-mono-num inline-flex items-center rounded-full px-3 py-0.5 text-xs font-semibold"
            >
              luminovia.v1 · .json
            </span>
            <span
              class="tone-sky lum-pill-tone font-mono-num inline-flex items-center rounded-full px-3 py-0.5 text-xs font-semibold"
            >
              luminovia.v1 · Multi-JSON .zip
            </span>
            <span
              class="tone-lilac lum-pill-tone font-mono-num inline-flex items-center rounded-full px-3 py-0.5 text-xs font-semibold"
            >
              {{
                locale === 'en'
                  ? 'Nested .zip · labels & className'
                  : 'Nested-.zip · labels & className'
              }}
            </span>
          </div>
          <p class="text-xs leading-relaxed text-[var(--lum-muted)]">
            {{
              locale === 'en'
                ? 'Supports luminovia.v1 JSON files as well as ZIP archives (with multiple JSON files or nested ZIPs) — including automatic creation of new topics/labels (labels) and classes (className).'
                : 'Unterstützt luminovia.v1-JSON-Dateien sowie ZIP-Archive (mit mehreren JSON-Dateien oder verschachtelten ZIPs) — inklusive automatischer Anlage neuer Themen/Labels (labels) und Klassen (className).'
            }}
          </p>
        </div>

        <input
          ref="fileInputRef"
          type="file"
          accept=".json,.zip,application/json,application/zip"
          class="sr-only"
          @change="onFileSelected"
        />

        <div class="relative flex flex-wrap items-center justify-center gap-3">
          <UButton
            color="primary"
            icon="i-lucide-upload"
            class="rounded-full px-5"
            :loading="parsing"
            @click="fileInputRef?.click()"
          >
            {{ t('common.upload') }}
          </UButton>
          <UButton
            color="neutral"
            variant="outline"
            icon="i-lucide-sparkles"
            class="rounded-full bg-[var(--lum-surface)]/80 px-5"
            :loading="parsing"
            @click="loadSampleJson"
          >
            {{ t('importExport.loadSample') }}
          </UButton>
          <UButton
            to="/api/import/sample-zip"
            external
            color="neutral"
            variant="soft"
            icon="i-lucide-archive"
            class="rounded-full px-5"
          >
            {{ t('importExport.downloadSampleZip') }}
          </UButton>
        </div>
      </div>
    </div>

    <!-- Step 2: Global Defaults + Parsed Candidate Rows Preview -->
    <div v-show="step === 2" class="space-y-4">
      <div
        class="tone-sky surface-bento flex flex-wrap items-center gap-3 rounded-2xl px-4 py-3 text-xs text-[var(--lum-muted)]"
        style="border-radius: 1rem"
      >
        <ToneAvatarOrb icon="i-lucide-file-text" tone="sky" size="sm" />
        <p class="min-w-0">
          <strong class="font-mono-num text-[var(--lum-fg)]">{{ parseSourceName }}:</strong>
          {{ t('importExport.parsedSummary', { count: rows.length }) }}
        </p>
      </div>

      <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <UFormField :label="t('importExport.targetMode')">
          <USelect
            v-model="globalTargetMode"
            :items="targetModeItems"
            value-key="value"
            class="w-full"
          />
        </UFormField>

        <UFormField v-if="isManagement" :label="t('importExport.globalCompany')">
          <USelect
            v-model="globalCompanyId"
            :items="globalCompanyItems"
            value-key="value"
            class="w-full"
          />
        </UFormField>

        <UFormField v-if="isManagement" :label="t('importExport.globalLecturer')">
          <USelect
            v-model="globalLecturerId"
            :items="globalLecturerItems"
            value-key="value"
            class="w-full"
          />
        </UFormField>
      </div>

      <div
        v-if="isManagement"
        class="lum-subtile flex flex-wrap items-center gap-x-5 gap-y-2 rounded-2xl px-4 py-3 text-xs"
      >
        <UCheckbox
          v-model="autoCreateCompanies"
          :label="locale === 'en' ? 'Auto-create companies' : 'Unternehmen automatisch anlegen'"
        />
        <UCheckbox
          v-model="autoCreateCompanyAccounts"
          :label="locale === 'en' ? 'Create company login accounts' : 'Unternehmens-Logins anlegen'"
        />
        <UCheckbox
          v-model="autoCreateLecturers"
          :label="locale === 'en' ? 'Auto-create lecturer accounts' : 'Dozenten-Accounts anlegen'"
        />
        <UCheckbox
          v-model="skipDuplicates"
          :label="locale === 'en' ? 'Skip duplicates' : 'Duplikate überspringen'"
        />
      </div>

      <div
        v-if="isManagement && (detectedCompanies.length > 0 || detectedLecturers.length > 0)"
        class="flex flex-wrap gap-1.5"
      >
        <span
          v-for="c in detectedCompanies"
          :key="`dc-${c.key}`"
          :class="c.status === 'existing' ? 'tone-mint' : 'tone-peach'"
          class="lum-pill-tone inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold"
        >
          <UIcon name="i-lucide-building-2" class="size-3" aria-hidden="true" />
          {{ c.label }} ·
          {{
            c.status === 'existing'
              ? locale === 'en'
                ? 'Existing'
                : 'Bestand'
              : locale === 'en'
                ? 'New'
                : 'Neu anlegen'
          }}
          ({{ c.courseCount }})
        </span>
        <span
          v-for="l in detectedLecturers"
          :key="`dl-${l.key}`"
          :class="l.status === 'existing' ? 'tone-mint' : 'tone-lilac'"
          class="lum-pill-tone inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold"
        >
          <UIcon name="i-lucide-graduation-cap" class="size-3" aria-hidden="true" />
          {{ l.label }}<template v-if="l.role === 'senior_lecturer'"> (Senior)</template> ·
          {{
            l.status === 'existing'
              ? locale === 'en'
                ? 'Existing'
                : 'Bestand'
              : locale === 'en'
                ? 'New'
                : 'Neu anlegen'
          }}
          ({{ l.courseCount }})
        </span>
      </div>

      <!-- Candidate Rows Preview with Parsed className & labels Badges -->
      <div v-if="rows.length > 0" class="space-y-2 pt-1">
        <div class="text-xs font-semibold text-[var(--lum-muted)]">
          {{ locale === 'en' ? 'Recognized candidates' : 'Erkannte Kurse & Metadaten' }}
        </div>
        <div class="lum-scrollbar max-h-60 space-y-2 overflow-y-auto pr-1">
          <div
            v-for="(row, idx) in rows"
            :key="`cand-${row.clientKey ?? idx}`"
            class="lum-subtile flex flex-wrap items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-xs"
          >
            <div class="min-w-0 space-y-1">
              <div class="font-semibold text-[var(--lum-fg)]">{{ row.title }}</div>
              <div
                v-if="row.className || (row.labels && row.labels.length > 0)"
                class="flex flex-wrap items-center gap-1.5"
              >
                <span
                  v-if="row.className"
                  class="tone-sky lum-pill-tone font-mono-num inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold"
                >
                  <UIcon name="i-lucide-users" class="size-3" aria-hidden="true" />
                  {{ row.className }}
                </span>
                <span
                  v-for="lbl in row.labels ?? []"
                  :key="lbl"
                  class="tone-lilac lum-pill-tone inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold"
                >
                  #{{ lbl }}
                </span>
              </div>
            </div>
            <span class="font-mono-num shrink-0 text-xs text-[var(--lum-muted)]">
              {{ row.sessions[0]?.startDate }}
              <template v-if="row.sessions.length > 1">(+{{ row.sessions.length - 1 }})</template>
            </span>
          </div>
        </div>
      </div>
    </div>

    <!-- Step 3: Per-course overrides -->
    <div v-show="step === 3" class="space-y-4">
      <div
        tabindex="0"
        role="region"
        :aria-label="t('importExport.step3')"
        class="lum-table-region tone-sky surface-bento overflow-x-auto rounded-3xl p-3 sm:p-4"
      >
        <table class="w-full min-w-[780px] border-separate border-spacing-y-2.5 text-left text-xs">
          <thead>
            <tr>
              <th scope="col" class="w-10 px-3 py-2" />
              <th
                scope="col"
                class="px-3 py-2 font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ t('common.title') }}
              </th>
              <th
                scope="col"
                class="px-3 py-2 font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ t('courses.sessions') }}
              </th>
              <th
                v-if="isManagement"
                scope="col"
                class="px-3 py-2 font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ t('courses.company') }}
              </th>
              <th
                v-if="isManagement"
                scope="col"
                class="px-3 py-2 font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ t('courses.lecturer') }}
              </th>
              <th
                scope="col"
                class="px-3 py-2 font-semibold tracking-wider text-[var(--lum-muted)] uppercase"
              >
                {{ t('importExport.targetMode') }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, idx) in rows" :key="row.clientKey ?? idx" class="group">
              <td
                class="border-y border-l border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-3 py-3 transition-colors first:rounded-l-2xl group-hover:bg-[var(--lum-accent)]/25"
              >
                <UCheckbox v-model="row.selected" />
              </td>
              <td
                class="border-y border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-3 py-3 transition-colors group-hover:bg-[var(--lum-accent)]/25"
              >
                <div class="font-semibold text-[var(--lum-fg)]">{{ row.title }}</div>
                <div v-if="row.sourceFile" class="font-mono-num text-xs text-[var(--lum-muted)]">
                  {{ row.sourceFile }}
                </div>
                <div
                  v-if="row.className || (row.labels && row.labels.length > 0)"
                  class="mt-1 flex flex-wrap items-center gap-1"
                >
                  <span
                    v-if="row.className"
                    class="tone-sky lum-pill-tone font-mono-num inline-flex rounded-full px-2 py-0.5 text-xs font-semibold"
                  >
                    {{ row.className }}
                  </span>
                  <span
                    v-for="lbl in row.labels ?? []"
                    :key="lbl"
                    class="tone-lilac lum-pill-tone inline-flex rounded-full px-2 py-0.5 text-xs font-semibold"
                  >
                    #{{ lbl }}
                  </span>
                </div>
              </td>
              <td
                class="font-mono-num border-y border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-3 py-3 text-[var(--lum-muted)] transition-colors group-hover:bg-[var(--lum-accent)]/25"
              >
                {{ row.sessions[0]?.startDate }}
                <span v-if="row.sessions.length > 1">(+{{ row.sessions.length - 1 }})</span>
              </td>
              <td
                v-if="isManagement"
                class="border-y border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-3 py-3 transition-colors group-hover:bg-[var(--lum-accent)]/25"
              >
                <USelect
                  v-model="row.overrideCompanyId"
                  :items="rowCompanyItems"
                  value-key="value"
                  size="xs"
                  class="w-40"
                />
              </td>
              <td
                v-if="isManagement"
                class="border-y border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-3 py-3 transition-colors group-hover:bg-[var(--lum-accent)]/25"
              >
                <USelect
                  v-model="row.overrideLecturerId"
                  :items="rowLecturerItems"
                  value-key="value"
                  size="xs"
                  class="w-40"
                />
              </td>
              <td
                class="border-y border-r border-[var(--lum-hairline)] bg-[var(--lum-surface)] px-3 py-3 transition-colors last:rounded-r-2xl group-hover:bg-[var(--lum-accent)]/25"
              >
                <USelect
                  v-model="row.overrideTargetMode"
                  :items="rowTargetModeItems"
                  value-key="value"
                  size="xs"
                  class="w-40"
                />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Step 4: Review & Execute -->
    <div v-show="step === 4" class="space-y-4">
      <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <KpiToneTile
          :label="locale === 'en' ? 'Selected items' : 'Ausgewählte Kurse'"
          :value="selectedRows.length"
          icon="i-lucide-clipboard-check"
          tone="blue"
          mono
        />
        <KpiToneTile
          :label="locale === 'en' ? 'As courses' : 'Als Kurse'"
          :value="selectedRows.filter((r) => effectiveMode(r) !== 'template').length"
          icon="i-lucide-book-open"
          tone="mint"
          mono
        />
        <KpiToneTile
          :label="locale === 'en' ? 'As templates' : 'Als Vorlagen'"
          :value="selectedRows.filter((r) => effectiveMode(r) === 'template').length"
          icon="i-lucide-bookmark-plus"
          tone="lilac"
          mono
        />
      </div>

      <div class="tone-blue surface-bento rounded-3xl p-5 text-xs text-[var(--lum-muted)]">
        <div
          class="font-display mb-3 flex items-center gap-2 text-sm font-bold text-[var(--lum-fg)]"
        >
          <ToneAvatarOrb icon="i-lucide-clipboard-check" tone="blue" size="sm" />
          {{ locale === 'en' ? 'Ready to import' : 'Bereit für den Import' }}
        </div>
        <ul class="space-y-2">
          <li
            v-for="(row, idx) in selectedRows"
            :key="row.clientKey ?? idx"
            class="lum-subtile flex items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5"
          >
            <span class="truncate font-semibold text-[var(--lum-fg)]">{{ row.title }}</span>
            <CourseStatusBadge :status="effectiveMode(row)" />
          </li>
        </ul>
      </div>

      <ImportWizardReportPanel
        v-if="executionReport"
        :report="executionReport"
        @reset="resetWizard"
      />
    </div>

    <!-- Wizard Controls -->
    <div
      class="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--lum-hairline)] pt-4"
    >
      <div class="flex items-center gap-2">
        <UButton
          v-if="step > 1"
          color="neutral"
          variant="outline"
          class="rounded-full px-4"
          @click="step = (step - 1) as 1 | 2 | 3 | 4"
        >
          {{ t('common.back') }}
        </UButton>
        <UButton
          v-if="resultBanner"
          color="neutral"
          variant="soft"
          class="rounded-full px-4"
          @click="resetWizard"
        >
          {{ t('common.reset') }}
        </UButton>
      </div>

      <div class="flex items-center gap-2">
        <UButton
          v-if="step < 4"
          color="primary"
          icon="i-lucide-chevron-right"
          class="rounded-full px-5"
          :disabled="rows.length === 0"
          @click="step = (step + 1) as 1 | 2 | 3 | 4"
        >
          {{ t('common.next') }}
        </UButton>
        <UButton
          v-else
          class="btn-brand-gradient rounded-full px-5"
          icon="i-lucide-check-circle"
          :disabled="selectedRows.length === 0 || executing"
          :loading="executing"
          @click="runImport"
        >
          {{ t('importExport.startImport') }}
        </UButton>
      </div>
    </div>
  </div>
</template>
