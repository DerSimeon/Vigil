import * as z from 'zod'

const body = z.discriminatedUnion('grant_type', [
  z.object({
    grant_type: z.literal('authorization_code'),
    code: z.string().max(200),
    redirect_uri: z.string().max(2000),
    client_id: z.string().max(4096),
    code_verifier: z.string().max(200),
    resource: z.string().max(2000).optional(),
  }),
  z.object({
    grant_type: z.literal('refresh_token'),
    refresh_token: z.string().max(200),
    client_id: z.string().max(4096),
  }),
])

/** OAuth token endpoint (public clients, PKCE). Form-encoded per RFC 6749; JSON accepted too. Public. */
export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'cache-control', 'no-store')
  const r = body.safeParse(await readBody(event).catch(() => null))
  if (!r.success) return oauthError(event, 'invalid_request', r.error.issues[0]?.message)
  const b = r.data

  if (b.grant_type === 'refresh_token') return (await refreshGrant(b.refresh_token, b.client_id)) ?? oauthError(event, 'invalid_grant')

  const g = takeCode(b.code)
  if (!g || g.clientId !== b.client_id || g.redirectUri !== b.redirect_uri || !pkceOk(b.code_verifier, g.challenge)) return oauthError(event, 'invalid_grant')
  if (b.resource && b.resource.replace(/\/+$/, '') !== mcpResource()) return oauthError(event, 'invalid_target', `resource must be ${mcpResource()}`)
  return createGrant(g)
})
