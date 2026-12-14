<script setup lang="ts">
const route = useRoute()
const brand = useBrand()
const { t } = useI18n()
useSeoMeta({ title: () => t('login.title') })
const denied = computed(() => route.query.error === 'denied')
const failed = computed(() => route.query.error === 'failed')
const href = computed(() => route.query.next ? `/auth/discord?next=${encodeURIComponent(String(route.query.next))}` : '/auth/discord')
</script>

<template>
  <main class="min-h-dvh grid place-items-center p-6">
    <div class="w-full max-w-sm space-y-6">
      <div class="flex items-center justify-between gap-3">
        <h1 class="text-2xl font-semibold">{{ brand.name }}</h1>
        <LangSwitch />
      </div>
      <UAlert v-if="denied" color="error" variant="subtle" :title="t('login.denied')" />
      <UAlert v-if="failed" color="error" variant="subtle" :title="t('login.failed')" />
      <UButton :to="href" external icon="i-simple-icons-discord" size="lg" block>
        {{ t('login.discord') }}
      </UButton>
    </div>
  </main>
</template>
