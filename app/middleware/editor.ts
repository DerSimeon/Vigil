// Editor-only pages. The API enforces this too; this just avoids showing forms that would be refused.
export default defineNuxtRouteMiddleware(() => {
  const { user } = useUserSession()
  if (user.value?.role !== 'EDITOR') return navigateTo('/admin')
})
