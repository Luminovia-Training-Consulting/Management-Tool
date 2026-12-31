import type { UserRole } from '#shared/schemas/common'

type ExtendedRole = UserRole | 'manager'

interface SessionUserExtended {
  role?: ExtendedRole
  isLecturer?: boolean
  canBookCourses?: boolean
}

export function useAuthSession() {
  const { user, loggedIn, fetch, clear } = useUserSession()
  const { locale, t } = useLocale()

  const extUser = computed(() => user.value as (typeof user.value & SessionUserExtended) | null)
  const effectiveRole = computed<ExtendedRole | undefined>(() => extUser.value?.role)

  const isAdmin = computed(() => effectiveRole.value === 'admin')
  const isManager = computed(() => effectiveRole.value === 'manager')
  const isManagement = computed(
    () => effectiveRole.value === 'admin' || effectiveRole.value === 'manager',
  )
  const isLecturer = computed(() => effectiveRole.value === 'lecturer')
  const isCompany = computed(() => effectiveRole.value === 'company')
  const isDualLecturer = computed(() => Boolean(extUser.value?.isLecturer))
  const canBookCourses = computed(() => Boolean(extUser.value?.canBookCourses))

  const roleLabel = computed(() => {
    const role = effectiveRole.value
    if (!role) return ''
    if (role === 'admin') return locale.value === 'en' ? 'Admin' : 'Administrator'
    if (role === 'manager') return locale.value === 'en' ? 'Manager' : 'Management'
    return t(`roles.${role}`)
  })

  async function logout() {
    try {
      await $fetch('/api/auth/logout', { method: 'POST' })
    } finally {
      await clear()
      await navigateTo('/login')
    }
  }

  return {
    user,
    loggedIn,
    isAdmin,
    isManager,
    isManagement,
    isLecturer,
    isCompany,
    isDualLecturer,
    canBookCourses,
    roleLabel,
    refreshSession: fetch,
    logout,
  }
}
