import { describe, expect, it } from 'vitest'

import { inputChunks, MAX_INPUT_BYTES } from '../inputChunks'

const bytes = (text: string) => new TextEncoder().encode(text).length

describe('inputChunks', () => {
  it('leaves what was typed as it is', () => {
    expect(inputChunks('ls\r')).toEqual(['ls\r'])
    expect(inputChunks('')).toEqual([''])
  })

  it('splits a large paste in order, within the limit and between characters', () => {
    const paste = 'aé€😀'.repeat(120_000)
    const chunks = inputChunks(paste)
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.join('')).toBe(paste)
    for (const chunk of chunks) {
      expect(bytes(chunk)).toBeLessThanOrEqual(MAX_INPUT_BYTES)
      // A split surrogate pair would not survive the round trip.
      expect(new TextDecoder().decode(new TextEncoder().encode(chunk))).toBe(chunk)
    }
  })
})
