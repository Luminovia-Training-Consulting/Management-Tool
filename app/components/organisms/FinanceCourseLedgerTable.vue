<script setup lang="ts">
import type { ClientBillingStatus, CurrencyCode } from '#shared/schemas/common'
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'

const props = defineProps<{
  courses: CourseItem[]
  busyCourseId?: string | null
}>()

const emit = defineEmits<{
  setBilling: [courseId: string, status: ClientBillingStatus]
}>()

const { locale, tr } = useLocale()

const billingOptions = computed<Array<{ label: string; value: ClientBillingStatus }>>(() => [
  { label: tr('Nicht gestellt', 'Unbilled'), value: 'unbilled' },
  { label: tr('Rechnung gestellt', 'Invoiced'), value: 'invoiced' },
  { label: tr('Bezahlt', 'Paid'), value: 'paid' },
])

const billableCourses = computed(() =>
  props.courses
    .filter(
      (c) =>
        c.status === 'assigned' ||
        c.status === 'completed' ||
        (c.status === 'cancelled' && c.cancellationBilling === 'billable'),
    )
    .slice()
    .sort((a, b) => (b.firstStartDate || '').localeCompare(a.firstStartDate || '')),
)

const visibleCourses = computed(() => billableCourses.value.slice(0, 30))

function formatDate(iso: string): string {
  if (!iso || iso.length < 10) return iso
  const [y, m, d] = iso.slice(0, 10).split('-')
  return locale.value === 'en' ? `${y}-${m}-${d}` : `${d}.${m}.${y}`
}

function currencyOf(c: CourseItem): CurrencyCode {
  return (c.currency as CurrencyCode) || 'EUR'
}
</script>

<template>
  <div class="surface-tile overflow-hidden rounded-3xl">
    <div
      class="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--lum-hairline)] px-5 py-4"
    >
      <div class="flex items-center gap-2.5">
        <ToneAvatarOrb icon="i-lucide-layers" tone="blue" size="sm" />
        <div>
          <h2 class="font-display text-base font-bold text-[var(--lum-fg)]">
            {{
              tr(
                'Zweiseitiges Kurs-Ledger (Kundenrechnung & Marge)',
                'Two-sided course ledger (AR & margin)',
              )
            }}
          </h2>
          <p class="text-xs text-[var(--lum-muted)]">
            {{
              tr(
                '1-Klick-Umschalter für den Rechnungsstatus an das Unternehmen (nicht gestellt → gestellt → bezahlt).',
                '1-click switch for client AR billing status (unbilled → invoiced → paid).',
              )
            }}
          </p>
        </div>
      </div>
      <span
        class="lum-pill-tone tone-blue font-mono-num rounded-full px-2.5 py-0.5 text-xs font-bold"
      >
        {{ billableCourses.length }}
      </span>
    </div>

    <div v-if="visibleCourses.length === 0" class="p-6 text-center text-xs text-[var(--lum-muted)]">
      {{ tr('Keine abrechenbaren Kurse vorhanden.', 'No billable courses yet.') }}
    </div>

    <div v-else class="overflow-x-auto">
      <table class="w-full min-w-[780px] text-left text-xs">
        <thead class="border-b border-[var(--lum-hairline)] bg-[var(--lum-surface-muted)]/60">
          <tr class="text-[11px] font-semibold tracking-wide text-[var(--lum-muted)] uppercase">
            <th class="px-4 py-3">{{ tr('Kurs', 'Course') }}</th>
            <th class="px-4 py-3">{{ tr('Unternehmen / Dozent', 'Company / Lecturer') }}</th>
            <th class="px-4 py-3">{{ tr('Zeitraum', 'Dates') }}</th>
            <th class="px-4 py-3 text-right">{{ tr('Kundenpreis', 'Client fee') }}</th>
            <th class="px-4 py-3 text-right">{{ tr('Honorar', 'Payout') }}</th>
            <th class="px-4 py-3 text-right">{{ tr('Marge', 'Margin') }}</th>
            <th class="px-4 py-3">{{ tr('Kundenrechnung (AR)', 'Client billing (AR)') }}</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-[var(--lum-hairline)]">
          <tr
            v-for="c in visibleCourses"
            :key="c.id"
            class="transition-colors hover:bg-[var(--lum-surface-muted)]/40"
          >
            <td class="px-4 py-3">
              <div class="font-mono-num text-[11px] font-semibold text-[var(--lum-primary)]">
                {{ c.courseCode }}
              </div>
              <div class="max-w-52 truncate font-semibold text-[var(--lum-fg)]">
                {{ c.title }}
              </div>
            </td>
            <td class="px-4 py-3">
              <div class="font-medium text-[var(--lum-fg)]">{{ c.companyName }}</div>
              <div class="text-[11px] text-[var(--lum-muted)]">{{ c.lecturerName || '—' }}</div>
            </td>
            <td class="px-4 py-3 whitespace-nowrap text-[var(--lum-muted)]">
              {{ formatDate(c.firstStartDate) }}–{{ formatDate(c.lastEndDate) }}
            </td>
            <td class="px-4 py-3 text-right">
              <MoneyText :cents="c.companyPriceCents ?? 0" :currency="currencyOf(c)" />
            </td>
            <td class="px-4 py-3 text-right">
              <MoneyText :cents="c.lecturerFeeCents ?? 0" :currency="currencyOf(c)" muted />
            </td>
            <td class="px-4 py-3 text-right font-semibold text-emerald-700 dark:text-emerald-300">
              <MoneyText :cents="c.marginCents ?? 0" :currency="currencyOf(c)" />
            </td>
            <td class="px-4 py-3">
              <div class="flex items-center gap-2">
                <USelect
                  :model-value="c.clientBillingStatus ?? 'unbilled'"
                  :items="billingOptions"
                  size="xs"
                  class="w-40"
                  :disabled="props.busyCourseId === c.id"
                  :aria-label="`${c.courseCode} ${tr('Kundenrechnung', 'Client billing')}`"
                  @update:model-value="
                    (val) => emit('setBilling', c.id, val as ClientBillingStatus)
                  "
                />
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
