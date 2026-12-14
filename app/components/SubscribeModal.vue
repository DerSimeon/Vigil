<script setup lang="ts">
/** Subscribe or unsubscribe a Discord webhook. Server errors come back as keys (subscribe.error.*). */
const open = defineModel<boolean>('open', { required: true })
const { t, lang } = useI18n()

const url = ref('')
const busy = ref<'add' | 'remove' | null>(null)
const result = ref<{ ok: boolean, text: string } | null>(null)
watch(open, (v) => { if (v) result.value = null })

const errorText = (e: unknown) => {
  const key = (e as { data?: { statusMessage?: string } }).data?.statusMessage
  return t(['webhook', 'unreachable', 'full', 'tooMany'].includes(key ?? '') ? `subscribe.error.${key}` : 'subscribe.error.other')
}

async function add() {
  busy.value = 'add'
  result.value = null
  try {
    await $fetch('/api/subscribers', { method: 'POST', body: { url: url.value, lang: lang.value } })
    result.value = { ok: true, text: t('subscribe.done') }
    url.value = ''
  } catch (e) {
    result.value = { ok: false, text: errorText(e) }
  } finally {
    busy.value = null
  }
}

async function remove() {
  busy.value = 'remove'
  result.value = null
  try {
    const r = await $fetch('/api/subscribers', { method: 'DELETE', body: { url: url.value } })
    result.value = { ok: r.removed, text: t(r.removed ? 'subscribe.removed' : 'subscribe.notFound') }
    if (r.removed) url.value = ''
  } catch (e) {
    result.value = { ok: false, text: errorText(e) }
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <UModal v-model:open="open" :title="t('subscribe.title')" :description="t('subscribe.text')">
    <template #body>
      <form class="space-y-4" @submit.prevent="add">
        <UFormField :label="t('subscribe.url')" :help="t('subscribe.help')" name="url">
          <UInput v-model="url" type="url" required placeholder="https://discord.com/api/webhooks/…" autocomplete="off" class="w-full" />
        </UFormField>
        <p v-if="result" role="status" class="text-sm" :class="result.ok ? 'text-success' : 'text-error'">{{ result.text }}</p>
        <div class="flex flex-wrap justify-between gap-2">
          <UButton type="button" color="neutral" variant="ghost" :loading="busy === 'remove'" :disabled="!url || !!busy" @click="remove">{{ t('subscribe.remove') }}</UButton>
          <UButton type="submit" icon="i-lucide-bell" :loading="busy === 'add'" :disabled="!url || !!busy">{{ t('subscribe.add') }}</UButton>
        </div>
      </form>
    </template>
  </UModal>
</template>
