<script setup lang="ts">
import {
  SAMPLE_COURSE_IMPORT_JSON,
  type ImportCourseItem,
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

interface EditableImportRow extends ImportCourseItem {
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
const { user, isAdmin, isCompany } = useAuthSession()
const toast = useToast()

const SENTINEL_GLOBAL = '__global__'
const SENTINEL_NONE = '__none__'

const step = ref<1 | 2 | 3 | 4>(1)
const parsing = ref(false)
const executing = ref(false)
const errorMsg = ref<string | null>(null)
const parseSourceName = ref<string>('')
const resultBanner = ref<{ courses: number; templates: number } | null>(null)

const rows = ref<EditableImportRow[]>([])
const globalTargetMode = ref<ImportTargetMode>('draft')
const globalCompanyId = ref<string>(SENTINEL_NONE)
const globalLecturerId = ref<string>(SENTINEL_NONE)

const fileInputRef = ref<HTMLInputElement | null>(null)

const targetModeItems = computed(() => [
  { label: t('importExport.modeDraft'), value: 'draft' },
  { label: t('importExport.modePublished'), value: 'published' },
  { label: t('importExport.modeAssigned'), value: 'assigned' },
  { label: t('importExport.modeTemplate'), value: 'template' },
])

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
  { label: locale.value === 'en' ? '— None —' : '— Keiner —', value: SENTINEL_NONE },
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
    if (isAdmin.value && globalCompanyId.value === SENTINEL_NONE && list[0]) {
      globalCompanyId.value = list[0].id
    }
  },
  { immediate: true },
)

