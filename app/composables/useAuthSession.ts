import { isLecturerRole, isSeniorLecturerRole } from '#shared/schemas/common'
import type { UserRole } from '#shared/schemas/common'
import { clearGlobalSearchCache } from '~/composables/useGlobalSearch'

interface SessionUserExtended {
  role?: UserRole
  isLecturer?: boolean
  canBookCourses?: boolean
}

export function useAuthSession() {
  const { user, loggedIn, session, fetch, clear } = useUserSession()
  const { locale, t } = useLocale()

  const extUser = computed(() => user.value as (typeof user.value & SessionUserExtended) | null)
  const effectiveRole = computed<UserRole | undefined>(() => extUser.value?.role)

  const isAdmin = computed(() => effectiveRole.value === 'admin')
  const isManager = computed(() => effectiveRole.value === 'manager')
  const isManagement = computed(
    () => effectiveRole.value === 'admin' || effectiveRole.value === 'manager',
  )
  const isLecturer = computed(() => isLecturerRole(effectiveRole.value))
  const isSeniorLecturer = computed(() => isSeniorLecturerRole(effectiveRole.value))
  const isCompany = computed(() => effectiveRole.value === 'company')
  const isDualLecturer = computed(() => isManagement.value && Boolean(extUser.value?.isLecturer))
  const canBookCourses = computed(() => Boolean(extUser.value?.canBookCourses))

  const roleLabel = computed(() => {
    const role = effectiveRole.value
    if (!role) return ''
    if (role === 'admin') return locale.value === 'en' ? 'Admin' : 'Administrator'
    if (role === 'manager') return locale.value === 'en' ? 'Manager' : 'Management'
    return t(`roles.${role}`)
  })

  function setSessionUser(nextUser: Record<string, unknown> | null) {
    const prevId = user.value?.id ?? null
    const prevRole = effectiveRole.value ?? null
    const prevIsLec = Boolean(extUser.value?.isLecturer)
    const nextId = typeof nextUser?.id === 'string' ? nextUser.id : null
    const nextRole = typeof nextUser?.role === 'string' ? nextUser.role : null
    const nextIsLec = Boolean(nextUser?.isLecturer)
    if (!nextUser || prevId !== nextId || prevRole !== nextRole || prevIsLec !== nextIsLec) {
      clearGlobalSearchCache()
    }
    session.value = nextUser ? { ...session.value, user: nextUser as never } : {}
  }

  async function logout() {
    clearGlobalSearchCache()
    await clear().catch(() => undefined)
    setSessionUser(null)
    await navigateTo('/login')
  }

  return {
    user,
    loggedIn,
    isAdmin,
    isManager,
    isManagement,
    isLecturer,
    isSeniorLecturer,
    isCompany,
    isDualLecturer,
    canBookCourses,
    roleLabel,
    setSessionUser,
    refreshSession: fetch,
    logout,
  }
}
