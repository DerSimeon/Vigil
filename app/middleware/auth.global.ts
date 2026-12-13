// Everything is public except /admin/** and the MCP consent page.
export default defineNuxtRouteMiddleware((to) => {
  const { loggedIn } = useUserSession()
  const needsLogin = to.path.startsWith('/admin') || to.path === '/oauth/authorize'
  if (needsLogin && !loggedIn.value) return navigateTo({ path: '/login', query: { next: to.fullPath } })
  if (to.path === '/login' && loggedIn.value) {
    const next = String(to.query.next ?? '')
    return navigateTo(/^\/(?![/\\])/.test(next) ? next : '/admin')
  }
})
