import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

const css = readFileSync(resolve(process.cwd(), 'ui/web/web.css'), 'utf-8').replace(/\s+/g, ' ')

describe('web.css', () => {
  it('keeps the project tree from scrolling sideways', () => {
    expect(css).toContain('.web-files [data-content-width] { display: none; }')
    expect(css).toContain(".web-files [role='treeitem'] { width: 100%; overflow: hidden; }")
  })

  it('starts a file below the buttons over its corner, except at a desktop width', () => {
    // A tablet leaves the room only while there is a button there: Split Right is on the tab strip.
    const content =
      "[data-layout='phone'] [data-editor-host] .cm-content, " +
      "[data-layout='tablet'] [role='tabpanel']:has([aria-label='Editor actions'] button) [data-editor-host] .cm-content"
    expect(css).toContain(`${content} { padding-top: 32px; }`)
    expect(css.slice(css.indexOf('@media (pointer: coarse)'))).toContain(`${content} { padding-top: 48px; }`)
  })

  it('keeps the shape of a switch and makes its label the touch target', () => {
    const touch = css.slice(css.indexOf('@media (pointer: coarse)'))
    expect(touch).toContain(":root button[role='switch'] { min-width: 0; min-height: 0; }")
    expect(touch).toContain(":root label:has(button[role='switch']) { min-width: 42px; min-height: 40px; }")
    expect(touch).toContain(':root { --h-field: 40px !important; }')
  })

  it('paints the prompt at the size its field is raised to', () => {
    const composer = readFileSync(
      resolve(process.cwd(), 'ui/ide/features/agents/Composer.module.css'),
      'utf-8',
    ).replace(/\s+/g, ' ')
    expect(composer).toContain(
      '@media (pointer: coarse) { :global([data-layout]) .underlay { font-size: 16px; } }',
    )
  })

  it('gives form fields and checkbox labels a touch sized target', () => {
    expect(css).toContain(":root input:not([type='checkbox'], [type='radio']), :root select { min-height: 40px; }")
    expect(css).toContain(
      ":root label:has(input[type='checkbox'], input[type='radio']) { justify-content: center; min-width: 40px; min-height: 40px; }",
    )
  })
})
