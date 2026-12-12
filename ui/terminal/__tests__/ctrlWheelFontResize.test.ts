/**
 * @vitest-environment jsdom
 */
import type { Terminal } from '@xterm/xterm'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createCtrlWheelFontResizer, isTerminalPaneFocused } from '../ctrlWheelFontResize'

function setup(fontSize = 14, isFocused = () => true) {
  const term = { options: { fontSize } } as unknown as Terminal
  const refit = vi.fn()
  const onFontSizeChange = vi.fn()
  const handle = createCtrlWheelFontResizer(term, refit, onFontSizeChange, isFocused)
  return { term, refit, onFontSizeChange, handle }
}

function wheel(init: WheelEventInit, timeStamp = 0): WheelEvent {
  const event = new WheelEvent('wheel', { cancelable: true, ...init })
  Object.defineProperty(event, 'timeStamp', { value: timeStamp })
  vi.spyOn(event, 'stopPropagation')
  return event
}

describe('createCtrlWheelFontResizer', () => {
  it('grows on wheel up and shrinks on wheel down, one step per notch, reporting the size', () => {
    const { term, refit, onFontSizeChange, handle } = setup()
    handle(wheel({ ctrlKey: true, deltaY: -100 }))
    expect(term.options.fontSize).toBe(15)
    expect(onFontSizeChange).toHaveBeenLastCalledWith(15)
    handle(wheel({ ctrlKey: true, deltaY: 100 }))
    handle(wheel({ ctrlKey: true, deltaY: 100 }))
    expect(term.options.fontSize).toBe(13)
    expect(onFontSizeChange).toHaveBeenLastCalledWith(13)
    expect(refit).toHaveBeenCalledTimes(3)
  })

  it('also reacts to Meta+wheel and prevents the page zoom and the app zoom', () => {
    const { handle } = setup()
    const event = wheel({ metaKey: true, deltaY: -100 })
    handle(event)
    expect(event.defaultPrevented).toBe(true)
    expect(event.stopPropagation).toHaveBeenCalled()
  })

  it('ignores a wheel without Ctrl so the scrollback scrolls as before', () => {
    const { term, onFontSizeChange, handle } = setup()
    const event = wheel({ deltaY: -100 })
    handle(event)
    expect(event.defaultPrevented).toBe(false)
    expect(event.stopPropagation).not.toHaveBeenCalled()
    expect(term.options.fontSize).toBe(14)
    expect(onFontSizeChange).not.toHaveBeenCalled()
  })

  it('clamps to the 8-48 range without reporting a no-op', () => {
    const top = setup(48)
    top.handle(wheel({ ctrlKey: true, deltaY: -100 }))
    expect(top.term.options.fontSize).toBe(48)
    expect(top.onFontSizeChange).not.toHaveBeenCalled()
    const bottom = setup(8)
    bottom.handle(wheel({ ctrlKey: true, deltaY: 100 }))
    expect(bottom.term.options.fontSize).toBe(8)
    expect(bottom.onFontSizeChange).not.toHaveBeenCalled()
    const near = setup(47)
    near.handle(wheel({ ctrlKey: true, deltaY: -300 }))
    expect(near.term.options.fontSize).toBe(48)
  })

  it('accumulates small trackpad deltas into whole steps', () => {
    const { term, onFontSizeChange, handle } = setup()
    for (let i = 0; i < 9; i += 1) handle(wheel({ ctrlKey: true, deltaY: -10 }, i * 16))
    expect(onFontSizeChange).not.toHaveBeenCalled()
    handle(wheel({ ctrlKey: true, deltaY: -10 }, 9 * 16))
    expect(term.options.fontSize).toBe(15)
    expect(onFontSizeChange).toHaveBeenCalledTimes(1)
  })

  it('drops a partial notch on a change of direction or after a pause', () => {
    const { term, handle } = setup()
    handle(wheel({ ctrlKey: true, deltaY: -60 }, 0))
    handle(wheel({ ctrlKey: true, deltaY: 60 }, 10))
    expect(term.options.fontSize).toBe(14)
    handle(wheel({ ctrlKey: true, deltaY: -60 }, 20))
    handle(wheel({ ctrlKey: true, deltaY: -60 }, 2000))
    expect(term.options.fontSize).toBe(14)
  })

  it('measures line and page wheel modes in pixels, and ignores a horizontal wheel', () => {
    const { term, handle } = setup()
    handle(wheel({ ctrlKey: true, deltaY: -3, deltaMode: 1 }))
    expect(term.options.fontSize).toBe(15)
    handle(wheel({ ctrlKey: true, deltaY: 1, deltaMode: 2 }, 1000))
    expect(term.options.fontSize).toBeLessThan(15)
    const before = term.options.fontSize
    handle(wheel({ ctrlKey: true, deltaY: 0, deltaX: 100 }, 2000))
    expect(term.options.fontSize).toBe(before)
  })

  it('consumes the wheel but changes nothing when the pane is not focused', () => {
    const { term, refit, onFontSizeChange, handle } = setup(14, () => false)
    const event = wheel({ ctrlKey: true, deltaY: -100 })
    handle(event)
    expect(event.defaultPrevented).toBe(true)
    expect(event.stopPropagation).toHaveBeenCalled()
    expect(term.options.fontSize).toBe(14)
    expect(refit).not.toHaveBeenCalled()
    expect(onFontSizeChange).not.toHaveBeenCalled()
  })
})

describe('isTerminalPaneFocused', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  function mount() {
    document.body.innerHTML = `
      <section data-pane-id="a"><button id="a-tab"></button><div id="a-term"><textarea id="a-input"></textarea></div></section>
      <section data-pane-id="b"><div id="b-term"><textarea id="b-input"></textarea></div></section>
      <div id="dock"><textarea id="dock-input"></textarea></div>
      <button id="outside"></button>`
    return (id: string) => document.getElementById(id) as HTMLElement
  }

  it('is true while focus is anywhere in the terminal\'s own pane, false for another pane', () => {
    const get = mount()
    get('a-input').focus()
    expect(isTerminalPaneFocused(get('a-term'))).toBe(true)
    expect(isTerminalPaneFocused(get('b-term'))).toBe(false)
    get('a-tab').focus()
    expect(isTerminalPaneFocused(get('a-term'))).toBe(true)
    get('b-input').focus()
    expect(isTerminalPaneFocused(get('a-term'))).toBe(false)
    expect(isTerminalPaneFocused(get('b-term'))).toBe(true)
  })

  it('treats a terminal outside any pane as its own scope', () => {
    const get = mount()
    get('dock-input').focus()
    expect(isTerminalPaneFocused(get('dock'))).toBe(true)
    get('outside').focus()
    expect(isTerminalPaneFocused(get('dock'))).toBe(false)
  })
})
