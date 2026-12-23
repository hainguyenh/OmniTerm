/**
 * A terminal of the desktop, shown as an editor tab. It only ever attaches: closing the tab leaves
 * the session running.
 */
import { useEffect, useMemo, useState } from 'react'

import TerminalView from '../components/TerminalView'
import type { Connection } from '../domain'
import { useTx } from '../ide/platform/i18n'
import { editorService, useEditorShown, type EditorInput } from '../ide/workbench/contributions'
import { useUnifiedTheme } from '../platform/theme/unifiedTheme'
import { resolveTerminalLook } from '../terminal/terminalLook'
import { TerminalKeyBar } from './TerminalKeyBar'
import { useCoarsePointer, useLayoutSize } from './useLayoutSize'
import { useWebSettings } from './webSettings'
import { useWebState } from './webState'
import { useWebTerminals } from './webTerminals'

export function WebTerminal({ input }: { input: EditorInput }) {
  const { id, label } = input.data as { id: string; label: string }
  const tx = useTx()
  const tab = useEditorShown()
  const phone = useLayoutSize() === 'phone'
  const screen = useWebState((state) => state.screen)
  // The Work screen stays mounted behind the others; only a terminal on screen sizes its session.
  const active = tab && (phone ? screen === 'work' : screen !== 'plugins')
  const generation = useWebState((state) => state.generation)
  const coarse = useCoarsePointer()
  const [shown, setShown] = useState(active)
  if (active && !shown) setShown(true)
  const [ended, setEnded] = useState(false)
  useEffect(() => setEnded(false), [generation])
  // A terminal that left the desktop's list has ended even if no event said so.
  const gone = useWebTerminals((state) => state.loaded && !state.error && !state.sessions.some((s) => s.id === id))

  const mode = useUnifiedTheme((state) => state.mode)
  const appTheme = useUnifiedTheme((state) => state.appTheme)
  const settings = useWebSettings((state) => state.settings)
  const palette = appTheme.terminal[mode]
  const look = resolveTerminalLook(settings?.terminalLook, palette, mode === 'dark')

  const connection = useMemo<Connection>(
    () => ({ id: `web-terminal:${id}`, name: label, type: 'LOCAL', host: '', port: '', user: '' }),
    // A renamed terminal must not be rebuilt.
    [id],
  )

  return (
    <div className="web-terminal">
      <div className="web-terminal-screen">
        {shown && (
          <TerminalView
            key={generation}
            id={id}
            connection={connection}
            mode="attach"
            active={active}
            darkMode={mode === 'dark'}
            theme={look.theme}
            look={look}
            fontSize={settings?.fontSize ?? 14}
            fontFamilyMono={appTheme.ui[mode].fontFamilyMono}
            onStatus={(status) => status === 'closed' && setEnded(true)}
            onUnavailable={() => setEnded(true)}
          />
        )}
      </div>
      {(ended || gone) && (
        <div className="web-terminal-ended" role="status">
          <span>{tx('This terminal has ended.')}</span>
          <button type="button" onClick={() => void editorService().closeInput?.(input.key)}>
            {tx('Close Tab')}
          </button>
        </div>
      )}
      {coarse && !ended && !gone && <TerminalKeyBar id={id} />}
    </div>
  )
}
