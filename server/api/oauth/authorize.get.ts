/** Consent page data: who is asking, and as whom. Browser session only. */
export default defineEventHandler(async (event) => {
  const { user } = await requireUserSession(event)
  const { req, client } = checkAuthorizeRequest(getQuery(event))
  return { client: { name: client.name, host: new URL(req.redirect_uri).host }, role: user.role, days: GRANT_DAYS }
})
