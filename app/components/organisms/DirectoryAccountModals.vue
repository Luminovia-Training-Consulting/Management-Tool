<script setup lang="ts">
import {
  type CoursePayoutMode,
  type LuminoviaTone,
  type PayoutModeType,
  type UserRole,
} from '#shared/schemas/common'
import { formatPayoutValueInput, parsePayoutInput } from '#shared/utils/money'
import type { EditableFileCategory } from '#shared/schemas/settings'
import type { AccountUserRow } from '~/components/organisms/DirectoryAccountsGrid.vue'
import { formatApiError } from '~/utils/error'

export interface ModalCompanyOption {
  id: string
  code: string
  name: string
  description?: string
  labelTone: LuminoviaTone
  contactPerson: string
  contactEmail: string
  phone: string
  website: string | null
  address: string | null
  defaultHasCredentials: boolean
  defaultLecturerPayoutMode?: CoursePayoutMode
  defaultLecturerPayoutValue?: number | null
  defaultSeniorPayoutValue?: number | null
}

export interface EditableFileRow {
  id: string
  label: string
  originalName: string
  category: string
  courseId: string | null
}

const props = defineProps<{
  companies: ModalCompanyOption[]
  courses: Array<{ id: string; courseCode: string; title: string }>
  currentUserId: string
}>()

const emit = defineEmits<{
  saved: []
}>()

const { locale, t } = useLocale()
const { isAdmin } = useAuthSession()
const toast = useToast()

const SENTINEL_NONE = '__none__'

// User Modal
const userModalOpen = ref(false)
const editingUserId = ref<string | null>(null)
const savingUser = ref(false)
const userForm = reactive({
  name: '',
  email: '',
  role: 'lecturer' as UserRole,
  isLecturer: false,
  canBookCourses: false,
  password: '',
  sendInvite: true,
  useDefaultPassword: false,
  companyId: SENTINEL_NONE,
  bio: '',
  headline: '',
  phone: '',
  payoutMode: 'percent' as PayoutModeType,
  payoutRaw: '50',
})

// Company Modal
const companyModalOpen = ref(false)
const editingCompanyId = ref<string | null>(null)
const savingCompany = ref(false)
const companyForm = reactive({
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
  accountRole: 'company' as UserRole,
  accountPassword: '',
})

// Invite Link Copy Modal
const inviteModalOpen = ref(false)
const inviteLinkUrl = ref('')
const inviteTargetEmail = ref('')

// File Metadata Edit Modal
const fileModalOpen = ref(false)
const editingFile = ref<EditableFileRow | null>(null)
const savingFile = ref(false)
const fileForm = reactive({
  label: '',
  category: 'material' as EditableFileCategory,
  courseId: SENTINEL_NONE,
})

const isManagementTargetRole = computed(
  () => userForm.role === 'admin' || userForm.role === 'manager',
)

const actsAsLecturerInForm = computed(
  () =>
    userForm.role === 'lecturer' ||
    userForm.role === 'senior_lecturer' ||
    (isManagementTargetRole.value && userForm.isLecturer),
)

watch(
  () => userForm.role,
  (nextRole, prevRole) => {
    if (!userModalOpen.value || editingUserId.value || nextRole === prevRole) return
    if (nextRole === 'lecturer' || nextRole === 'senior_lecturer') {
      userForm.isLecturer = false
      userForm.canBookCourses = false
      userForm.payoutMode = 'percent'
      userForm.payoutRaw =
        nextRole === 'senior_lecturer' ? (locale.value === 'en' ? '62.5' : '62,5') : '50'
    } else if (nextRole === 'admin' || nextRole === 'manager') {
      if (userForm.isLecturer) {
        userForm.canBookCourses = true
        userForm.payoutMode = 'fixed'
        userForm.payoutRaw = '0'
      } else {
        userForm.canBookCourses = false
      }
    } else {
      userForm.isLecturer = false
      userForm.canBookCourses = false
    }
  },
)

watch(
  () => userForm.isLecturer,
  (enabled) => {
    if (!userModalOpen.value || !isManagementTargetRole.value) return
    if (enabled) {
      userForm.canBookCourses = true
      if (!editingUserId.value) {
        userForm.payoutMode = 'fixed'
        userForm.payoutRaw = '0'
      }
    } else {
      userForm.canBookCourses = false
    }
  },
)

