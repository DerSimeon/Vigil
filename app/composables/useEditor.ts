export function useEditor() {
  const { user } = useUserSession()
  return computed(() => user.value?.role === 'EDITOR')
}
