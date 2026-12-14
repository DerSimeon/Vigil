/** Branding from env (NUXT_PUBLIC_BRAND_*). Anything invalid is dropped with a warning, never rendered. */
export interface Brand {
  name: string
  colors: { primary?: string, background?: string, text?: string }
  colorMode: 'light' | 'dark' | 'system'
  links: { label: string, url: string }[]
}

export interface BrandEnv {
  name?: string
  colorPrimary?: string
  colorBackground?: string
  colorText?: string
  colorMode?: string
  links?: string
}

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i
const MODES = ['light', 'dark', 'system'] as const

export function parseBrand(raw: BrandEnv): { brand: Brand, warnings: string[] } {
  const warnings: string[] = []
  const colors: Brand['colors'] = {}
  for (const key of ['primary', 'background', 'text'] as const) {
    const v = raw[`color${key[0]!.toUpperCase()}${key.slice(1)}` as 'colorPrimary']?.trim()
    if (!v) continue
    if (HEX.test(v)) colors[key] = v
    else warnings.push(`Brand colour ${key} "${v}" ignored: use #rgb or #rrggbb`)
  }

  const mode = raw.colorMode?.trim().toLowerCase()
  const colorMode = (MODES as readonly string[]).includes(mode ?? '') ? mode as Brand['colorMode'] : 'system'

  const links: Brand['links'] = []
  for (const part of (raw.links ?? '').split(',').map(s => s.trim()).filter(Boolean)) {
    const [label, url] = part.split('|').map(s => s?.trim())
    let ok = false
    try {
      ok = !!label && label.length <= 40 && new URL(url ?? '').protocol === 'https:'
    } catch {}
    if (ok && links.length < 6) links.push({ label: label!, url: url! })
    else warnings.push(`Brand link "${part}" ignored: use Label|https://…, at most 6`)
  }

  return { brand: { name: raw.name?.trim() || 'Vigil', colors, colorMode, links }, warnings }
}

/** Files served from the branding folder, with their content types. Nothing else is ever read. */
export const BRANDING_FILES: Record<string, string> = {
  'logo.svg': 'image/svg+xml',
  'logo.png': 'image/png',
  'favicon.svg': 'image/svg+xml',
  'favicon.png': 'image/png',
  'favicon.ico': 'image/x-icon',
  'custom.css': 'text/css',
}

export function brandingFile(name: string) {
  return Object.hasOwn(BRANDING_FILES, name) ? BRANDING_FILES[name]! : null
}

/**
 * Nuxt UI CSS variables for the brand, in light and dark alike (a brand is one look). `html:` beats Nuxt UI's own
 * `:root` / `.dark` rules. Status colours (success/warning/error/info) are never touched. Shades between background
 * and text are derived only when both are set.
 */
export function brandCss(c: Brand['colors']) {
  const v: Record<string, string> = {}
  if (c.primary) v['--ui-primary'] = c.primary
  if (c.background) v['--ui-bg'] = c.background
  if (c.text) Object.assign(v, { '--ui-text': c.text, '--ui-text-highlighted': c.text })
  if (c.background && c.text) {
    const mix = (a: string, pct: number, b: string) => `color-mix(in oklab,${a} ${pct}%,${b})`
    const B = c.background, T = c.text
    Object.assign(v, {
      '--ui-bg-muted': mix(B, 94, T), '--ui-bg-elevated': mix(B, 90, T), '--ui-bg-accented': mix(B, 82, T), '--ui-bg-inverted': T,
      '--ui-border': mix(B, 80, T), '--ui-border-muted': mix(B, 88, T), '--ui-border-accented': mix(B, 68, T), '--ui-border-inverted': T,
      '--ui-text-toned': mix(T, 88, B), '--ui-text-muted': mix(T, 74, B), '--ui-text-dimmed': mix(T, 60, B), '--ui-text-inverted': B,
    })
  }
  if (c.primary) v['--chart-1'] = c.primary
  const body = (o: Record<string, string>) => Object.entries(o).map(([k, x]) => `${k}:${x}`).join(';')
  // Primary alone keeps both palettes: in light mode it is darkened, so links and buttons stay readable on white.
  if (c.primary && !c.background) {
    const { '--ui-primary': p, '--chart-1': _, ...rest } = v
    const dark = `color-mix(in oklab,${p} 62%,#000)`
    const both = body(rest)
    return `html:root{--ui-primary:${dark};--chart-1:${dark}}html.dark{--ui-primary:${p};--chart-1:${p}}${both ? `html:root,html.dark{${both}}` : ''}`
  }
  return Object.keys(v).length ? `html:root,html.dark{${body(v)}}` : ''
}
