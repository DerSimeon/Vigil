<script setup lang="ts">
/** Language menu: every language in i18n/, in its own name. Hidden while there is only one. */
const { t, lang, languages, setLang } = useI18n()
const items = computed(() => languages.value.map(l => ({ label: l.name, value: l.code })))
</script>

<template>
  <USelect
    v-if="languages.length > 1"
    :model-value="lang"
    :items="items"
    icon="i-lucide-languages"
    size="sm"
    variant="ghost"
    :aria-label="t('nav.language')"
    class="w-auto"
    @update:model-value="v => setLang(String(v))"
  />
</template>
