/** Branding (name, colours, links, logo) from /api/branding; fetched once per page load and shared. */
export function useBrand() {
  const { data } = useFetch('/api/branding', { key: 'brand', dedupe: 'defer' })
  return computed(() => data.value ?? { name: 'Vigil', colors: {}, colorMode: 'system' as const, links: [], files: {} as { logo?: string, favicon?: string, css?: boolean } })
}
