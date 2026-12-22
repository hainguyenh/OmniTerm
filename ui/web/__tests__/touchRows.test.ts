import { afterEach, describe, expect, it } from 'vitest'

import { useIconRowHeight } from '../../ide/ui/iconAppearance'
import { TOUCH_ROW_HEIGHT, installTouchRows } from '../touchRows'

afterEach(() => useIconRowHeight.setState(null, true))

describe('installTouchRows', () => {
  it('keeps tree rows finger sized when an icon theme asks for less', () => {
    const dispose = installTouchRows()
    expect(useIconRowHeight.getState()).toBe(TOUCH_ROW_HEIGHT)
    useIconRowHeight.setState(20, true)
    expect(useIconRowHeight.getState()).toBe(TOUCH_ROW_HEIGHT)
    useIconRowHeight.setState(null, true)
    expect(useIconRowHeight.getState()).toBe(TOUCH_ROW_HEIGHT)
    dispose()
    useIconRowHeight.setState(20, true)
    expect(useIconRowHeight.getState()).toBe(20)
  })

  it('leaves a taller themed row alone', () => {
    useIconRowHeight.setState(48, true)
    installTouchRows()()
    expect(useIconRowHeight.getState()).toBe(48)
  })
})
