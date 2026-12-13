import { getCookie, sendRedirect, useRuntimeConfig } from 'nuxt/server'

const NEXT_COOKIE = 'vigil_next'

const handler = defineOAuthDiscordEventHandler({
  config: { scope: ['identify'] },
  async onSuccess(event, { user: discord }) {
    const { editorDiscordIds, viewerDiscordIds } = useRuntimeConfig()
    // Role comes from env on every login, so removing someone from the allowlist takes effect at next login.
    const role = roleFor(discord.id, editorDiscordIds, viewerDiscordIds)
    if (!role) return sendRedirect(event, '/login?error=denied')

    const name = discord.global_name ?? discord.username
    const avatarUrl = discord.avatar ? `https://cdn.discordapp.com/avatars/${discord.id}/${discord.avatar}.png` : null
    const user = await prisma.user.upsert({
      where: { discordId: discord.id },
      create: { discordId: discord.id, name, avatarUrl, role },
      update: { name, avatarUrl, role, lastLogin: new Date() },
    })

    await setUserSession(event, { user: { id: user.id, discordId: user.discordId, name, avatarUrl, role } })
    return sendRedirect(event, safeNext(getCookie(event, NEXT_COOKIE)))
  },
  onError(event, error) {
    console.error('Discord OAuth error', error)
    return sendRedirect(event, '/login?error=failed')
  },
})

export default defineEventHandler((event) => {
  // Sign-in from a page that needs it (e.g. an AI's /oauth/authorize): come back there afterwards.
  const next = getQuery(event).next
  if (next !== undefined) {
    setCookie(event, NEXT_COOKIE, safeNext(next), { httpOnly: true, sameSite: 'lax', secure: publicUrl().startsWith('https://'), path: '/auth/discord', maxAge: 600 })
  }
  return handler(event as unknown as Parameters<typeof handler>[0])
})
