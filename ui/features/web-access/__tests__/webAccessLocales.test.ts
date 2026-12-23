import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

const ui = path.resolve(__dirname, '../../..')
const SOURCES = ['features/web-access', 'workbench/web-access'].flatMap((folder) =>
  readdirSync(path.join(ui, folder))
    .filter((name) => /\.tsx?$/.test(name))
    .map((name) => path.join(ui, folder, name)),
).concat(path.join(ui, 'workbench/plugins/OmniTermPluginDetails.tsx'))

/** Catalog keys match on their literal parts, whatever a placeholder is called. */
const shape = (text: string) => text.replace(/\$?\{[^}]*\}/g, '{}')

/** Every string the Web Access sources pass to `tx`, as a call or as a template tag. */
const used = SOURCES.flatMap((file) =>
  [...readFileSync(file, 'utf8').matchAll(/\btx(?:\('((?:[^'\\]|\\.)*)'\)|`([^`]*)`)/g)].map((match) => shape(match[1] ?? match[2]!)),
)

describe('Web Access translations', () => {
  it('finds the interface strings', () => {
    expect(used.length).toBeGreaterThan(30)
  })

  it.each(['en', 'es', 'fr', 'ko', 'pl', 'pt', 'vi', 'zh'])('has every string in %s', (locale) => {
    const file = path.join(ui, `ide/platform/locales/text/${locale}.json`)
    const catalog = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>
    const known = new Set(Object.keys(catalog).map(shape))
    expect([...new Set(used)].filter((text) => !known.has(text))).toEqual([])
  })
})
