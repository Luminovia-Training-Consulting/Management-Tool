export default defineNuxtRouteMiddleware(async (to) => {
  const { user, loggedIn, ready, fetch } = useUserSession()

  if (!ready.value) {
    await fetch()
  }

  const isPublicRoute =
    to.path === '/login' || to.path === '/activate' || to.path.startsWith('/activate/')

  if (!loggedIn.value && !isPublicRoute) {
    return to.path === '/'
      ? navigateTo('/login')
      : navigateTo({ path: '/login', query: { redirect: to.fullPath } })
  }

  if (loggedIn.value && to.path === '/login') {
    return navigateTo('/')
  }

  const sessionUser = user.value as { role?: string } | null
  const role = sessionUser?.role
  const isManagement = role === 'admin' || role === 'manager'

  if ((to.path === '/settings' || to.path.startsWith('/settings/')) && role !== 'admin') {
    return navigateTo('/')
  }

  if ((to.path === '/logs' || to.path.startsWith('/logs/')) && !isManagement) {
    return navigateTo('/')
  }

  if (role === 'company' && (to.path === '/board' || to.path.startsWith('/board/'))) {
    return navigateTo('/')
  }

  if (
    (role === 'lecturer' || role === 'senior_lecturer') &&
    (to.path === '/directory' ||
      to.path.startsWith('/directory/') ||
      to.path === '/import-export' ||
      to.path.startsWith('/import-export/'))
  ) {
    return navigateTo('/')
  }
})
