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

  const role = user.value?.role

  if (
    (to.path === '/logs' ||
      to.path.startsWith('/logs/') ||
      to.path === '/settings' ||
      to.path.startsWith('/settings/')) &&
    role !== 'admin'
  ) {
    return navigateTo('/')
  }

  if (
    role === 'lecturer' &&
    (to.path === '/directory' ||
      to.path.startsWith('/directory/') ||
      to.path === '/import-export' ||
      to.path.startsWith('/import-export/'))
  ) {
    return navigateTo('/')
  }
})
