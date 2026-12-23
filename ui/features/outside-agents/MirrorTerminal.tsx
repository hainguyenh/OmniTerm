import { useEffect, useRef } from 'react'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'

import { MIN_CONTRAST_RATIO, readTerminalTheme } from '../../ide/features/terminal/theme'
import { fontFor } from '../../ide/features/terminal/session'
import { workflowSettings } from '../../ide/platform/workflowSettings'
import { useUnifiedTheme } from '../../platform/theme/unifiedTheme'

import { fitFontSize } from './fitFontSize'
import type { MirrorFrame } from './outsideAgentsAPI'
import styles from './OutsideAgents.module.css'

export interface MirrorTerminalHandle {
  show(frame: MirrorFrame): void
  focus(): void
}

/**
 * The agent's terminal as it is: its number of columns and rows belongs to the window it runs in, so
 * the text is scaled to fit instead of the terminal being resized.
 */
export function MirrorTerminal({ onReady, onData }: {
  onReady: (terminal: MirrorTerminalHandle | null) => void
  onData: (data: string) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const send = useRef(onData)
  const terminal = useRef<Terminal | null>(null)
  useEffect(() => {
    send.current = onData
  })
  const theme = useUnifiedTheme((state) => state.appTheme)
  const mode = useUnifiedTheme((state) => state.mode)
  useEffect(() => {
    if (terminal.current) terminal.current.options.theme = readTerminalTheme()
  }, [theme, mode])

  useEffect(() => {
    const element = host.current
    if (!element) return
    const font = fontFor(workflowSettings().terminal)
    const term = new Terminal({
      fontFamily: font.family,
      fontSize: font.size,
      lineHeight: font.lineHeight,
      cursorInactiveStyle: 'outline',
      scrollback: 0,
      minimumContrastRatio: MIN_CONTRAST_RATIO,
      drawBoldTextInBrightColors: false,
      theme: readTerminalTheme(),
    })
    terminal.current = term
    term.open(element)
    const input = term.onData((data) => send.current(data))
    const fit = () => {
      const screen = element.querySelector<HTMLElement>('.xterm-screen')
      if (!screen || !element.clientWidth) return
      const size = fitFontSize(term.options.fontSize ?? font.size, font.size, screen, element)
      if (size !== term.options.fontSize) term.options.fontSize = size
    }
    const observer = new ResizeObserver(fit)
    observer.observe(element)
    onReady({
      show: (frame) => {
        if (frame.kind === 'data') term.write(frame.data)
        if (frame.kind === 'size') {
          term.resize(frame.cols, frame.rows)
          term.reset()
          requestAnimationFrame(fit)
        }
      },
      focus: () => term.focus(),
    })
    return () => {
      onReady(null)
      observer.disconnect()
      input.dispose()
      term.dispose()
      terminal.current = null
    }
    // The terminal lives as long as the tab; `onReady` is stable.
  }, [onReady])

  return <div ref={host} className={styles.terminal} />
}
