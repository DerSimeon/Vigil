import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { brandingFile } from '../../../shared/branding'

/** Serves only the allowlisted files of the branding folder (no paths, no other names). */
export default defineEventHandler(async (event) => {
  const name = getRouterParam(event, 'file') ?? ''
  const type = brandingFile(name)
  const body = type && await readFile(join(brandingDir(), name)).catch(() => null)
  if (!body) throw createError({ statusCode: 404, statusMessage: 'Not found' })
  setResponseHeaders(event, { 'content-type': type, 'cache-control': 'public, max-age=300', 'x-content-type-options': 'nosniff' })
  // An SVG opened directly must not run scripts.
  if (type === 'image/svg+xml') setResponseHeader(event, 'content-security-policy', "default-src 'none'; style-src 'unsafe-inline'")
  return body
})
