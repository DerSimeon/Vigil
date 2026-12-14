<script setup lang="ts">
/** An MCP client asks to act as the signed-in user: pick how long, then allow or deny. */
interface Info { client: { name: string, host: string }, role: 'EDITOR' | 'VIEWER', days: number[] }

const route = useRoute()
const { user } = useUserSession()
const { t } = useI18n()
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
    error.value = (e as { statusMessage?: string }).statusMessage ?? t('error.generic')
    busy.value = false
  }
}
</script>

<template>
  <main class="min-h-dvh grid place-items-center p-6">
    <div class="w-full max-w-md space-y-5">
      <div class="flex items-center justify-between gap-3">
        <h1 class="text-xl font-semibold">{{ t('consent.title') }}</h1>
        <LangSwitch />
      </div>

      <UAlert
        v-if="loadError || !info"
        color="error"
        variant="subtle"
        :title="t('consent.invalid')"
        :description="loadError?.statusMessage"
      />

      <template v-else>
        <p class="text-toned">
          {{ t('consent.wants', { client: info.client.name, user: user?.name ?? '' }) }}
          <span class="block text-sm text-muted">{{ t('consent.returns') }} <span class="font-mono">{{ info.client.host }}</span></span>
        </p>

        <ul class="text-sm text-toned list-disc ps-5 space-y-1">
          <li>{{ t('consent.read') }}</li>
          <li v-if="info.role === 'EDITOR'">{{ t('consent.write') }}</li>
          <li v-else class="text-muted">{{ t('consent.viewer') }}</li>
        </ul>

        <UFormField :label="t('consent.lasts')">
          <USelect v-model="days" :items="info.days.map(d => ({ label: t(d === 1 ? 'consent.day' : 'consent.days', { n: d }), value: d }))" class="w-40" />
        </UFormField>

        <UAlert v-if="error" color="error" variant="subtle" :title="error" />

        <div class="flex gap-2">
          <UButton :label="t('consent.deny')" color="neutral" variant="outline" class="flex-1 justify-center" :disabled="busy" @click="decide(false)" />
          <UButton :label="t('consent.allow')" class="flex-1 justify-center" :loading="busy" @click="decide(true)" />
        </div>
      </template>
    </div>
  </main>
</template>
