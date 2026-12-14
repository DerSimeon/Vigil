import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanTranslations, interpolate, LANG_CODE, pickLang, translated } from '../shared/i18n'

const dir = join(import.meta.dir, '..', 'i18n')
const files = readdirSync(dir).filter(f => f.endsWith('.json'))
const load = (f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as Record<string, string>
const en = load('en.json')

test('language files: valid codes, a name each, no keys English lacks, same placeholders', () => {
  for (const f of files) {
    const code = f.replace('.json', '')
    expect(LANG_CODE.test(code)).toBe(true)
    const m = load(f)
    expect(typeof m._name).toBe('string')
    const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map(x => x[1]).sort()
    for (const [k, v] of Object.entries(m)) {
      expect(en[k], `${f}: "${k}" is not in en.json`).toBeDefined()
      expect(placeholders(v), `${f}: "${k}" placeholders`).toEqual(placeholders(en[k]!))
    }
  }
})

test('interpolate fills known placeholders and keeps unknown ones', () => {
  expect(interpolate('{name} is down for {n} min', { name: 'Proxy', n: 3 })).toBe('Proxy is down for 3 min')
  expect(interpolate('Hi {who}', {})).toBe('Hi {who}')
})

test('pickLang: saved choice, then best Accept-Language match, then English', () => {
  const langs = ['en', 'de']
  expect(pickLang(langs, 'de', 'en-US')).toBe('de')
  expect(pickLang(langs, 'fr', 'de-AT,de;q=0.9,en;q=0.8')).toBe('de')
  expect(pickLang(langs, undefined, 'fr-FR,en;q=0.5')).toBe('en')
  expect(pickLang(langs, undefined, 'fr')).toBe('en')
  expect(pickLang(langs, undefined, undefined)).toBe('en')
})

test('translated: per field, base text where a translation is missing', () => {
  const m = { name: 'Network', description: 'Connect here', group: 'Servers', translations: { de: { name: 'Netzwerk', group: 'Server' } } }
  expect(translated(m, 'de')).toEqual({ name: 'Netzwerk', description: 'Connect here', group: 'Server' })
  expect(translated(m, 'fr')).toEqual({ name: 'Network', description: 'Connect here', group: 'Servers' })
})

test('cleanTranslations: only existing languages, never the base, only text fields', () => {
  expect(cleanTranslations({ de: { name: ' Netzwerk ', extra: 'x', group: '' }, en: { name: 'X' }, xx: { name: 'Y' } }, ['en', 'de']))
    .toEqual({ de: { name: 'Netzwerk' } })
  expect(cleanTranslations({ de: { name: '' } }, ['en', 'de'])).toBeNull()
  expect(cleanTranslations('nope', ['en', 'de'])).toBeNull()
})

test('every literal t(\'key\') in the app and server exists in en.json', () => {
  const root = join(import.meta.dir, '..')
  const missing: string[] = []
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) { if (e.name !== 'generated') walk(p) } else if (/\.(vue|ts)$/.test(e.name)) {
        for (const m of readFileSync(p, 'utf8').matchAll(/\bt\('([\w.]+)'/g)) if (!(m[1]! in en)) missing.push(`${p.slice(root.length)}: ${m[1]}`)
      }
    }
  }
  walk(join(root, 'app'))
  walk(join(root, 'server'))
  expect(missing).toEqual([])
})
