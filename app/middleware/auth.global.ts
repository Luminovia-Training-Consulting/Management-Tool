export default defineNuxtRouteMiddleware(async (to) => {
  const { user, loggedIn, fetch } = useUserSession()

  if (!loggedIn.value) {
    await fetch()
  }

  const isPublicRoute =
    to.path === '/login' || to.path === '/activate' || to.path.startsWith('/activate/')

  if (!loggedIn.value && !isPublicRoute) {
    return navigateTo('/login')
  }

  if (loggedIn.value && to.path === '/login') {
    return navigateTo('/')
  }

  const sessionUser = user.value as { role?: string; isLecturer?: boolean } | null
  const role = sessionUser?.role
  const isManagement = role === 'admin' || role === 'manager'

  if ((to.path === '/settings' || to.path.startsWith('/settings/')) && role !== 'admin') {
    return navigateTo('/')
  }

  if ((to.path === '/logs' || to.path.startsWith('/logs/')) && !isManagement) {
    return navigateTo('/')
  }

  if (
    role === 'lecturer' &&
    !(sessionUser?.isLecturer && isManagement) &&
    (to.path === '/directory' ||
      to.path.startsWith('/directory/') ||
      to.path === '/import-export' ||
      to.path.startsWith('/import-export/'))
  ) {
    return navigateTo('/')
  }
})
