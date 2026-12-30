export default defineNuxtRouteMiddleware(async (to) => {
  const { user, loggedIn, fetch } = useUserSession()

  if (!loggedIn.value) {
    await fetch()
  }

  if (!loggedIn.value && to.path !== '/login') {
    return navigateTo('/login')
  }

  if (loggedIn.value && to.path === '/login') {
    return navigateTo('/')
  }

  if ((to.path === '/logs' || to.path.startsWith('/logs/')) && user.value?.role !== 'admin') {
    return navigateTo('/')
  }
})
