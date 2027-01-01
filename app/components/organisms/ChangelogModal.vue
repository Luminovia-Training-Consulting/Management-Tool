<script setup lang="ts">
import type { ChangelogCategory } from '#shared/data/changelog'

const { locale, t, tr } = useLocale()
const { changelogOpen, latestVersion, releases, closeChangelog } = useChangelog()
const commitHash = computed(() =>
  String(useRuntimeConfig().public.commitHash || 'dev000').slice(0, 6),
)

const activeCategory = ref<'all' | ChangelogCategory>('all')

const categoryTabs = computed<Array<{ id: 'all' | ChangelogCategory; label: string }>>(() => [
  { id: 'all', label: t('common.all') },
  { id: 'feature', label: 'Features' },
  { id: 'ui', label: tr('UI & Design', 'UI & Design') },
  { id: 'bugfix', label: 'Bugfixes' },
  { id: 'security', label: tr('Sicherheit', 'Security') },
])

function categoryMeta(cat: ChangelogCategory): { label: string; tone: string; icon: string } {
  switch (cat) {
    case 'feature':
      return { label: 'Feature', tone: 'tone-blue', icon: 'i-lucide-sparkles' }
    case 'ui':
      return { label: 'UI', tone: 'tone-lilac', icon: 'i-lucide-palette' }
    case 'bugfix':
      return { label: 'Bugfix', tone: 'tone-mint', icon: 'i-lucide-wrench' }
    case 'security':
      return {
        label: tr('Sicherheit', 'Security'),
        tone: 'tone-sky',
        icon: 'i-lucide-shield-check',
      }
  }
}

const filteredReleases = computed(() =>
  releases
    .map((rel) => ({
      ...rel,
      highlights:
        activeCategory.value === 'all'
          ? rel.highlights
          : rel.highlights.filter((item) => item.category === activeCategory.value),
    }))
    .filter((rel) => rel.highlights.length > 0),
)
</script>

<template>
  <UModal
    v-model:open="changelogOpen"
    :title="tr('Update-Log & Neuigkeiten', 'Update Log & Release Notes')"
    :description="
      tr(
        'Übersicht der neuesten Features, Bugfixes, UI-Verbesserungen und Sicherheits-Härtungen in Luminovia CMS.',
        'Overview of the latest features, bugfixes, UI refinements, and security hardenings in Luminovia CMS.',
      )
    "
    :ui="{ content: 'lum-glass-popover sm:max-w-2xl rounded-3xl' }"
  >
    <template #body>
      <div class="space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <span
              class="tone-blue lum-pill-tone font-mono-num inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold"
            >
              <UIcon name="i-lucide-sparkles" class="size-3.5" aria-hidden="true" />
              {{ latestVersion }}
            </span>
            <span
              class="tone-slate lum-pill-tone font-mono-num inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold"
            >
              Build {{ commitHash }}
            </span>
          </div>

          <div class="flex flex-wrap items-center gap-1">
            <button
              v-for="tab in categoryTabs"
              :key="tab.id"
              type="button"
              class="cursor-pointer rounded-full px-2.5 py-1 text-xs font-semibold transition-colors"
              :class="
                activeCategory === tab.id
                  ? 'bg-[var(--lum-primary)] text-white'
                  : 'bg-[var(--lum-surface-muted)] text-[var(--lum-muted)] hover:text-[var(--lum-fg)]'
              "
              @click="activeCategory = tab.id"
            >
              {{ tab.label }}
            </button>
          </div>
        </div>

        <div class="lum-scrollbar max-h-[60vh] space-y-4 overflow-y-auto pr-1">
          <article
            v-for="rel in filteredReleases"
            :key="rel.version"
            class="lum-card space-y-3 rounded-2xl p-4 sm:p-5"
          >
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div class="flex flex-wrap items-center gap-2">
                  <span
                    class="tone-blue lum-pill-tone font-mono-num rounded-full px-2.5 py-0.5 text-xs font-bold"
                  >
                    {{ rel.version }}
                  </span>
                  <h3 class="font-display text-sm font-bold text-[var(--lum-fg)] sm:text-base">
                    {{ locale === 'en' ? rel.titleEn : rel.titleDe }}
                  </h3>
                </div>
                <p class="mt-1 text-xs leading-relaxed text-[var(--lum-muted)]">
                  {{ locale === 'en' ? rel.summaryEn : rel.summaryDe }}
                </p>
              </div>
              <span class="font-mono-num shrink-0 text-xs text-[var(--lum-muted)]">
                {{ rel.date }}
              </span>
            </div>

            <ul class="space-y-2 border-t border-[var(--lum-hairline)] pt-3">
              <li
                v-for="(item, idx) in rel.highlights"
                :key="`${rel.version}-${idx}`"
                class="flex items-start gap-2.5 text-xs leading-relaxed text-[var(--lum-fg)]"
              >
                <span
                  :class="categoryMeta(item.category).tone"
                  class="lum-pill-tone mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold"
                >
                  <UIcon
                    :name="categoryMeta(item.category).icon"
                    class="size-3"
                    aria-hidden="true"
                  />
                  {{ categoryMeta(item.category).label }}
                </span>
                <span class="min-w-0 flex-1">{{ locale === 'en' ? item.en : item.de }}</span>
              </li>
            </ul>
          </article>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex w-full justify-end">
        <UButton color="neutral" variant="outline" class="rounded-full" @click="closeChangelog">
          {{ t('common.close') }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>
