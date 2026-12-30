<script setup lang="ts">
const { locale, t } = useLocale()
const { isAdmin, isCompany } = useAuthSession()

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

const activeTab = ref<'import' | 'universal' | 'export'>('import')
const companies = ref<CompanyOpt[]>([])
const lecturers = ref<LecturerOpt[]>([])

const canImport = computed(() => isAdmin.value || isCompany.value)

async function loadOptions() {
  if (!canImport.value) {
    activeTab.value = 'export'
    return
  }
  try {
    const [coRes, lRes] = await Promise.all([
      $fetch<CompanyOpt[]>('/api/companies').catch(() => []),
      $fetch<LecturerOpt[]>('/api/lecturers').catch(() => []),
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
      tone: 'sky',
    },
    {
      entity: 'wiki',
      label: locale.value === 'en' ? 'Help Wiki' : 'Hilfe-Wiki',
      href: '/api/export/wiki',
      icon: 'i-lucide-info',
      tone: 'peach',
    },
  ]

  if (isAdmin.value || isCompany.value) {
    cards.splice(1, 0, {
      entity: 'templates',
      label: locale.value === 'en' ? 'Templates' : 'Vorlagen',
      href: '/api/export/templates',
      icon: 'i-lucide-bookmark-plus',
      tone: 'lilac',
    })
    cards.splice(
      2,
      0,
      {
        entity: 'companies',
        label: locale.value === 'en' ? 'Companies' : 'Unternehmen',
        href: '/api/export/companies',
        icon: 'i-lucide-building-2',
        tone: 'peach',
      },
      {
        entity: 'lecturers',
        label: locale.value === 'en' ? 'Lecturers' : 'Dozenten',
        href: '/api/export/lecturers',
        icon: 'i-lucide-graduation-cap',
        tone: 'sky',
      },
    )
  }
  if (isAdmin.value || !isCompany.value) {
    cards.splice(isAdmin.value || isCompany.value ? 5 : 3, 0, {
      entity: 'invoices',
      label: locale.value === 'en' ? 'Invoices' : 'Rechnungen',
      href: '/api/export/invoices',
      icon: 'i-lucide-file-text',
      tone: 'slate',
    })
  }
  if (isAdmin.value) {
    cards.push({
      entity: 'logs',
      label: locale.value === 'en' ? 'Audit Logs & Jobs' : 'Audit-Logs & Jobs',
      href: '/api/export/logs',
      icon: 'i-lucide-scroll-text',
      tone: 'pink',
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
      tone="peach"
    />

    <div
      class="flex flex-wrap items-center gap-1.5 rounded-2xl border border-[var(--lum-hairline)] bg-[var(--lum-surface)] p-1.5"
    >
      <button
        v-if="canImport"
        type="button"
        class="cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold transition-colors"
        :class="
          activeTab === 'import'
            ? 'bg-[var(--lum-accent)] text-[var(--lum-primary)]'
            : 'text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
        "
        @click="activeTab = 'import'"
      >
        {{ t('importExport.tabImport') }}
      </button>
      <button
        type="button"
        class="cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold transition-colors"
        :class="
          activeTab === 'universal'
            ? 'bg-[var(--lum-accent)] text-[var(--lum-primary)]'
            : 'text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
        "
        @click="activeTab = 'universal'"
      >
        {{ t('importExport.tabUniversalImport') }}
      </button>
      <button
        type="button"
        class="cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold transition-colors"
        :class="
          activeTab === 'export'
            ? 'bg-[var(--lum-accent)] text-[var(--lum-primary)]'
            : 'text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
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
    />

    <EntityJsonImportPanel v-else-if="activeTab === 'universal'" />

    <div v-else class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <article
        v-for="card in exportCards"
        :key="card.entity"
        :class="`tone-${card.tone}`"
        class="lum-card flex flex-col justify-between gap-4 border-t-[3px] border-t-[var(--tone)] p-5"
      >
        <div class="space-y-2.5">
          <span class="lum-pill-tone grid size-10 place-items-center rounded-xl" aria-hidden="true">
            <UIcon :name="card.icon" class="size-5" />
          </span>
          <div>
            <h2 class="font-display text-base font-bold text-[var(--lum-fg)]">{{ card.label }}</h2>
            <p class="mt-1 text-xs leading-relaxed text-[var(--lum-muted)]">
              {{ card.description ?? t('importExport.exportEntityDesc') }}
            </p>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2 border-t border-[var(--lum-hairline)] pt-3">
          <UButton
            :to="card.href"
            external
            color="primary"
            variant="soft"
            size="sm"
            icon="i-lucide-file-down"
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
          >
            {{ t('importExport.exportCoursesZip') }}
          </UButton>
        </div>
      </article>
    </div>
  </div>
</template>
