<script setup lang="ts">
import { brandCss } from '../shared/branding'

const brand = useBrand()
const colorMode = useColorMode()
// A brand can fix light or dark; "system" leaves the visitor's choice alone.
watchEffect(() => {
  if (brand.value.colorMode !== 'system') colorMode.preference = brand.value.colorMode
})
useHead(() => ({
  titleTemplate: (t?: string) => (t ? `${t} · ${brand.value.name}` : brand.value.name),
  link: [
    ...(brand.value.files.favicon ? [{ rel: 'icon' as const, href: brand.value.files.favicon }] : []),
    // Last, so it can override anything.
    ...(brand.value.files.css ? [{ rel: 'stylesheet' as const, href: '/branding/custom.css', tagPriority: 'low' as const }] : []),
  ],
  style: brandCss(brand.value.colors) ? [{ key: 'brand', innerHTML: brandCss(brand.value.colors) }] : [],
}))
</script>

<template>
  <UApp>
    <NuxtLayout>
      <NuxtPage />
    </NuxtLayout>
    <SnowToggle />
  </UApp>
</template>
