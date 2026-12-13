import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import * as z from 'zod'
import type { H3Event } from 'h3'
import { derivedKey, hashToken } from './crypto'

/**
 * OAuth 2.1 for MCP clients (design taken from Chronos): Vigil is both the authorization server and the resource.
 * Public clients only, authorization code + PKCE S256. A sign-in is an OAuthGrant row.
 * No scopes: what an AI may do follows its user's role, re-read from the allowlist on every /mcp request.
 */

export const ACCESS_TTL_S = 3600
export const CODE_TTL_MS = 60_000
export const GRANT_DAYS = [1, 7, 30, 90] as const
export const SCOPE = 'mcp'

export const publicUrl = () => (process.env.NUXT_SITE_URL ?? 'http://localhost:3000').replace(/\/+$/, '')
/** RFC 8707 resource indicator: tokens are only for this instance's MCP endpoint. */
export const mcpResource = () => `${publicUrl()}/mcp`

const b64url = (b: Buffer) => b.toString('base64url')
const sha256 = (s: string) => createHash('sha256').update(s).digest()

// --- client ids ---------------------------------------------------------------------------------------------------
// Dynamic Client Registration is unauthenticated, so it stores nothing: the client id is the registration itself,
// signed with a derived key. Nobody can flood the database with clients.

export interface OAuthClient { name: string, redirectUris: string[] }
const CLIENT_PREFIX = 'mcp_'

export function encodeClientId(c: OAuthClient) {
  const body = b64url(Buffer.from(JSON.stringify({ n: c.name, r: c.redirectUris })))
  return `${CLIENT_PREFIX}${body}.${b64url(createHmac('sha256', derivedKey('oauth client id')).update(body).digest())}`
}

export function decodeClientId(id: string): OAuthClient | null {
  if (!id.startsWith(CLIENT_PREFIX) || id.length > 4096) return null
  const [body, mac] = id.slice(CLIENT_PREFIX.length).split('.')
  if (!body || !mac) return null
  const want = createHmac('sha256', derivedKey('oauth client id')).update(body).digest()
  const got = Buffer.from(mac, 'base64url')
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null
  try {
    const j = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { n: string, r: string[] }
    return { name: j.n, redirectUris: j.r }
  } catch {
    return null
  }
}

// --- redirect URIs ------------------------------------------------------------------------------------------------

const LOOPBACK = new Set(['127.0.0.1', '[::1]', 'localhost'])

/** Registrable redirect URIs: https anywhere, http only to this machine (native apps, RFC 8252). No fragments. */
export function validRedirectUri(uri: string) {
  let u: URL
  try {
    u = new URL(uri)
  } catch {
    return false
  }
  if (u.hash || u.username || u.password) return false
  return u.protocol === 'https:' || (u.protocol === 'http:' && LOOPBACK.has(u.hostname))
}

/** Exact match with a registered URI; loopback URIs may use another port (RFC 8252 §7.3). */
export function redirectAllowed(registered: readonly string[], given: string) {
  if (registered.includes(given)) return true
  let g: URL
  try {
    g = new URL(given)
  } catch {
    return false
  }
  if (g.protocol !== 'http:' || !LOOPBACK.has(g.hostname)) return false
  return registered.some((r) => {
    const u = new URL(r)
    return u.protocol === 'http:' && u.hostname === g.hostname && u.pathname === g.pathname && u.search === g.search
  })
}

// --- PKCE ---------------------------------------------------------------------------------------------------------

/** RFC 7636 S256: the verifier's sha256, base64url, equals the challenge. */
export function pkceOk(verifier: string, challenge: string) {
  if (!/^[\w.~-]{43,128}$/.test(verifier)) return false
  const got = Buffer.from(b64url(sha256(verifier)))
  const want = Buffer.from(challenge)
  return got.length === want.length && timingSafeEqual(got, want)
}

// --- authorization codes ------------------------------------------------------------------------------------------
// ponytail: codes live 60 s in this process's memory; a restart drops pending sign-ins (the client just retries).

export interface CodeGrant {
  clientId: string
  clientName: string
  redirectUri: string
  challenge: string
  userId: string
  days: number
  expires: number
}
const codes = new Map<string, CodeGrant>()

export function issueCode(g: Omit<CodeGrant, 'expires'>) {
  const now = Date.now()
  for (const [k, v] of codes) if (v.expires < now) codes.delete(k)
  const code = b64url(randomBytes(32))
  codes.set(sha256(code).toString('hex'), { ...g, expires: now + CODE_TTL_MS })
  return code
}

/** One use: the code is gone after this, valid or not. */
export function takeCode(code: string): CodeGrant | null {
  const key = sha256(code).toString('hex')
  const g = codes.get(key)
  codes.delete(key)
  return g && g.expires >= Date.now() ? g : null
}

// --- tokens -------------------------------------------------------------------------------------------------------

export const ACCESS_PREFIX = 'vgla_'
export const REFRESH_PREFIX = 'vglr_'
const newSecret = (prefix: string) => prefix + b64url(randomBytes(32))

function tokenPair() {
  const access = newSecret(ACCESS_PREFIX)
  const refresh = newSecret(REFRESH_PREFIX)
  return {
    access, refresh,
    data: { hash: hashToken(access), refreshHash: hashToken(refresh), expiresAt: new Date(Date.now() + ACCESS_TTL_S * 1000) },
  }
}
const tokenResponse = (p: { access: string, refresh: string }) =>
  ({ access_token: p.access, token_type: 'Bearer', expires_in: ACCESS_TTL_S, refresh_token: p.refresh, scope: SCOPE })