function hydrateRows(items: ImportCourseItem[]) {
  rows.value = items.map((item, idx) => ({
    ...item,
    clientKey: item.clientKey ?? `import-row-${idx + 1}`,
    selected: true,
    overrideCompanyId: SENTINEL_GLOBAL,
    overrideLecturerId: SENTINEL_GLOBAL,
    overrideTargetMode: SENTINEL_GLOBAL,
  }))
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
  parsing.value = true
  parseSourceName.value = file.name

  try {
    const fd = new FormData()
    fd.append('file', file)
    const res = await $fetch<{ items: ImportCourseItem[] }>('/api/import/parse', {
      method: 'POST',
      body: fd,
    })
    hydrateRows(res.items ?? [])
    toast.add({
      color: 'success',
      title: t('importExport.parsedSummary', { count: (res.items ?? []).length }),
    })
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
  parsing.value = true
  parseSourceName.value = 'sample-luminovia-v1.json'
  try {
    const res = await $fetch<{ items: ImportCourseItem[] }>('/api/import/parse', {
      method: 'POST',
      body: { json: SAMPLE_COURSE_IMPORT_JSON },
    })
    hydrateRows(res.items ?? [])
    toast.add({
      color: 'success',
      title: t('importExport.parsedSummary', { count: (res.items ?? []).length }),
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
  try {
    const payload = {
      globalTargetMode: globalTargetMode.value,
      globalCompanyId: isCompany.value
        ? (user.value?.companyId ?? null)
        : globalCompanyId.value === SENTINEL_NONE
          ? null
          : globalCompanyId.value,
      globalLecturerId: globalLecturerId.value === SENTINEL_NONE ? null : globalLecturerId.value,
      items: rows.value.map((row) => ({
        clientKey: row.clientKey,
        sourceFile: row.sourceFile,
        courseCode: row.courseCode,
        title: row.title,
        description: row.description,
        companyCode: row.companyCode,
        companyId: row.companyId,
        lecturerEmail: row.lecturerEmail,
        lecturerId: row.lecturerId,
        requiresExam: row.requiresExam,
        requiresCertification: row.requiresCertification,
        accessType: row.accessType,
        credentialsProvided: row.credentialsProvided,
        meetingLink: row.meetingLink,
        companyPriceCents: row.companyPriceCents,
        lecturerPayoutMode: row.lecturerPayoutMode,
        lecturerPayoutValue: row.lecturerPayoutValue,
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
          row.overrideLecturerId === SENTINEL_GLOBAL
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

    const res = await $fetch<{ importedCount: number; courses: unknown[]; templates: unknown[] }>(
      '/api/import/execute',
      { method: 'POST', body: payload },
    )
    const coursesCount = res.courses?.length ?? 0
    const templatesCount = res.templates?.length ?? 0
    resultBanner.value = { courses: coursesCount, templates: templatesCount }
    toast.add({
      color: 'success',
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
  <div class="lum-card space-y-6 p-5 sm:p-6">
    <!-- 4-step stepper -->
    <ol class="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <li v-for="s in steps" :key="s.num">
        <button
          type="button"
          class="flex w-full cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-colors"
          :class="
            step === s.num
              ? 'border-[var(--lum-primary)] bg-[var(--lum-accent)] text-[var(--lum-primary)]'
              : step > s.num
                ? 'border-[var(--lum-success)]/40 bg-[var(--lum-surface-muted)] text-[var(--lum-fg)]'
                : 'border-[var(--lum-hairline)] bg-[var(--lum-surface)] text-[var(--lum-muted)]'
          "
          @click="s.num < step ? (step = s.num) : undefined"
        >
          <span
            class="font-mono-num grid size-5 shrink-0 place-items-center rounded-full text-[11px]"
            :class="
              step === s.num
                ? 'bg-[var(--lum-primary)] text-[var(--lum-primary-fg)]'
                : step > s.num
                  ? 'bg-[var(--lum-success)] text-white'
                  : 'bg-[var(--lum-surface-muted)] text-[var(--lum-muted)]'
            "
          >
            <UIcon v-if="step > s.num" name="i-lucide-check" class="size-3" />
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
    />

    <UAlert
      v-if="resultBanner"
      color="success"
      variant="subtle"
      icon="i-lucide-check-circle"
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
        class="flex flex-col items-center justify-center gap-4 rounded-2xl border-2 border-dashed border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] p-8 text-center"
      >
        <div class="lum-pill-tone tone-blue grid size-14 place-items-center rounded-2xl">
          <UIcon name="i-lucide-file-up" class="size-7" />
        </div>
        <div class="space-y-1">
          <h3 class="font-display text-base font-bold text-[var(--lum-fg)]">
            {{ t('importExport.dropHint') }}
          </h3>
          <p class="font-mono-num text-xs text-[var(--lum-muted)]">luminovia.v1 · .json / .zip</p>
        </div>

        <input
          ref="fileInputRef"
          type="file"
          accept=".json,.zip,application/json,application/zip"
          class="hidden"
          @change="onFileSelected"
        />

        <div class="flex flex-wrap items-center justify-center gap-3">
          <UButton
            color="primary"
            icon="i-lucide-upload"
            :loading="parsing"
            @click="fileInputRef?.click()"
          >
            {{ t('common.upload') }}
          </UButton>
          <UButton
            color="neutral"
            variant="outline"
            icon="i-lucide-sparkles"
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
          >
            {{ t('importExport.downloadSampleZip') }}
          </UButton>
        </div>
      </div>
    </div>

    <!-- Step 2: Global Defaults -->
    <div v-show="step === 2" class="space-y-4">
      <div
        class="rounded-xl bg-[var(--lum-surface-muted)] px-4 py-3 text-xs text-[var(--lum-muted)]"
      >
        <strong class="text-[var(--lum-fg)]">{{ parseSourceName }}:</strong>
        {{ t('importExport.parsedSummary', { count: rows.length }) }}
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

        <UFormField v-if="isAdmin" :label="t('importExport.globalCompany')">
          <USelect
            v-model="globalCompanyId"
            :items="globalCompanyItems"
            value-key="value"
            class="w-full"
          />
        </UFormField>

        <UFormField :label="t('importExport.globalLecturer')">
          <USelect
            v-model="globalLecturerId"
            :items="globalLecturerItems"
            value-key="value"
            class="w-full"
          />
        </UFormField>
      </div>
    </div>

    <!-- Step 3: Per-course overrides -->
    <div v-show="step === 3" class="space-y-4">
      <div
        tabindex="0"
        role="region"
        :aria-label="t('importExport.step3')"
        class="lum-table-region rounded-2xl border border-[var(--lum-hairline)]"
      >
        <table class="w-full min-w-[780px] border-collapse text-left text-xs">
          <thead class="border-b border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)]">
            <tr>
              <th class="w-10 px-3 py-2.5" />
              <th class="px-3 py-2.5 font-semibold text-[var(--lum-muted)] uppercase">
                {{ t('common.title') }}
              </th>
              <th class="px-3 py-2.5 font-semibold text-[var(--lum-muted)] uppercase">
                {{ t('courses.sessions') }}
              </th>
              <th
                v-if="isAdmin"
                class="px-3 py-2.5 font-semibold text-[var(--lum-muted)] uppercase"
              >
                {{ t('courses.company') }}
              </th>
              <th class="px-3 py-2.5 font-semibold text-[var(--lum-muted)] uppercase">
                {{ t('courses.lecturer') }}
              </th>
              <th class="px-3 py-2.5 font-semibold text-[var(--lum-muted)] uppercase">
                {{ t('importExport.targetMode') }}
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[var(--lum-hairline)]">
            <tr v-for="(row, idx) in rows" :key="row.clientKey ?? idx">
              <td class="px-3 py-2.5">
                <UCheckbox v-model="row.selected" />
              </td>
              <td class="px-3 py-2.5">
                <div class="font-semibold text-[var(--lum-fg)]">{{ row.title }}</div>
                <div
                  v-if="row.sourceFile"
                  class="font-mono-num text-[10px] text-[var(--lum-muted)]"
                >
                  {{ row.sourceFile }}
                </div>
              </td>
              <td class="font-mono-num px-3 py-2.5 text-[var(--lum-muted)]">
                {{ row.sessions[0]?.startDate }}
                <span v-if="row.sessions.length > 1">(+{{ row.sessions.length - 1 }})</span>
              </td>
              <td v-if="isAdmin" class="px-3 py-2.5">
                <USelect
                  v-model="row.overrideCompanyId"
                  :items="rowCompanyItems"
                  value-key="value"
                  size="xs"
                  class="w-40"
                />
              </td>
              <td class="px-3 py-2.5">
                <USelect
                  v-model="row.overrideLecturerId"
                  :items="rowLecturerItems"
                  value-key="value"
                  size="xs"
                  class="w-40"
                />
              </td>
              <td class="px-3 py-2.5">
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
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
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

      <div
        class="rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)] p-4 text-xs text-[var(--lum-muted)]"
      >
        <div class="mb-2 font-semibold text-[var(--lum-fg)]">
          {{ locale === 'en' ? 'Ready to import' : 'Bereit für den Import' }}
        </div>
        <ul class="space-y-1">
          <li
            v-for="(row, idx) in selectedRows"
            :key="row.clientKey ?? idx"
            class="flex justify-between gap-2"
          >
            <span class="truncate font-medium text-[var(--lum-fg)]">{{ row.title }}</span>
            <CourseStatusBadge :status="effectiveMode(row)" />
          </li>
        </ul>
      </div>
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
          @click="step = (step - 1) as 1 | 2 | 3 | 4"
        >
          {{ t('common.back') }}
        </UButton>
        <UButton v-if="resultBanner" color="neutral" variant="soft" @click="resetWizard">
          {{ t('common.reset') }}
        </UButton>
      </div>

      <div class="flex items-center gap-2">
        <UButton
          v-if="step < 4"
          color="primary"
          icon="i-lucide-chevron-right"
          :disabled="rows.length === 0"
          @click="step = (step + 1) as 1 | 2 | 3 | 4"
        >
          {{ t('common.next') }}
        </UButton>
        <UButton
          v-else
          class="btn-brand-gradient"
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
