export default defineNuxtConfig({
  compatibilityDate: '2026-12-13',
  modules: ['@nuxt/ui', 'nuxt-auth-utils'],
  css: ['~/assets/css/main.css'],
  devtools: { enabled: true },
  runtimeConfig: {
    // Comma-separated Discord user IDs. Env: NUXT_EDITOR_DISCORD_IDS / NUXT_VIEWER_DISCORD_IDS
    editorDiscordIds: '',
    viewerDiscordIds: '',
  },
})
