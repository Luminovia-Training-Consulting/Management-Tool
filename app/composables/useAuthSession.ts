export function useAuthSession() {
  const { user, loggedIn, fetch, clear } = useUserSession()
  const { t } = useLocale()

  const isAdmin = computed(() => user.value?.role === 'admin')
  const isLecturer = computed(() => user.value?.role === 'lecturer')
  const isCompany = computed(() => user.value?.role === 'company')

  const roleLabel = computed(() => {
    const role = user.value?.role
    if (!role) return ''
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
    isLecturer,
    isCompany,
    roleLabel,
    refreshSession: fetch,
    logout,
  }
}
