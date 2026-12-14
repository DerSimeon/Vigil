<script setup lang="ts">
const { user, clear } = useUserSession()
const brand = useBrand()
const editor = useEditor()
const links = computed(() => [
  { label: 'Monitors', to: '/admin', icon: 'i-lucide-activity', exact: true },
  { label: 'Incidents', to: '/admin/incidents', icon: 'i-lucide-megaphone' },
  { label: 'Maintenance', to: '/admin/maintenance', icon: 'i-lucide-wrench' },
  { label: 'Workers', to: '/admin/workers', icon: 'i-lucide-server' },
  { label: 'AI access', to: '/admin/connections', icon: 'i-lucide-bot' },
  ...(editor.value ? [{ label: 'Notifiers', to: '/admin/notifiers', icon: 'i-lucide-bell' }] : []),
])

async function logout() {
  await clear()
  await navigateTo('/')
}
</script>

<template>
  <div class="min-h-dvh">
    <header class="border-b border-default">
      <div class="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4">
        <NuxtLink to="/admin" class="flex shrink-0 items-center gap-2 font-semibold tracking-tight">
          <img v-if="brand.files.logo" :src="brand.files.logo" alt="" class="size-7">
          {{ brand.name }}
        </NuxtLink>
        <UNavigationMenu :items="links" :ui="{ linkLabel: 'max-sm:sr-only' }" class="min-w-0" />
        <div class="ms-auto flex items-center gap-1">
          <UButton to="/" color="neutral" variant="ghost" icon="i-lucide-globe" class="max-sm:hidden">Status page</UButton>
          <UUser :name="user?.name" :description="user?.role === 'EDITOR' ? 'Editor' : 'Viewer'" :avatar="{ src: user?.avatarUrl ?? undefined, alt: user?.name }" size="sm" class="max-sm:hidden" />
          <UButton color="neutral" variant="ghost" icon="i-lucide-log-out" aria-label="Sign out" @click="logout" />
        </div>
      </div>
    </header>
    <main class="mx-auto max-w-6xl px-4 py-8">
      <slot />
    </main>
  </div>
</template>
