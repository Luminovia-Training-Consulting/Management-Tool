<script setup lang="ts">
import type { CurrencyCode } from '#shared/schemas/common'
import type { CourseItem } from '~/components/organisms/CourseCardGrid.vue'
import { formatApiError } from '~/utils/error'

const props = defineProps<{
  course: CourseItem
  isManagement: boolean
  isLecturer: boolean
}>()

const emit = defineEmits<{
  updated: [course: CourseItem]
  error: [message: string]
}>()

const { locale, t, tr } = useLocale()
const toast = useToast()

const subOpen = ref(false)
const selectedSessionIds = ref<string[]>([])
const substituteLecturerId = ref('')
const fetchedLecturers = ref<Array<{ id: string; name: string; email: string }>>([])
const lecturerOptions = computed(() => [
  { label: tr('— Vertretung entfernen —', '— Clear substitute —'), value: '__clear__' },
  ...fetchedLecturers.value.map((l) => ({ label: `${l.name} (${l.email})`, value: l.id })),
])
const savingSub = ref(false)

watch(
  () => props.course.id,
  () => {
    subOpen.value = false
    selectedSessionIds.value = []
    substituteLecturerId.value = ''
  },
)

const canSubstitute = computed(
  () =>
    props.isManagement &&
    !props.course.archivedAt &&
    (props.course.status === 'assigned' || props.course.status === 'completed') &&
    props.course.sessions.length > 0,
)

async function toggleSubstituteEditor() {
  subOpen.value = !subOpen.value
  if (subOpen.value && fetchedLecturers.value.length === 0) {
    try {
      const list =
        await $fetch<Array<{ id: string; name: string; email: string }>>('/api/lecturers')
      fetchedLecturers.value = Array.isArray(list) ? list : []
    } catch (err) {
      fetchedLecturers.value = []
      toast.add({ color: 'error', title: formatApiError(err, locale.value) })
    }
  }
}

function toggleSession(id: string) {
  if (selectedSessionIds.value.includes(id)) {
    selectedSessionIds.value = selectedSessionIds.value.filter((x) => x !== id)
  } else {
    selectedSessionIds.value = [...selectedSessionIds.value, id]
  }
}

async function applySubstitute() {
  if (selectedSessionIds.value.length === 0 || !substituteLecturerId.value) return
  savingSub.value = true
  try {
    const updated = await $fetch<CourseItem>(`/api/courses/${props.course.id}/substitute`, {
      method: 'POST',
      body: {
        sessionIds: selectedSessionIds.value,
        substituteLecturerId:
          substituteLecturerId.value === '__clear__' ? null : substituteLecturerId.value,
      },
    })
    toast.add({
      color: 'success',
      title: tr('Vertretung & Honorar-Split aktualisiert.', 'Substitute & payout split updated.'),
    })
    subOpen.value = false
    selectedSessionIds.value = []
    substituteLecturerId.value = ''
    emit('updated', updated)
  } catch (err) {
    const msg = formatApiError(err, locale.value)
    emit('error', msg)
    toast.add({ color: 'error', title: msg })
  } finally {
    savingSub.value = false
  }
}

const currency = computed<CurrencyCode>(() => props.course.currency ?? 'EUR')
</script>