const roleOptions = computed(() => {
  const base: Array<{ label: string; value: UserRole }> = [
    { label: t('roles.lecturer'), value: 'lecturer' },
    { label: t('roles.senior_lecturer'), value: 'senior_lecturer' },
    { label: t('roles.company'), value: 'company' },
  ]
  if (isAdmin.value) {
    base.push(
      { label: t('roles.manager'), value: 'manager' },
      { label: t('roles.admin'), value: 'admin' },
    )
  } else if (editingUserId.value && userForm.role === 'manager') {
    base.push({ label: t('roles.manager'), value: 'manager' })
  }
  return base
})

const payoutOptions = computed(() => [
  { label: t('courses.payoutPercent'), value: 'percent' },
  { label: t('courses.payoutFixed'), value: 'fixed' },
  { label: t('courses.payoutDaily'), value: 'daily' },
])

const companySelectItems = computed(() => [
  {
    label: locale.value === 'en' ? '— No company —' : '— Kein Unternehmen —',
    value: SENTINEL_NONE,
  },
  ...props.companies.map((c) => ({ label: `${c.code} · ${c.name}`, value: c.id })),
])

const courseSelectItems = computed(() => [
  {
    label: locale.value === 'en' ? '— No course —' : '— Kein Kurs —',
    value: SENTINEL_NONE,
  },
  ...props.courses.map((c) => ({ label: `${c.courseCode} · ${c.title}`, value: c.id })),
])

const fileCategoryItems = computed(() => [
  { label: 'CV', value: 'cv' },
  { label: locale.value === 'en' ? 'Qualification' : 'Qualifikation', value: 'qualification' },
  { label: locale.value === 'en' ? 'Invoice' : 'Rechnung', value: 'invoice' },
  { label: 'Material', value: 'material' },
])

const dualLecturerCheckboxLabel = computed(() =>
  locale.value === 'en'
    ? 'Also active as lecturer (dual role, e.g. €0 fee / 100% platform)'
    : 'Auch als Dozent aktiv (Dual-Account, z. B. 0 € Eigenanteil / 100 % Plattform)',
)

function openCreateUser() {
  editingUserId.value = null
  userForm.name = ''
  userForm.email = ''
  userForm.role = 'lecturer'
  userForm.isLecturer = false
  userForm.canBookCourses = false
  userForm.password = ''
  userForm.sendInvite = true
  userForm.useDefaultPassword = false
  userForm.companyId = props.companies[0]?.id ?? SENTINEL_NONE
  userForm.bio = ''
  userForm.headline = ''
  userForm.phone = ''
  userForm.payoutMode = 'percent'
  userForm.payoutRaw = '50'
  userModalOpen.value = true
}

function openEditUser(acc: AccountUserRow) {
  editingUserId.value = acc.id
  userForm.name = acc.name
  userForm.email = acc.email
  userForm.role = acc.role
  userForm.isLecturer = Boolean(acc.isLecturer)
  userForm.canBookCourses = Boolean(acc.canBookCourses)
  userForm.password = ''
  userForm.sendInvite = false
  userForm.useDefaultPassword = false
  userForm.companyId = acc.companyId ?? props.companies[0]?.id ?? SENTINEL_NONE
  userForm.bio = acc.bio ?? ''
  userForm.headline = ''
  userForm.phone = ''
  userForm.payoutMode = 'percent'
  userForm.payoutRaw = '50'
  userModalOpen.value = true
}

const formatCompanyPayoutRaw = (mode: CoursePayoutMode, val?: number | null): string =>
  formatPayoutValueInput(mode, val, 'de', '')

function openCreateCompany() {
  editingCompanyId.value = null
  Object.assign(companyForm, {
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
    accountRole: 'company',
    accountPassword: '',
  })
  companyModalOpen.value = true
}

function openCreateUserForCompany(comp: ModalCompanyOption) {
  openCreateUser()
  userForm.role = 'company'
  userForm.companyId = comp.id
  userForm.name = comp.contactPerson
  userForm.email = comp.contactEmail
  userForm.sendInvite = true
}

function openEditCompany(comp: ModalCompanyOption) {
  editingCompanyId.value = comp.id
  const mode = comp.defaultLecturerPayoutMode ?? 'auto'
  Object.assign(companyForm, {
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
    accountRole: 'company',
    accountPassword: '',
  })
  companyModalOpen.value = true
}

