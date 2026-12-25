import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

const colour = (file: string, name: string) =>
  new RegExp(`\\.${name}\\s*\\{\\s*color: ([^;]+);`).exec(
    readFileSync(resolve(process.cwd(), 'ui/ide/features/agents', file), 'utf-8'),
  )?.[1]

describe('rewind list colours', () => {
  // Some themes paint a deleted file grey: removed lines are red here as in the conversation.
  it('colours the line counts as the conversation does', () => {
    for (const name of ['added', 'removed']) {
      expect(colour('RewindList.module.css', name)).toBe(colour('Session.module.css', name))
    }
  })
})
