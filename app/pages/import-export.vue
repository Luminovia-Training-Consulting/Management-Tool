<script setup lang="ts">
const { locale, t } = useLocale()
const { isManagement, isCompany } = useAuthSession()

interface CompanyOpt {
  id: string
  code: string
  name: string
}

interface LecturerOpt {
  id: string
  name: string
  email: string
}

const canImport = computed(() => isManagement.value || isCompany.value)
const activeTab = ref<'import' | 'universal' | 'export'>(canImport.value ? 'import' : 'export')
const companies = ref<CompanyOpt[]>([])
const lecturers = ref<LecturerOpt[]>([])

async function loadOptions() {
  if (!canImport.value) {
    activeTab.value = 'export'
    return
  }
  try {
    const [coRes, lRes] = await Promise.all([
      isManagement.value
        ? $fetch<CompanyOpt[]>('/api/companies').catch(() => [])
        : Promise.resolve([] as CompanyOpt[]),
      isManagement.value
        ? $fetch<LecturerOpt[]>('/api/lecturers').catch(() => [])
        : Promise.resolve([] as LecturerOpt[]),
    ])
    companies.value = Array.isArray(coRes) ? coRes : []
    lecturers.value = Array.isArray(lRes) ? lRes : []
  } catch {
    companies.value = []
    lecturers.value = []
  }
}

onMounted(loadOptions)

const exportCards = computed(() => {
  const cards: Array<{
    entity: string
    label: string
    description?: string
    schema?: string
    href: string
    zipHref?: string
    icon: string
    tone: 'blue' | 'mint' | 'lilac' | 'sky' | 'yellow' | 'peach' | 'pink' | 'slate'
  }> = [
    {
      entity: 'courses',
      label: locale.value === 'en' ? 'Courses' : 'Kurse',
      href: '/api/export/courses',
      zipHref: '/api/export/courses?format=zip',
      icon: 'i-lucide-book-open',
      tone: 'blue',
    },
    {
      entity: 'finance',
      label: locale.value === 'en' ? 'Finance' : 'Finanzen',
      href: '/api/export/finance',
      icon: 'i-lucide-wallet',
      tone: 'mint',
    },
    {
      entity: 'ratings',
      label: locale.value === 'en' ? 'Ratings' : 'Bewertungen',
      href: '/api/export/ratings',
      icon: 'i-lucide-star',
      tone: 'yellow',
    },
    {
      entity: 'tickets',
      label: locale.value === 'en' ? 'Support Tickets' : 'Support-Tickets',
      href: '/api/export/tickets',
      icon: 'i-lucide-life-buoy',
      tone: 'pink',
    },
    {
      entity: 'wiki',
      label: locale.value === 'en' ? 'Help Wiki' : 'Hilfe-Wiki',
      href: '/api/export/wiki',
      icon: 'i-lucide-info',
      tone: 'peach',
    },
  ]

  if (isManagement.value || isCompany.value) {
    cards.splice(1, 0, {
      entity: 'templates',
      label: locale.value === 'en' ? 'Templates' : 'Vorlagen',
      href: '/api/export/templates',
      icon: 'i-lucide-bookmark-plus',
      tone: 'lilac',
    })
    cards.splice(2, 0, {
      entity: 'companies',
      label: locale.value === 'en' ? 'Companies' : 'Unternehmen',
      href: '/api/export/companies',
      icon: 'i-lucide-building-2',
      tone: 'peach',
    })
  }
  if (isManagement.value) {
    cards.splice(3, 0, {
      entity: 'lecturers',
      label: locale.value === 'en' ? 'Lecturers' : 'Dozenten',
      href: '/api/export/lecturers',
      icon: 'i-lucide-graduation-cap',
      tone: 'sky',
    })
  }
  if (isManagement.value || !isCompany.value) {
    cards.splice(isManagement.value || isCompany.value ? 5 : 3, 0, {
      entity: 'invoices',
      label: locale.value === 'en' ? 'Invoices' : 'Rechnungen',
      href: '/api/export/invoices',
      icon: 'i-lucide-file-text',
      tone: 'slate',
    })
  }
  if (isManagement.value) {
    cards.push({
      entity: 'logs',
      label: locale.value === 'en' ? 'Audit Logs & Jobs' : 'Audit-Logs & Jobs',
      href: '/api/export/logs',
      icon: 'i-lucide-scroll-text',
      tone: 'lilac',
    })
  }
  cards.push(
    {
      entity: 'bundle',
      label: locale.value === 'en' ? 'Full Bundle (luminovia.v1)' : 'Gesamt-Bundle (luminovia.v1)',
      href: '/api/export/bundle',
      icon: 'i-lucide-archive',
      tone: 'blue',
    },
    {
      entity: 'openapi',
      label: locale.value === 'en' ? 'OpenAPI 3.1 Specification' : 'OpenAPI 3.1 Spezifikation',
      description:
        locale.value === 'en'
          ? 'Download the machine-readable OpenAPI 3.1 REST API specification.'
          : 'Maschinenlesbare OpenAPI 3.1 REST-API-Spezifikation herunterladen.',
      schema: 'OpenAPI 3.1',
      href: '/api/openapi.json',
      icon: 'i-lucide-file-code',
      tone: 'slate',
    },
  )

  return cards
})
</script>

