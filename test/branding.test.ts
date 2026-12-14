import { expect, test } from 'bun:test'
import { brandCss, brandingFile, parseBrand } from '../shared/branding'

test('parseBrand: defaults', () => {
  expect(parseBrand({})).toEqual({ brand: { name: 'Vigil', colors: {}, colorMode: 'system', links: [] }, warnings: [] })
})

test('parseBrand: Acme values', () => {
  const { brand, warnings } = parseBrand({ name: 'Acme', colorPrimary: '#D6B25E', colorBackground: '#1B3A5C', colorText: '#F5F2EA', colorMode: 'dark' })
  expect(brand).toEqual({ name: 'Acme', colors: { primary: '#D6B25E', background: '#1B3A5C', text: '#F5F2EA' }, colorMode: 'dark', links: [] })
  expect(warnings).toEqual([])
})

test('parseBrand: bad colours dropped with warnings', () => {
  const { brand, warnings } = parseBrand({ colorPrimary: '#D6B25E', colorBackground: 'navy', colorText: '#12345' })
  expect(brand.colors).toEqual({ primary: '#D6B25E' })
  expect(warnings).toHaveLength(2)
})

test('parseBrand: links https only', () => {
  const { brand, warnings } = parseBrand({ links: 'Website|https://example.com, Bad|javascript:alert(1),Http|http://x.de' })
  expect(brand.links).toEqual([{ label: 'Website', url: 'https://example.com' }])
  expect(warnings).toHaveLength(2)
})

test('parseBrand: colour mode', () => {
  expect(parseBrand({ colorMode: 'DARK' }).brand.colorMode).toBe('dark')
  expect(parseBrand({ colorMode: 'blue' }).brand.colorMode).toBe('system')
})

test('brandingFile allowlist', () => {
  expect(brandingFile('logo.svg')).toBe('image/svg+xml')
  expect(brandingFile('custom.css')).toBe('text/css')
  for (const bad of ['../.env', 'logo.exe', 'LOGO.SVG', '', 'constructor', '__proto__']) expect(brandingFile(bad)).toBeNull()
})

test('brandCss: nothing set, no CSS', () => {
  expect(brandCss({})).toBe('')
})

test('brandCss: both modes, status colours untouched, shades only with background and text', () => {
  const css = brandCss({ primary: '#D6B25E', background: '#1B3A5C', text: '#F5F2EA' })
  expect(css.startsWith('html:root,html.dark{')).toBe(true)
  expect(css).toContain('--ui-primary:#D6B25E')
  expect(css).toContain('--ui-bg:#1B3A5C')
  expect(css).toContain('--ui-text-muted:color-mix(')
  for (const s of ['--ui-success', '--ui-warning', '--ui-error', '--ui-info']) expect(css).not.toContain(s)
  expect(brandCss({ background: '#1B3A5C' })).not.toContain('color-mix')
})

test('brandCss: primary alone keeps light and dark, darker in light', () => {
  const css = brandCss({ primary: '#D6B25E' })
  expect(css).toContain('html:root{--ui-primary:color-mix(in oklab,#D6B25E 62%,#000)')
  expect(css).toContain('html.dark{--ui-primary:#D6B25E;--chart-1:#D6B25E}')
  expect(css).not.toContain('--ui-bg')
})
