<script setup lang="ts">
import type { CoursePayoutMode } from '#shared/schemas/common'
import { formatPayoutValueInput, parsePayoutInput } from '#shared/utils/money'
import type { ModalCompanyOption } from '~/components/organisms/DirectoryAccountModals.vue'
import { formatApiError } from '~/utils/error'

const emit = defineEmits<{
  saved: []
  inviteCreated: [payload: { email: string; inviteUrl: string }]
}>()

const { locale, t } = useLocale()
const toast = useToast()

const open = ref(false)
const editingCompanyId = ref<string | null>(null)
const saving = ref(false)
const form = reactive({
  code: '',
  name: '',
  description: '',
  contactPerson: '',
  contactEmail: '',
  phone: '',
  website: '',
  address: '',
  defaultHasCredentials: false,
  defaultLecturerPayoutMode: 'auto' as CoursePayoutMode,
  defaultLecturerPayoutRaw: '50',
  defaultSeniorPayoutRaw: '',
  createAccount: true,
  accountPassword: '',
})

const formatCompanyPayoutRaw = (mode: CoursePayoutMode, val?: number | null): string =>
  formatPayoutValueInput(mode, val, locale.value, '')

function openCreate() {
  editingCompanyId.value = null
  Object.assign(form, {
    code: '',
    name: '',
    description: '',
    contactPerson: '',
    contactEmail: '',
    phone: '',
    website: '',
    address: '',
    defaultHasCredentials: false,
    defaultLecturerPayoutMode: 'auto' as CoursePayoutMode,
    defaultLecturerPayoutRaw: '50',
    defaultSeniorPayoutRaw: '',
    createAccount: true,
    accountPassword: '',
  })
  open.value = true
}

function openEdit(comp: ModalCompanyOption) {
  editingCompanyId.value = comp.id
  const mode = comp.defaultLecturerPayoutMode ?? 'auto'
  Object.assign(form, {
    code: comp.code,
    name: comp.name,
    description: comp.description ?? '',
    contactPerson: comp.contactPerson,
    contactEmail: comp.contactEmail,
    phone: comp.phone,
    website: comp.website ?? '',
    address: comp.address ?? '',
    defaultHasCredentials: comp.defaultHasCredentials,
    defaultLecturerPayoutMode: mode,
    defaultLecturerPayoutRaw:
      mode === 'auto' ? '50' : formatCompanyPayoutRaw(mode, comp.defaultLecturerPayoutValue),
    defaultSeniorPayoutRaw:
      mode === 'auto' ? '' : formatCompanyPayoutRaw(mode, comp.defaultSeniorPayoutValue),
    createAccount: false,
    accountPassword: '',
  })
  open.value = true
}

async function submit() {
  saving.value = true
  try {
    const mode = form.defaultLecturerPayoutMode
    const stdParsed = mode === 'auto' ? null : parsePayoutInput(mode, form.defaultLecturerPayoutRaw)
    if (mode !== 'auto' && (!stdParsed || !stdParsed.ok)) {
      toast.add({
        color: 'error',
        title:
          locale.value === 'en'
            ? 'Invalid default lecturer payout'
            : 'Ungültige Standard-Dozentenvergütung',
      })
      return
    }
    const senParsed =
      mode !== 'auto' && form.defaultSeniorPayoutRaw.trim()
        ? parsePayoutInput(mode, form.defaultSeniorPayoutRaw)
        : null
    if (senParsed && !senParsed.ok) {
      toast.add({
        color: 'error',
        title:
          locale.value === 'en'
            ? 'Invalid senior lecturer payout'
            : 'Ungültige Senior-Dozentenvergütung',
      })
      return
    }
    const payload = {
      code: form.code.trim().toUpperCase(),
      name: form.name.trim(),
      description: form.description.trim(),
      contactPerson: form.contactPerson.trim(),
      contactEmail: form.contactEmail.trim(),
      phone: form.phone.trim(),
      website: form.website.trim() || null,
      address: form.address.trim() || null,
      defaultHasCredentials: form.defaultHasCredentials,
      defaultLecturerPayoutMode: mode,
      defaultLecturerPayoutValue: stdParsed?.ok ? stdParsed.value : null,
      defaultSeniorPayoutValue: senParsed?.ok ? senParsed.value : null,
    }
    let createdInvite: { email: string; inviteUrl: string } | null = null
    if (editingCompanyId.value) {
      await $fetch(`/api/companies/${editingCompanyId.value}`, { method: 'PUT', body: payload })
      toast.add({
        color: 'success',
        title: locale.value === 'en' ? 'Company updated.' : 'Unternehmen aktualisiert.',
      })
    } else {
      const createdCompany = await $fetch<{ id: string }>('/api/companies', {
        method: 'POST',
        body: payload,
      })
      if (form.createAccount && payload.contactEmail) {
        const trimmedPw = form.accountPassword.trim()
        try {
          const createdUser = await $fetch<{ email: string; inviteUrl?: string }>('/api/users', {
            method: 'POST',
            body: {
              name: payload.contactPerson || payload.name,
              email: payload.contactEmail,
              role: 'company',
              companyId: createdCompany.id,
              sendInvite: true,
              ...(trimmedPw ? { password: form.accountPassword } : {}),
            },
          })
          toast.add({
            color: 'success',
            title:
              locale.value === 'en'
                ? 'Company & account created — invite email queued.'
                : 'Unternehmen & Account angelegt — Einladungs-E-Mail eingereiht.',
          })
          if (createdUser?.inviteUrl && !trimmedPw) {
            createdInvite = {
              email: createdUser.email || payload.contactEmail,
              inviteUrl: createdUser.inviteUrl,
            }
          }
        } catch (userErr) {
          toast.add({
            color: 'warning',
            title:
              locale.value === 'en'
                ? 'Company created, but account could not be created.'
                : 'Unternehmen angelegt, aber Account konnte nicht erstellt werden.',
            description: formatApiError(userErr, locale.value),
          })
        }
      } else {
        toast.add({
          color: 'success',
          title: locale.value === 'en' ? 'Company created.' : 'Unternehmen angelegt.',
        })
      }
    }
    clearGlobalSearchCache()
    open.value = false
    emit('saved')
    if (createdInvite) emit('inviteCreated', createdInvite)
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    saving.value = false
  }
}

