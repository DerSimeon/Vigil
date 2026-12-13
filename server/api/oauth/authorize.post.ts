import * as z from 'zod'

const body = z.object({
  request: z.record(z.string(), z.string()),
  approve: z.boolean(),
  days: z.number().int().refine(d => (GRANT_DAYS as readonly number[]).includes(d)).default(30),
})

/** The user's decision on the consent page. Returns the URL to send the browser to (code or access_denied). */
export default defineEventHandler(async (event) => {
  // Session cookie is SameSite=Lax; also refuse cross-origin posts outright.
  const origin = getHeader(event, 'origin')
  if (origin && origin !== getRequestURL(event).origin) throw createError({ statusCode: 403, statusMessage: 'Cross-origin request' })
  const { user } = await requireUserSession(event)
  const b = await readValidatedBody(event, body.parse)
  const { req, client } = checkAuthorizeRequest(b.request)
  if (!b.approve) return { redirect: authorizeRedirect(req, { error: 'access_denied' }) }
  const code = issueCode({ clientId: req.client_id, clientName: client.name, redirectUri: req.redirect_uri, challenge: req.code_challenge, userId: user.id, days: b.days })
  return { redirect: authorizeRedirect(req, { code }) }
})
