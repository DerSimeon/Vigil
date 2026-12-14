import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { parseBrand, type Brand } from '../../shared/branding'

export const brandingDir = () => process.env.VIGIL_BRANDING_DIR ?? '/app/branding'

let cached: (Brand & { files: { logo?: string, favicon?: string, css?: boolean } }) | undefined

/** Brand from env plus which branding files exist. Read once per process: restart to apply changes. */
export function getBranding() {
  if (cached) return cached
  const { brand, warnings } = parseBrand(useRuntimeConfig().public.brand)
  for (const w of warnings) console.warn(`[vigil] ${w}`)
  const dir = brandingDir()
  const first = (names: string[]) => names.find(n => existsSync(join(dir, n)))
  const logo = first(['logo.svg', 'logo.png'])
  const favicon = first(['favicon.svg', 'favicon.png', 'favicon.ico'])
  cached = {
    ...brand,
    files: {
      logo: logo && `/branding/${logo}`,
      favicon: favicon && `/branding/${favicon}`,
      css: existsSync(join(dir, 'custom.css')),
    },
  }
  return cached
}
