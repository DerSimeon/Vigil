<script setup lang="ts">
/** Embed code for the status badge (whole page or one monitor), as Markdown and HTML, with a preview. */
const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{ monitors: { id: string, name: string }[] }>()
const { t, lang } = useI18n()

const which = ref('all')
const items = computed(() => [{ label: t('badge.all'), value: 'all' }, ...props.monitors.map(m => ({ label: m.name, value: m.id }))])
const origin = useRequestURL().origin
const img = computed(() => `${origin}/badge.svg?${new URLSearchParams({ ...(which.value !== 'all' ? { monitor: which.value } : {}), lang: lang.value })}`)
const snippets = computed(() => [
  { label: 'Markdown', code: `[![Status](${img.value})](${origin})` },
  { label: 'HTML', code: `<a href="${origin}"><img src="${img.value}" alt="Status"></a>` },
])
const copied = ref<string | null>(null)
async function copy(label: string, code: string) {
  await navigator.clipboard.writeText(code)
  copied.value = label
  setTimeout(() => (copied.value = null), 2000)
}
</script>

<template>
  <UModal v-model:open="open" :title="t('badge.title')" :description="t('badge.text')">
    <template #body>
      <div class="space-y-4">
        <USelect v-model="which" :items="items" :aria-label="t('badge.which')" class="w-full" />
        <div class="flex justify-center rounded-lg border border-default bg-(--ui-bg-muted) p-4">
          <img :src="img" alt="" class="h-5">
        </div>
        <div v-for="s in snippets" :key="s.label" class="space-y-1">
          <div class="flex items-center justify-between">
            <p class="text-sm font-medium">{{ s.label }}</p>
            <UButton size="xs" color="neutral" variant="ghost" :icon="copied === s.label ? 'i-lucide-check' : 'i-lucide-copy'" @click="copy(s.label, s.code)">{{ copied === s.label ? t('badge.copied') : t('badge.copy') }}</UButton>
          </div>
          <pre class="overflow-x-auto rounded-md bg-(--ui-bg-muted) p-3 text-xs"><code>{{ s.code }}</code></pre>
        </div>
      </div>
    </template>
  </UModal>
</template>