defineExpose({ openCreate, openEdit })
</script>

<template>
  <UModal
    v-model:open="open"
    :title="editingCompanyId ? t('common.edit') : t('directory.newCompany')"
  >
    <template #body>
      <div class="space-y-4">
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <UFormField label="Code" required>
            <UInput
              v-model="form.code"
              :placeholder="locale === 'en' ? 'SAMPLE' : 'MUSTER'"
              class="font-mono-num w-full uppercase"
              required
            />
          </UFormField>
          <UFormField :label="t('common.name')" required class="sm:col-span-2">
            <UInput
              v-model="form.name"
              :placeholder="locale === 'en' ? 'Sample Company Ltd.' : 'Musterunternehmen GmbH'"
              class="w-full"
              required
            />
          </UFormField>
        </div>
        <UFormField :label="t('common.description')">
          <UTextarea v-model="form.description" :rows="2" class="w-full" />
        </UFormField>
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <UFormField :label="t('directory.contactPerson')" required>
            <UInput
              v-model="form.contactPerson"
              :placeholder="locale === 'en' ? 'Alex Morgan' : 'Max Mustermann'"
              class="w-full"
              required
            />
          </UFormField>
          <UFormField :label="t('common.email')" required>
            <UInput
              v-model="form.contactEmail"
              type="email"
              :placeholder="locale === 'en' ? 'contact@example.com' : 'kontakt@musterfirma.de'"
              class="w-full"
              required
            />
          </UFormField>
        </div>
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <UFormField :label="t('common.phone')">
            <UInput v-model="form.phone" class="w-full" />
          </UFormField>
          <UFormField :label="t('common.website')">
            <UInput v-model="form.website" type="url" class="w-full" />
          </UFormField>
        </div>
        <UFormField :label="t('common.address')">
          <UInput v-model="form.address" class="w-full" />
        </UFormField>
        <UCheckbox
          v-model="form.defaultHasCredentials"
          :label="t('directory.defaultCredentials')"
        />

        <CompanyPayoutRulesField
          v-model:mode="form.defaultLecturerPayoutMode"
          v-model:standard-raw="form.defaultLecturerPayoutRaw"
          v-model:senior-raw="form.defaultSeniorPayoutRaw"
        />

        <div
          v-if="!editingCompanyId"
          class="lum-card space-y-3 rounded-2xl border border-[var(--lum-hairline)] p-3.5 text-xs"
        >
          <UCheckbox
            v-model="form.createAccount"
            :label="
              locale === 'en'
                ? 'Directly create company user account & send activation email'
                : 'Direkt Unternehmens-Account anlegen & Aktivierungs-E-Mail senden'
            "
          />
          <UFormField
            v-if="form.createAccount"
            :label="`${t('auth.passwordLabel')} (${t('common.optional')})`"
          >
            <UInput
              v-model="form.accountPassword"
              type="password"
              :minlength="!form.accountPassword ? undefined : 8"
              :placeholder="
                locale === 'en' ? 'Leave blank for invite link' : 'Leer lassen für Einladungslink'
              "
              class="w-full"
            />
          </UFormField>
        </div>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton color="neutral" variant="outline" @click="open = false">
          {{ t('common.cancel') }}
        </UButton>
        <UButton color="primary" :loading="saving" @click="submit">
          {{ editingCompanyId ? t('common.save') : t('common.create') }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>