export async function createGrant(g: CodeGrant) {
  const p = tokenPair()
  await prisma.oAuthGrant.create({
    data: {
      ...p.data,
      clientName: g.clientName,
      clientIdHash: hashToken(g.clientId),
      clientHost: new URL(g.redirectUri).host,
      userId: g.userId,
      grantExpiresAt: new Date(Date.now() + g.days * 86_400_000),
    },
  })
  return tokenResponse(p)
}

/** Rotates the refresh token. Presenting the previous one again revokes the grant: someone else has a copy. */
export async function refreshGrant(refresh: string, clientId: string) {
  const hash = hashToken(refresh)
  const reused = await prisma.oAuthGrant.findUnique({ where: { prevRefreshHash: hash } })
  if (reused) {
    if (!reused.revokedAt) await prisma.oAuthGrant.update({ where: { id: reused.id }, data: { revokedAt: new Date() } })
    return null
  }
  const t = await prisma.oAuthGrant.findUnique({ where: { refreshHash: hash } })
  if (!t || t.revokedAt || t.grantExpiresAt < new Date() || t.clientIdHash !== hashToken(clientId)) return null
  const p = tokenPair()
  // Conditional on the old hash: two concurrent refreshes with one token, only one wins.
  const { count } = await prisma.oAuthGrant.updateMany({ where: { id: t.id, refreshHash: hash }, data: { ...p.data, prevRefreshHash: hash } })
  return count === 1 ? tokenResponse(p) : null
}

/** The user behind a /mcp bearer token, with their role as the allowlist says now. Null = not allowed. */
export async function mcpCaller(event: H3Event) {
  const auth = getHeader(event, 'authorization') ?? ''
  if (!auth.startsWith(`Bearer ${ACCESS_PREFIX}`)) return null
  const g = await prisma.oAuthGrant.findUnique({ where: { hash: hashToken(auth.slice(7)) }, include: { user: true } })
  const now = new Date()
  if (!g || g.revokedAt || g.expiresAt < now || g.grantExpiresAt < now) return null
  const { editorDiscordIds, viewerDiscordIds } = useRuntimeConfig()
  const role = roleFor(g.user.discordId, editorDiscordIds, viewerDiscordIds)
  if (!role) return null
  // ponytail: one write per request; batch it if /mcp traffic ever gets heavy.
  await prisma.oAuthGrant.update({ where: { id: g.id }, data: { lastUsedAt: now } })
  return { user: g.user, role, client: g.clientName }
}

// --- errors -------------------------------------------------------------------------------------------------------

/** OAuth error body (RFC 6749 §5.2): clients parse `error`. */
export function oauthError(event: H3Event, error: string, description?: string, status = 400) {
  setResponseStatus(event, status)
  setResponseHeader(event, 'cache-control', 'no-store')
  return { error, ...(description ? { error_description: description } : {}) }
}

// --- authorization request ----------------------------------------------------------------------------------------

export const authorizeRequestSchema = z.object({
  response_type: z.literal('code'),
  client_id: z.string().max(4096),
  redirect_uri: z.string().max(2000),
  code_challenge: z.string().regex(/^[\w-]{43}$/),
  code_challenge_method: z.literal('S256'),
  state: z.string().max(1000).optional(),
  scope: z.string().max(2000).optional(),
  resource: z.string().max(2000),
})
export type AuthorizeRequest = z.infer<typeof authorizeRequestSchema>

/** Checks the client's request; throws 400 with a reason the consent page shows (never redirects to an unchecked URI). */
export function checkAuthorizeRequest(input: unknown) {
  const r = authorizeRequestSchema.safeParse(input)
  if (!r.success) throw createError({ statusCode: 400, statusMessage: `Invalid sign-in request: ${r.error.issues[0]?.path.join('.')}` })
  const client = decodeClientId(r.data.client_id)
  if (!client) throw createError({ statusCode: 400, statusMessage: 'Unknown client. Remove and re-add the MCP server in your client.' })
  if (!redirectAllowed(client.redirectUris, r.data.redirect_uri)) throw createError({ statusCode: 400, statusMessage: 'Redirect URI not registered for this client' })
  if (r.data.resource.replace(/\/+$/, '') !== mcpResource()) throw createError({ statusCode: 400, statusMessage: `This sign-in is for ${r.data.resource}, not ${mcpResource()}` })
  return { req: r.data, client }
}

/** Where the browser goes after the user decides (RFC 6749 §4.1.2 + RFC 9207 `iss`). */
export function authorizeRedirect(req: AuthorizeRequest, params: Record<string, string>) {
  const u = new URL(req.redirect_uri)
  for (const [k, v] of Object.entries({ ...params, ...(req.state !== undefined ? { state: req.state } : {}), iss: publicUrl() })) u.searchParams.set(k, v)
  return u.toString()
}

/** Same-site path to return to after login. Anything else (other hosts, `//evil`) becomes /admin. */
export function safeNext(v: unknown) {
  return typeof v === 'string' && /^\/(?![/\\])/.test(v) && v.length <= 4000 ? v : '/admin'
}
