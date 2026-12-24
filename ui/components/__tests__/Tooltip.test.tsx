/**
 * @vitest-environment jsdom
 */
import { fireEvent, render, screen, act } from '@testing-library/react'
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { GlobalButtonTooltips, Tooltip } from '../Tooltip'

describe('Tooltip', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    // Default window dimensions
    window.innerWidth = 1024
    window.innerHeight = 768
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('renders trigger element normally and shows tooltip on hover after delay', () => {
    render(
      <Tooltip content="Helpful tooltip" delay={100}>
        <button type="button">Action</button>
      </Tooltip>,
    )

    const btn = screen.getByRole('button', { name: 'Action' })
    expect(btn).toBeInTheDocument()
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()

    fireEvent.mouseEnter(btn)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(100)
    })

    const tooltip = screen.getByRole('tooltip')
    expect(tooltip).toBeInTheDocument()
    expect(tooltip).toHaveTextContent('Helpful tooltip')

    fireEvent.mouseLeave(btn)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('shows tooltip on focus and hides on blur', () => {
    render(
      <Tooltip content="Focus tooltip" delay={50}>
        <button type="button">Focusable</button>
      </Tooltip>,
    )

    const btn = screen.getByRole('button', { name: 'Focusable' })
    fireEvent.focus(btn)

    act(() => {
      vi.advanceTimersByTime(50)
    })

    expect(screen.getByRole('tooltip')).toHaveTextContent('Focus tooltip')

    fireEvent.blur(btn)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('closes on click or escape key', () => {
    render(
      <Tooltip content="Dismissible" delay={0}>
        <button type="button">Click me</button>
      </Tooltip>,
    )

    const btn = screen.getByRole('button', { name: 'Click me' })
    fireEvent.mouseEnter(btn)
    expect(screen.getByRole('tooltip')).toBeInTheDocument()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()

    fireEvent.mouseEnter(btn)
    expect(screen.getByRole('tooltip')).toBeInTheDocument()

    fireEvent.click(btn)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('flips placement from bottom to top when near viewport bottom', () => {
    render(
      <Tooltip content="Bottom collision" delay={0} placement="bottom">
        <button type="button">Bottom Button</button>
      </Tooltip>,
    )

    const btn = screen.getByRole('button', { name: 'Bottom Button' })

    // Simulate button placed near bottom edge of screen (y = 750 in 768px height)
    vi.spyOn(btn, 'getBoundingClientRect').mockReturnValue({
      top: 740,
      bottom: 760,
      left: 100,
      right: 150,
      width: 50,
      height: 20,
      x: 100,
      y: 740,
      toJSON: () => {},
    })

    fireEvent.mouseEnter(btn)
    const tooltip = screen.getByRole('tooltip')
    expect(tooltip).toBeInTheDocument()
    // Flipped above the anchor: a failed flip would clamp the tooltip to the bottom edge
    // (top ≥ 740); a successful one positions it above the button's top.
    expect(Number.parseFloat(tooltip.style.top)).toBeLessThan(740)
  })

  it('does not render tooltip portal when content is empty or null', () => {
    render(
      <Tooltip content={null}>
        <button type="button">No tooltip</button>
      </Tooltip>,
    )

    const btn = screen.getByRole('button', { name: 'No tooltip' })
    fireEvent.mouseEnter(btn)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('renders retro keycaps when shortcut is embedded in content', () => {
    render(
      <Tooltip content="New Terminal (Ctrl+N)" delay={0}>
        <button type="button">New Tab</button>
      </Tooltip>,
    )

    const btn = screen.getByRole('button', { name: 'New Tab' })
    fireEvent.mouseEnter(btn)
    const tooltip = screen.getByRole('tooltip')
    expect(tooltip).toBeInTheDocument()
    expect(tooltip).toHaveTextContent('New Terminal')
    expect(tooltip).toHaveTextContent('Ctrl')
    expect(tooltip).toHaveTextContent('N')
    expect(screen.getByTestId('keycap-combo')).toBeInTheDocument()
  })

  it('renders retro keycaps when shortcut is passed explicitly', () => {
    render(
      <Tooltip content="Split 2" shortcut="Ctrl+2" delay={0}>
        <button type="button">Split</button>
      </Tooltip>,
    )

    const btn = screen.getByRole('button', { name: 'Split' })
    fireEvent.mouseEnter(btn)
    const tooltip = screen.getByRole('tooltip')
    expect(tooltip).toBeInTheDocument()
    expect(tooltip).toHaveTextContent('Split 2')
    expect(tooltip).toHaveTextContent('-')
    expect(tooltip).toHaveTextContent('Ctrl')
    expect(tooltip).toHaveTextContent('2')
  })
  it('provides a themed fallback tooltip and removes native button titles', () => {
    render(
      <>
        <GlobalButtonTooltips />
        <button type="button" title="Native browser help">Fallback action</button>
      </>,
    )

    const button = screen.getByRole('button', { name: 'Fallback action' })
    expect(button).not.toHaveAttribute('title')
    fireEvent.mouseOver(button)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Native browser help')
    fireEvent.mouseOut(button)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('keeps the title out of data-tooltip, which would make the IDE tooltip host show a second tooltip', () => {
    render(
      <>
        <GlobalButtonTooltips />
        <button type="button" title="Native browser help">Fallback action</button>
      </>,
    )

    const button = screen.getByRole('button', { name: 'Fallback action' })
    expect(button).not.toHaveAttribute('data-tooltip')
  })

  // A menu focuses its first item before it is placed: a tooltip then repeats its label, stray.
  it('gives no tooltip to a menu item, which says what it is', () => {
    render(
      <>
        <GlobalButtonTooltips />
        <button type="button" role="menuitem"><span data-tooltip="Move up">Move up</span></button>
        <button type="button" role="menuitemcheckbox">Wrap</button>
      </>,
    )

    for (const item of [screen.getByRole('menuitem'), screen.getByRole('menuitemcheckbox')]) {
      fireEvent.focusIn(item)
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    }
  })

  it('leaves a button that the IDE tooltip host already covers alone', () => {
    render(
      <>
        <GlobalButtonTooltips />
        <button type="button" aria-label="Run" data-tooltip="Run" title="Run">Run</button>
        <button type="button" aria-label="Wrapped"><span data-tooltip="Wrapped help">icon</span></button>
      </>,
    )

    const run = screen.getByRole('button', { name: 'Run' })
    expect(run).not.toHaveAttribute('title')
    fireEvent.mouseOver(run)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    fireEvent.mouseOver(screen.getByText('icon'))
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('shows only the innermost of nested tooltips', () => {
    render(
      <>
        <GlobalButtonTooltips />
        <Tooltip content="Row hint">
          <div>
            <button type="button"><Tooltip content="Full session name"><span>name</span></Tooltip></button>
            <button type="button" aria-label="Close">x</button>
          </div>
        </Tooltip>
      </>,
    )
    const shown = () => screen.queryAllByRole('tooltip').map((tip) => tip.textContent)
    fireEvent.mouseOver(screen.getByText('name'))
    act(() => vi.advanceTimersByTime(200))
    expect(shown()).toEqual(['Full session name'])
    fireEvent.mouseOut(screen.getByText('name'), { relatedTarget: screen.getByLabelText('Close') })
    fireEvent.mouseOver(screen.getByLabelText('Close'), { relatedTarget: screen.getByText('name') })
    act(() => vi.advanceTimersByTime(200))
    expect(shown()).toEqual(['Close'])
  })

  it('says why a disabled button is disabled, without its own label on top', () => {
    render(
      <>
        <GlobalButtonTooltips />
        <Tooltip content="Fix the prompt first"><span><button type="button" disabled>Apply</button></span></Tooltip>
      </>,
    )
    fireEvent.mouseOver(screen.getByText('Apply'))
    act(() => vi.advanceTimersByTime(200))
    expect(screen.getAllByRole('tooltip').map((tip) => tip.textContent)).toEqual(['Fix the prompt first'])
  })

  it('stays closed while a field inside the trigger has focus', () => {
    render(<Tooltip content="Hint"><label>Delay<input aria-label="Delay" /></label></Tooltip>)
    fireEvent.focus(screen.getByLabelText('Delay'))
    act(() => vi.advanceTimersByTime(200))
    expect(screen.queryByRole('tooltip')).toBeNull()
  })
})