<template>
  <div class="space-y-6">
    <PageHeroBanner
      :eyebrow="t('importExport.eyebrow')"
      :title="t('importExport.title')"
      :subtitle="t('importExport.subtitle')"
      tone="lilac"
    >
      <template v-if="isManagement" #actions>
        <span
          class="lum-glass-pill font-mono-num inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-[var(--lum-muted)]"
        >
          <UIcon name="i-lucide-folder-sync" class="size-3.5 text-[var(--lum-primary)]" />
          /data/imports/*.json · Auto-Ingest (30d)
        </span>
      </template>
    </PageHeroBanner>

    <InfoDisclosureStrip
      icon="i-lucide-package-check"
      :title="
        locale === 'en'
          ? 'luminovia.v1 ZIP/JSON import & auto-provisioning'
          : 'luminovia.v1 ZIP-/JSON-Import & Auto-Provisioning'
      "
      :summary="
        locale === 'en'
          ? 'Multi-file ZIP archives, companion company/lecturer creation & detailed JSON report'
          : 'Mehrdateien-ZIPs, automatische Kontoanlage, Duplikatschutz & detaillierter JSON-Bericht'
      "
      :items="[
        {
          icon: 'i-lucide-folder-archive',
          label: locale === 'en' ? 'ZIP & Single JSON' : 'ZIP & Einzel-JSON',
          text:
            locale === 'en'
              ? 'Upload single .json envelopes or nested .zip archives containing courses, companies, and lecturers.'
              : 'Importiere einzelne .json-Dateien oder verschachtelte .zip-Archive inkl. Begleitdaten (Unternehmen & Dozenten).',
        },
        {
          icon: 'i-lucide-user-plus',
          label: locale === 'en' ? 'Auto-Account Provisioning' : 'Automatische Konto-Erstellung',
          text:
            locale === 'en'
              ? 'Missing companies and lecturer accounts can be created automatically with matching payout rules.'
              : 'Fehlende Unternehmen und Dozenten-Accounts lassen sich inkl. passender Honorarregeln direkt mitanlegen.',
        },
        {
          icon: 'i-lucide-file-json-2',
          label: locale === 'en' ? 'Report & Hot-Folder' : 'Bericht & Hot-Folder',
          text:
            locale === 'en'
              ? 'Every run returns a downloadable JSON report (imported / skipped / adjusted / failed). Drop JSONs in /data/imports/ for auto-import.'
              : 'Jeder Lauf liefert einen JSON-Bericht (Importiert / Übersprungen / Angepasst / Fehlgeschlagen). /data/imports/ verarbeitet JSONs automatisch.',
        },
      ]"
    />

    <div
      class="inline-flex flex-wrap items-center gap-1 rounded-full border border-[var(--lum-hairline)] bg-[var(--lum-surface)] p-1.5 shadow-xs"
    >
      <button
        v-if="canImport"
        type="button"
        class="cursor-pointer rounded-full px-4 py-2 text-xs font-semibold transition-all"
        :class="
          activeTab === 'import'
            ? 'bg-[var(--lum-accent)] text-[var(--lum-primary)] shadow-xs'
            : 'text-[var(--lum-muted)] hover:bg-[var(--lum-surface-muted)] hover:text-[var(--lum-fg)]'
        "
        @click="activeTab = 'import'"
      >
        {{ t('importExport.tabImport') }}
      </button>
      <button
        v-if="canImport"
        type="button"
        class="cursor-pointer rounded-full px-4 py-2 text-xs font-semibold transition-all"
        :class="
          activeTab === 'universal'
            ? 'bg-[var(--lum-accent)] text-[var(--lum-primary)] shadow-xs'
            : 'text-[var(--lum-muted)] hover:bg-[var(--lum-surface-muted)] hover:text-[var(--lum-fg)]'
        "
        @click="activeTab = 'universal'"
      >
        {{ t('importExport.tabUniversalImport') }}
      </button>
      <button
        type="button"
        class="cursor-pointer rounded-full px-4 py-2 text-xs font-semibold transition-all"
        :class="
          activeTab === 'export'
            ? 'bg-[var(--lum-accent)] text-[var(--lum-primary)] shadow-xs'
            : 'text-[var(--lum-muted)] hover:bg-[var(--lum-surface-muted)] hover:text-[var(--lum-fg)]'
        "
        @click="activeTab = 'export'"
      >
        {{ t('importExport.tabExport') }}
      </button>
    </div>

    <ImportExportWizard
      v-if="activeTab === 'import' && canImport"
      :companies="companies"
      :lecturers="lecturers"
      @imported="loadOptions"
    />

    <EntityJsonImportPanel
      v-else-if="activeTab === 'universal' && canImport"
      @imported="loadOptions"
    />

    <div v-else class="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3">
      <article
        v-for="card in exportCards"
        :key="card.entity"
        :class="`tone-${card.tone}`"
        class="surface-bento surface-bento-interactive relative flex flex-col justify-between gap-4 overflow-hidden rounded-3xl p-6"
      >
        <div class="relative space-y-3">
          <div class="flex items-start justify-between gap-3">
            <span
              class="lum-orb grid size-12 shrink-0 place-items-center rounded-full ring-2 ring-[var(--lum-surface)]/80"
              aria-hidden="true"
            >
              <UIcon :name="card.icon" class="size-5.5" />
            </span>
            <span
              class="lum-pill-tone font-mono-num inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold"
            >
              {{ card.schema ?? 'luminovia.v1' }}
            </span>
          </div>
          <div>
            <h2 class="font-display text-lg font-bold text-[var(--lum-fg)]">{{ card.label }}</h2>
            <p class="mt-1.5 text-sm leading-relaxed text-[var(--lum-muted)]">
              {{ card.description ?? t('importExport.exportEntityDesc') }}
            </p>
          </div>
        </div>

        <div
          class="relative flex flex-wrap items-center gap-2 border-t border-[var(--lum-hairline)]/70 pt-3.5"
        >
          <UButton
            :to="card.href"
            external
            color="primary"
            variant="soft"
            size="sm"
            icon="i-lucide-file-down"
            class="rounded-full px-4"
          >
            JSON
          </UButton>
          <UButton
            v-if="card.zipHref"
            :to="card.zipHref"
            external
            color="neutral"
            variant="outline"
            size="sm"
            icon="i-lucide-archive"
            class="rounded-full bg-[var(--lum-surface)]/80 px-4"
          >
            {{ t('importExport.exportCoursesZip') }}
          </UButton>
        </div>
      </article>
    </div>
  </div>
</template>