function openInviteLink(url: string, email: string) {
  inviteLinkUrl.value = url
  inviteTargetEmail.value = email
  inviteModalOpen.value = true
}

function openEditFile(file: EditableFileRow) {
  editingFile.value = file
  fileForm.label = file.label ?? ''
  const validCat = (['cv', 'qualification', 'invoice', 'material'] as const).includes(
    file.category as EditableFileCategory,
  )
    ? (file.category as EditableFileCategory)
    : 'material'
  fileForm.category = validCat
  fileForm.courseId = file.courseId ?? SENTINEL_NONE
  fileModalOpen.value = true
}

async function copyInviteUrl() {
  if (!inviteLinkUrl.value) return
  try {
    await navigator.clipboard.writeText(inviteLinkUrl.value)
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Link copied.' : 'Einladungslink kopiert.',
    })
  } catch {
    toast.add({
      color: 'warning',
      title: locale.value === 'en' ? 'Please copy manually.' : 'Bitte manuell kopieren.',
    })
  }
}

async function submitUser() {
  const companyIdValue =
    userForm.role === 'company' && userForm.companyId !== SENTINEL_NONE ? userForm.companyId : null
  const isDual = isManagementTargetRole.value && userForm.isLecturer
  const canBook = actsAsLecturerInForm.value ? userForm.canBookCourses : false

  if (editingUserId.value) {
    savingUser.value = true
    try {
      await $fetch(`/api/users/${editingUserId.value}`, {
        method: 'PUT',
        body: {
          name: userForm.name.trim(),
          email: userForm.email.trim(),
          role: userForm.role,
          companyId: companyIdValue,
          isLecturer:
            userForm.role === 'lecturer' || userForm.role === 'senior_lecturer' ? true : isDual,
          canBookCourses: canBook,
          bio: userForm.bio.trim(),
          ...(userForm.password.trim() ? { password: userForm.password } : {}),
        },
      })
      toast.add({
        color: 'success',
        title: locale.value === 'en' ? 'Account updated.' : 'Account aktualisiert.',
      })
      userModalOpen.value = false
      emit('saved')
    } catch (err) {
      toast.add({ color: 'error', title: formatApiError(err, locale.value) })
    } finally {
      savingUser.value = false
    }
    return
  }

  let payoutValue: number | undefined
  if (actsAsLecturerInForm.value) {
    const parsed = parsePayoutInput(userForm.payoutMode, userForm.payoutRaw)
    if (!parsed.ok) {
      toast.add({
        color: 'error',
        title:
          parsed.kind === 'percent'
            ? locale.value === 'en'
              ? 'Invalid percentage'
              : 'Ungültiger Prozentsatz'
            : locale.value === 'en'
              ? 'Invalid euro amount'
              : 'Ungültiger Euro-Betrag',
      })
      return
    }
    payoutValue = parsed.value
  }

  const trimmedPw = userForm.password.trim()
  const shouldSendInvite = userForm.sendInvite || !trimmedPw

  savingUser.value = true
  try {
    const created = await $fetch<{ email: string; inviteUrl?: string }>('/api/users', {
      method: 'POST',
      body: {
        name: userForm.name.trim(),
        email: userForm.email.trim(),
        role: userForm.role,
        ...(trimmedPw ? { password: userForm.password } : {}),
        sendInvite: shouldSendInvite,
        useDefaultPassword: !trimmedPw && userForm.useDefaultPassword,
        companyId: companyIdValue,
        isLecturer:
          userForm.role === 'lecturer' || userForm.role === 'senior_lecturer' ? true : isDual,
        canBookCourses: canBook,
        bio: userForm.bio.trim() || undefined,
        headline: actsAsLecturerInForm.value ? userForm.headline.trim() || undefined : undefined,
        phone: actsAsLecturerInForm.value ? userForm.phone.trim() || undefined : undefined,
        payoutMode: actsAsLecturerInForm.value ? userForm.payoutMode : undefined,
        payoutValue,
      },
    })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'Account created.' : 'Account angelegt.',
    })
    userModalOpen.value = false
    emit('saved')
    if (created?.inviteUrl && !trimmedPw) {
      openInviteLink(created.inviteUrl, created.email || userForm.email.trim())
    }
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    savingUser.value = false
  }
}

