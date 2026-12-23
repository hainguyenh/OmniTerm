import { afterEach, describe, expect, it } from 'vitest'

import { usePreviewModeStore } from '../../workbench/previews/previewKinds'
import { applyNarrowDefaults } from '../narrowDefaults'

afterEach(() => usePreviewModeStore.setState({ modes: {}, fallback: 'split' }))

describe('applyNarrowDefaults', () => {
  it.each([390, 820])('opens a previewable file as source at %ipx', (width) => {
    applyNarrowDefaults(width)
    expect(usePreviewModeStore.getState().fallback).toBe('code')
  })

  it('keeps the split view on a desktop', () => {
    applyNarrowDefaults(1440)
    expect(usePreviewModeStore.getState().fallback).toBe('split')
  })
})
