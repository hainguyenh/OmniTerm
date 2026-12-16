// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'

import { TranscriptMessages } from '../TranscriptMessages'

afterEach(cleanup)

it('keeps CLI turns, times and tool results visible without executing markup', () => {
  render(<TranscriptMessages text={'## User — 10:00\n\nReview\n\n## Claude\n\n[tool result] passed\n\n<img src="local">'} />)
  expect(screen.getAllByRole('article')).toHaveLength(2)
  expect(screen.getByText('10:00')).toBeTruthy()
  expect(screen.getByText('[tool result] passed').tagName).toBe('PRE')
  expect(screen.queryByRole('img')).toBeNull()
})
