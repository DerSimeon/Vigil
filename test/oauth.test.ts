import { createHash, randomBytes } from 'node:crypto'
import { beforeAll, expect, test } from 'bun:test'

process.env.NUXT_ENCRYPTION_KEY = randomBytes(32).toString('base64')
let o: typeof import('../server/utils/oauth')
let c: typeof import('../server/utils/crypto')
beforeAll(async () => {
  o = await import('../server/utils/oauth')
  c = await import('../server/utils/crypto')
})

test('PKCE S256 accepts the right verifier only', () => {
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  expect(o.pkceOk(verifier, challenge)).toBe(true)
  expect(o.pkceOk(`${verifier}x`, challenge)).toBe(false)
  expect(o.pkceOk('short', challenge)).toBe(false)
})

test('client ids round-trip and reject tampering', () => {
  const id = o.encodeClientId({ name: 'Claude', redirectUris: ['https://claude.ai/cb'] })
  expect(o.decodeClientId(id)).toEqual({ name: 'Claude', redirectUris: ['https://claude.ai/cb'] })
  const [body, mac] = id.slice(4).split('.')
  const forged = Buffer.from(JSON.stringify({ n: 'Claude', r: ['https://evil.example/cb'] })).toString('base64url')
  expect(o.decodeClientId(`mcp_${forged}.${mac}`)).toBeNull()
  expect(o.decodeClientId(`mcp_${body}.${mac}x`)).toBeNull()
})

test('redirect URIs: https anywhere, http only to loopback (any port)', () => {
  expect(o.validRedirectUri('https://claude.ai/api/mcp/auth_callback')).toBe(true)
  expect(o.validRedirectUri('http://localhost:5555/callback')).toBe(true)
  expect(o.validRedirectUri('http://evil.example/cb')).toBe(false)
  expect(o.validRedirectUri('https://x.example/cb#frag')).toBe(false)
  expect(o.redirectAllowed(['http://127.0.0.1:1/cb'], 'http://127.0.0.1:4242/cb')).toBe(true)
  expect(o.redirectAllowed(['http://127.0.0.1:1/cb'], 'http://127.0.0.1:4242/other')).toBe(false)
  expect(o.redirectAllowed(['https://a.example/cb'], 'https://a.example/cb2')).toBe(false)
})

test('codes are single use', () => {
  const code = o.issueCode({ clientId: 'c', clientName: 'n', redirectUri: 'https://a/cb', challenge: 'x', userId: 'u', days: 1 })
  expect(o.takeCode(code)?.userId).toBe('u')
  expect(o.takeCode(code)).toBeNull()
})

test('safeNext keeps same-site paths only', () => {
  expect(o.safeNext('/oauth/authorize?x=1')).toBe('/oauth/authorize?x=1')
  expect(o.safeNext('//evil.example')).toBe('/admin')
  expect(o.safeNext('/\\evil.example')).toBe('/admin')
  expect(o.safeNext('https://evil.example')).toBe('/admin')
  expect(o.safeNext(undefined)).toBe('/admin')
})

test('seal/unseal round-trips and detects tampering', () => {
  const s = c.seal('https://discord.com/api/webhooks/1/abc')
  expect(c.unseal(s)).toBe('https://discord.com/api/webhooks/1/abc')
  const bad = s.slice(0, -4) + (s.endsWith('AAAA') ? 'BBBB' : 'AAAA')
  expect(() => c.unseal(bad)).toThrow()
})
