<script setup lang="ts">
/** An MCP client asks to act as the signed-in user: pick how long, then allow or deny. */
interface Info { client: { name: string, host: string }, role: 'EDITOR' | 'VIEWER', days: number[] }

const route = useRoute()
const { user } = useUserSession()
const request = Object.fromEntries(Object.entries(route.query).map(([k, v]) => [k, String(Array.isArray(v) ? v[0] : v ?? '')]))
const { data: info, error: loadError } = await useFetch<Info>('/api/oauth/authorize', { query: request })

const days = ref(30)
const busy = ref(false)
const error = ref('')

async function decide(approve: boolean) {
  error.value = ''
  busy.value = true
  try {
    const r = await $fetch<{ redirect: string }>('/api/oauth/authorize', { method: 'POST', body: { request, approve, days: days.value } })
    await navigateTo(r.redirect, { external: true })
  } catch (e) {
    error.value = (e as { statusMessage?: string }).statusMessage ?? 'Something went wrong. Try again.'
    busy.value = false
  }
}
</script>

<template>
  <main class="min-h-dvh grid place-items-center p-6">
    <div class="w-full max-w-md space-y-5">
      <h1 class="text-xl font-semibold">Connect an AI to Vigil</h1>

      <UAlert
        v-if="loadError || !info"
        color="error"
        variant="subtle"
        title="This sign-in request is not valid."
        :description="loadError?.statusMessage"
      />

      <template v-else>
        <p class="text-toned">
          <span class="font-semibold text-highlighted">{{ info.client.name }}</span>
          wants to use Vigil as <span class="font-semibold text-highlighted">{{ user?.name }}</span>.
          <span class="block text-sm text-muted">Returns to <span class="font-mono">{{ info.client.host }}</span></span>
        </p>

        <ul class="text-sm text-toned list-disc ps-5 space-y-1">
          <li>See monitors, downtime, incidents and maintenance</li>
          <li v-if="info.role === 'EDITOR'">Post incident updates and schedule maintenance, and announce them in Discord</li>
          <li v-else class="text-muted">Read only: your account is a viewer</li>
        </ul>

        <UFormField label="Access lasts">
          <USelect v-model="days" :items="info.days.map(d => ({ label: d === 1 ? '1 day' : `${d} days`, value: d }))" class="w-40" />
        </UFormField>

        <UAlert v-if="error" color="error" variant="subtle" :title="error" />

        <div class="flex gap-2">
          <UButton label="Deny" color="neutral" variant="outline" class="flex-1 justify-center" :disabled="busy" @click="decide(false)" />
          <UButton label="Allow" class="flex-1 justify-center" :loading="busy" @click="decide(true)" />
        </div>
      </template>
    </div>
  </main>
</template>
