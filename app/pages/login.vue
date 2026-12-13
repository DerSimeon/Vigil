<script setup lang="ts">
const route = useRoute()
const denied = computed(() => route.query.error === 'denied')
const failed = computed(() => route.query.error === 'failed')
const href = computed(() => route.query.next ? `/auth/discord?next=${encodeURIComponent(String(route.query.next))}` : '/auth/discord')
</script>

<template>
  <main class="min-h-dvh grid place-items-center p-6">
    <div class="w-full max-w-sm space-y-6">
      <h1 class="text-2xl font-semibold">Vigil</h1>
      <UAlert v-if="denied" color="error" variant="subtle" title="Your Discord account is not on the allowlist." />
      <UAlert v-if="failed" color="error" variant="subtle" title="Discord login failed. Try again." />
      <UButton :to="href" external icon="i-simple-icons-discord" size="lg" block>
        Sign in with Discord
      </UButton>
    </div>
  </main>
</template>