<template>
  <div class="space-y-2">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h3 class="font-display text-sm font-bold text-[var(--lum-fg)]">
        {{ t('courses.sessions') }}
      </h3>
      <div class="flex items-center gap-2">
        <span class="font-mono-num text-xs font-semibold text-[var(--lum-muted)]">
          {{ t('courses.daysCount', { count: props.course.totalDays }) }}
        </span>
        <UButton
          v-if="canSubstitute"
          size="xs"
          color="primary"
          variant="soft"
          icon="i-lucide-user-plus"
          class="rounded-full"
          @click="toggleSubstituteEditor"
        >
          {{ tr('Vertretung', 'Substitute') }}
        </UButton>
      </div>
    </div>

    <div
      class="divide-y divide-[var(--lum-hairline)] overflow-hidden rounded-2xl border border-[var(--lum-hairline)]"
    >
      <div
        v-for="session in props.course.sessions"
        :key="session.id"
        class="flex flex-wrap items-center justify-between gap-2 bg-[var(--lum-surface)] px-4 py-3 text-sm"
      >
        <div class="flex flex-wrap items-center gap-2.5">
          <UCheckbox
            v-if="subOpen"
            :model-value="selectedSessionIds.includes(session.id)"
            @update:model-value="toggleSession(session.id)"
          />
          <UIcon name="i-lucide-calendar" class="size-4 text-[var(--lum-primary)]" />
          <span class="font-mono-num font-semibold text-[var(--lum-fg)]">
            {{
              session.startDate === session.endDate
                ? session.startDate
                : `${session.startDate} – ${session.endDate}`
            }}
          </span>
          <span
            v-if="session.label"
            class="rounded-full bg-[var(--lum-surface-muted)] px-2.5 py-0.5 text-xs font-medium text-[var(--lum-muted)]"
          >
            {{ session.label }}
          </span>
          <span
            v-if="session.lecturerId && session.lecturerId !== props.course.lecturerId"
            class="lum-pill-tone tone-peach rounded-full px-2 py-0.5 text-xs font-semibold"
          >
            {{ tr('Vertretung:', 'Sub:') }} {{ session.lecturerName || session.lecturerId }}
          </span>
        </div>
        <span class="font-mono-num text-xs text-[var(--lum-muted)]">
          {{ session.startTime }} – {{ session.endTime }}
        </span>
      </div>
    </div>

    <!-- Management Substitute Action Drawer -->
    <div
      v-if="subOpen && canSubstitute"
      class="tone-peach surface-bento space-y-3 rounded-2xl p-3.5 text-xs"
    >
      <p class="font-semibold text-[var(--lum-fg)]">
        {{
          tr(
            'Wähle oben Termine aus und weise einen Vertretungsdozenten zu (Honorar wird anteilig gesplittet).',
            'Select sessions above and assign a substitute lecturer (fee is prorated automatically).',
          )
        }}
      </p>
      <div class="flex flex-wrap items-center gap-2">
        <USelect
          v-model="substituteLecturerId"
          :items="lecturerOptions"
          value-key="value"
          class="min-w-56 flex-1"
          :placeholder="tr('Dozent wählen…', 'Select lecturer…')"
        />
        <UButton
          color="primary"
          size="sm"
          icon="i-lucide-check"
          :disabled="selectedSessionIds.length === 0 || !substituteLecturerId"
          :loading="savingSub"
          @click="applySubstitute"
        >
          {{ tr('Zuweisen', 'Assign') }}
        </UButton>
      </div>
    </div>

    <!-- Payout Splits Summary (Management sees all; Lecturer sees own split only) -->
    <div
      v-if="props.isManagement && props.course.payoutSplits && props.course.payoutSplits.length > 0"
      class="lum-subtile flex flex-wrap items-center gap-2 rounded-2xl px-3.5 py-2.5 text-xs"
    >
      <span class="font-semibold text-[var(--lum-muted)]">
        {{ tr('Honorar-Split:', 'Payout split:') }}
      </span>
      <span
        v-for="sp in props.course.payoutSplits"
        :key="sp.lecturerId"
        class="inline-flex items-center gap-1 rounded-full bg-[var(--lum-surface)] px-2.5 py-0.5 font-medium text-[var(--lum-fg)]"
      >
        {{ sp.lecturerName }}:
        <MoneyText :cents="sp.amountCents" :currency="currency" :show-converted="false" />
      </span>
    </div>
    <div
      v-else-if="props.isLecturer && props.course.myPayoutSplit"
      class="lum-subtile flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2 text-xs"
    >
      <span class="font-semibold text-[var(--lum-muted)]">
        {{ tr('Dein anteiliges Honorar:', 'Your split payout:') }}
      </span>
      <MoneyText :cents="props.course.myPayoutSplit.amountCents" :currency="currency" />
    </div>
  </div>
</template>