async function submitCompany() {
  savingCompany.value = true
  try {
    const mode = companyForm.defaultLecturerPayoutMode
    const stdParsed =
      mode === 'auto' ? null : parsePayoutInput(mode, companyForm.defaultLecturerPayoutRaw)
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
      mode !== 'auto' && companyForm.defaultSeniorPayoutRaw.trim()
        ? parsePayoutInput(mode, companyForm.defaultSeniorPayoutRaw)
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
      code: companyForm.code.trim().toUpperCase(),
      name: companyForm.name.trim(),
      description: companyForm.description.trim(),
      contactPerson: companyForm.contactPerson.trim(),
      contactEmail: companyForm.contactEmail.trim(),
      phone: companyForm.phone.trim(),
      website: companyForm.website.trim() || null,
      address: companyForm.address.trim() || null,
      defaultHasCredentials: companyForm.defaultHasCredentials,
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
      if (companyForm.createAccount && payload.contactEmail) {
        const trimmedPw = companyForm.accountPassword.trim()
        try {
          const createdUser = await $fetch<{ email: string; inviteUrl?: string }>('/api/users', {
            method: 'POST',
            body: {
              name: payload.contactPerson || payload.name,
              email: payload.contactEmail,
              role: companyForm.accountRole,
              companyId: companyForm.accountRole === 'company' ? createdCompany.id : null,
              sendInvite: true,
              ...(trimmedPw ? { password: companyForm.accountPassword } : {}),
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
    companyModalOpen.value = false
    emit('saved')
    if (createdInvite) {
      openInviteLink(createdInvite.inviteUrl, createdInvite.email)
    }
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    savingCompany.value = false
  }
}

async function submitFileEdit() {
  if (!editingFile.value) return
  savingFile.value = true
  try {
    await $fetch(`/api/files/${editingFile.value.id}`, {
      method: 'PATCH',
      body: {
        label: fileForm.label.trim(),
        category: fileForm.category,
        courseId: fileForm.courseId === SENTINEL_NONE ? null : fileForm.courseId,
      },
    })
    toast.add({
      color: 'success',
      title: locale.value === 'en' ? 'File updated.' : 'Dateieigenschaften gespeichert.',
    })
    fileModalOpen.value = false
    emit('saved')
  } catch (err) {
    toast.add({ color: 'error', title: formatApiError(err, locale.value) })
  } finally {
    savingFile.value = false
  }
}

defineExpose({
  openCreateUser,
  openEditUser,
  openCreateCompany,
  openCreateUserForCompany,
  openEditCompany,
  openInviteLink,
  openEditFile,
})
</script>

<template>
  <!-- Create / Edit User Modal -->
  <UModal
    v-model:open="userModalOpen"
    :title="
      editingUserId
        ? locale === 'en'
          ? 'Edit account'
          : 'Account bearbeiten'
        : t('directory.newUser')
    "
  >
    <template #body>
      <form class="space-y-4" @submit.prevent="submitUser">
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <UFormField :label="t('common.name')" required>
            <UInput v-model="userForm.name" class="w-full" required />
          </UFormField>
          <UFormField :label="t('common.email')" required>
            <UInput v-model="userForm.email" type="email" class="w-full" required />
          </UFormField>
        </div>
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <UFormField :label="locale === 'en' ? 'Role' : 'Rolle'" required>
            <USelect
              v-model="userForm.role"
              :items="roleOptions"
              value-key="value"
              :disabled="
                editingUserId === currentUserId || (!isAdmin && userForm.role === 'manager')
              "
              class="w-full"
            />
          </UFormField>
          <UFormField
            :label="
              editingUserId
                ? locale === 'en'
                  ? 'New password (optional)'
                  : 'Neues Passwort (optional)'
                : `${t('auth.passwordLabel')} (${t('common.optional')})`
            "
          >
            <UInput
              v-model="userForm.password"
              type="password"
              :minlength="!userForm.password ? undefined : 8"
              :placeholder="
                editingUserId
                  ? locale === 'en'
                    ? 'Leave blank to keep'
                    : 'Leer lassen zum Behalten'
                  : locale === 'en'
                    ? 'Optional fallback start password'
                    : 'Optionales Start-Passwort'
              "
              class="w-full"
            />
          </UFormField>
        </div>

        <!-- Dual-Account & Booking Approval Controls -->
        <div
          v-if="isManagementTargetRole || actsAsLecturerInForm"
          class="lum-glass-panel space-y-2.5 rounded-2xl p-3.5 text-xs"
        >
          <UCheckbox
            v-if="isManagementTargetRole"
            v-model="userForm.isLecturer"
            :disabled="!isAdmin && editingUserId === currentUserId"
            :label="dualLecturerCheckboxLabel"
          />
          <UCheckbox
            v-if="actsAsLecturerInForm"
            v-model="userForm.canBookCourses"
            :disabled="!isAdmin && editingUserId === currentUserId"
            :label="t('directory.canBookCourses')"
          />
        </div>

        <div v-if="!editingUserId" class="lum-subtile space-y-2 rounded-2xl p-3 text-xs">
          <UCheckbox
            v-model="userForm.sendInvite"
            :label="
              locale === 'en'
                ? 'Send activation invite link by email'
                : 'Einladungslink per E-Mail senden'
            "
          />
          <UCheckbox
            v-if="!userForm.password.trim()"
            v-model="userForm.useDefaultPassword"
            :label="
              locale === 'en'
                ? 'Set default password if empty'
                : 'Standard-Passwort setzen, falls leer'
            "
          />
        </div>

        <UFormField v-if="userForm.role === 'company'" :label="t('courses.company')" required>
          <USelect
            v-model="userForm.companyId"
            :items="companySelectItems"
            value-key="value"
            class="w-full"
          />
        </UFormField>

        <UFormField :label="locale === 'en' ? 'Short bio' : 'Kurzbeschreibung'">
          <UTextarea v-model="userForm.bio" :rows="2" class="w-full" />
        </UFormField>

        <template v-if="actsAsLecturerInForm && !editingUserId">
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <UFormField :label="t('directory.headline')">
              <UInput v-model="userForm.headline" class="w-full" />
            </UFormField>
            <UFormField :label="t('common.phone')">
              <UInput v-model="userForm.phone" class="w-full" />
            </UFormField>
          </div>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <UFormField :label="t('courses.payoutRule')">
              <USelect
                v-model="userForm.payoutMode"
                :items="payoutOptions"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <UFormField
              :label="
                userForm.payoutMode === 'percent'
                  ? t('courses.payoutPercent')
                  : userForm.payoutMode === 'daily'
                    ? t('courses.payoutDaily')
                    : t('courses.payoutFixed')
              "
            >
              <UInput v-model="userForm.payoutRaw" class="font-mono-num w-full" />
            </UFormField>
          </div>
        </template>
      </form>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton color="neutral" variant="outline" @click="userModalOpen = false">
          {{ t('common.cancel') }}
        </UButton>
        <UButton color="primary" :loading="savingUser" @click="submitUser">
          {{ editingUserId ? t('common.save') : t('common.create') }}
        </UButton>
      </div>
    </template>
  </UModal>

  <!-- Create / Edit Company Modal -->
  <UModal
    v-model:open="companyModalOpen"
    :title="editingCompanyId ? t('common.edit') : t('directory.newCompany')"
  >
    <template #body>
      <div class="space-y-4">
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <UFormField label="Code" required>
            <UInput
              v-model="companyForm.code"
              :placeholder="locale === 'en' ? 'SAMPLE' : 'MUSTER'"
              class="font-mono-num w-full uppercase"
              required
            />
          </UFormField>
          <UFormField :label="t('common.name')" required class="sm:col-span-2">
            <UInput
              v-model="companyForm.name"
              :placeholder="locale === 'en' ? 'Sample Company Ltd.' : 'Musterunternehmen GmbH'"
              class="w-full"
              required
            />
          </UFormField>
        </div>
        <UFormField :label="t('common.description')">
          <UTextarea v-model="companyForm.description" :rows="2" class="w-full" />
        </UFormField>
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <UFormField :label="t('directory.contactPerson')" required>
            <UInput
              v-model="companyForm.contactPerson"
              :placeholder="locale === 'en' ? 'Alex Morgan' : 'Max Mustermann'"
              class="w-full"
              required
            />
          </UFormField>
          <UFormField :label="t('common.email')" required>
            <UInput
              v-model="companyForm.contactEmail"
              type="email"
              :placeholder="locale === 'en' ? 'contact@example.com' : 'kontakt@musterfirma.de'"
              class="w-full"
              required
            />
          </UFormField>
        </div>
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <UFormField :label="t('common.phone')">
            <UInput v-model="companyForm.phone" class="w-full" />
          </UFormField>
          <UFormField :label="t('common.website')">
            <UInput v-model="companyForm.website" type="url" class="w-full" />
          </UFormField>
        </div>
        <UFormField :label="t('common.address')">
          <UInput v-model="companyForm.address" class="w-full" />
        </UFormField>
        <UCheckbox
          v-model="companyForm.defaultHasCredentials"
          :label="t('directory.defaultCredentials')"
        />

        <CompanyPayoutRulesField
          v-model:mode="companyForm.defaultLecturerPayoutMode"
          v-model:standard-raw="companyForm.defaultLecturerPayoutRaw"
          v-model:senior-raw="companyForm.defaultSeniorPayoutRaw"
        />

        <div
          v-if="!editingCompanyId"
          class="tone-blue surface-bento space-y-3 rounded-2xl p-3.5 text-xs"
        >
          <UCheckbox
            v-model="companyForm.createAccount"
            :label="
              locale === 'en'
                ? 'Directly create user account & send activation email'
                : 'Direkt Benutzer-Account anlegen & Aktivierungs-E-Mail senden'
            "
          />
          <div v-if="companyForm.createAccount" class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <UFormField :label="locale === 'en' ? 'Account role' : 'Account-Rolle'">
              <USelect
                v-model="companyForm.accountRole"
                :items="roleOptions"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <UFormField :label="`${t('auth.passwordLabel')} (${t('common.optional')})`">
              <UInput
                v-model="companyForm.accountPassword"
                type="password"
                :minlength="!companyForm.accountPassword ? undefined : 8"
                :placeholder="
                  locale === 'en' ? 'Leave blank for invite link' : 'Leer lassen für Einladungslink'
                "
                class="w-full"
              />
            </UFormField>
          </div>
        </div>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton color="neutral" variant="outline" @click="companyModalOpen = false">
          {{ t('common.cancel') }}
        </UButton>
        <UButton color="primary" :loading="savingCompany" @click="submitCompany">
          {{ editingCompanyId ? t('common.save') : t('common.create') }}
        </UButton>
      </div>
    </template>
  </UModal>

  <!-- Invite Link Copy Modal -->
  <UModal
    v-model:open="inviteModalOpen"
    :title="locale === 'en' ? 'Activation link ready' : 'Aktivierungslink erstellt'"
    :description="inviteTargetEmail"
  >
    <template #body>
      <div class="space-y-3">
        <UAlert
          color="success"
          variant="subtle"
          icon="i-lucide-mail-check"
          :title="
            locale === 'en'
              ? 'An invitation email has been queued. You can also copy the link directly:'
              : 'Eine Einladungs-E-Mail wurde eingereiht. Du kannst den Link auch direkt kopieren:'
          "
        />
        <UInput :model-value="inviteLinkUrl" readonly class="font-mono-num w-full text-xs" />
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton color="neutral" variant="outline" @click="inviteModalOpen = false">
          {{ t('common.close') }}
        </UButton>
        <UButton color="primary" icon="i-lucide-copy" @click="copyInviteUrl">
          {{ t('common.copy') }}
        </UButton>
      </div>
    </template>
  </UModal>

  <!-- Management File Metadata Edit Modal -->
  <UModal
    v-model:open="fileModalOpen"
    :title="locale === 'en' ? 'Edit file metadata' : 'Dateieigenschaften bearbeiten'"
    :description="editingFile?.originalName ?? ''"
  >
    <template #body>
      <div class="space-y-4">
        <UFormField :label="t('materials.labelLabel')">
          <UInput v-model="fileForm.label" class="w-full" />
        </UFormField>
        <UFormField :label="locale === 'en' ? 'Category' : 'Kategorie'">
          <USelect
            v-model="fileForm.category"
            :items="fileCategoryItems"
            value-key="value"
            class="w-full"
          />
        </UFormField>
        <UFormField :label="t('materials.courseLabel')">
          <USelect
            v-model="fileForm.courseId"
            :items="courseSelectItems"
            value-key="value"
            class="w-full"
          />
        </UFormField>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton color="neutral" variant="outline" @click="fileModalOpen = false">
          {{ t('common.cancel') }}
        </UButton>
        <UButton color="primary" :loading="savingFile" @click="submitFileEdit">
          {{ t('common.save') }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>
