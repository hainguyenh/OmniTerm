import { useCallback, useEffect, useRef, useState, type FormEvent, type SyntheticEvent } from 'react'

import { useTx } from '../../ide/platform/i18n'
import { Button, IconButton } from '../../ide/ui'
import { editorService, useEditorShown, type EditorInput } from '../../ide/workbench/contributions'
import { useCoarsePointer } from '../../web/useLayoutSize'
import { useWebState } from '../../web/webState'

import { MirrorTerminal, type MirrorTerminalHandle } from './MirrorTerminal'
import { outsideAgentsAPI, type MirrorEnd, type OutsideAgent } from './outsideAgentsAPI'
import { outsideAgentOf } from './outsideAgentsStore'
import styles from './OutsideAgents.module.css'
import { OutsideTranscript } from './OutsideTranscript'

const END_TEXT: Record<MirrorEnd, string> = {
  exited: 'The agent has exited.',
  elevated: 'This agent runs as administrator, so OmniTerm cannot reach its terminal.',
  noConsole: 'This agent has no terminal OmniTerm can open.',
  unsupported: 'Taking control works on Windows only.',
  closed: 'The connection to this terminal has closed. The agent is still running.',
}

/** Between typing a message and pressing Enter: an agent takes keys that arrive together as a paste. */
export const ENTER_DELAY_MS = 150

const KEYS: ReadonlyArray<readonly [text: string, label: string, data: string]> = [
  ['Esc', 'Escape', '\x1b'],
  ['Tab', 'Tab', '\t'],
  ['←', 'Left arrow', '\x1b[D'],
  ['↑', 'Up arrow', '\x1b[A'],
  ['↓', 'Down arrow', '\x1b[B'],
  ['→', 'Right arrow', '\x1b[C'],
  ['⏎', 'Enter', '\r'],
  ['^C', 'Ctrl+C', '\x03'],
]

const keepFocus = (event: SyntheticEvent) => event.preventDefault()

/** A live copy of the terminal an agent runs in. The agent itself is never stopped or restarted. */
export function OutsideAgentTab({ input }: { input: EditorInput }) {
  const agent = outsideAgentOf(input)
  if (!agent) return null
  return <Mirror agent={agent} tabKey={input.key} />
}

function Mirror({ agent, tabKey }: { agent: OutsideAgent; tabKey: string }) {
  const tx = useTx()
  const shown = useEditorShown()
  const coarse = useCoarsePointer()
  const [view, setView] = useState<'terminal' | 'chat'>('terminal')
  const [attempt, setAttempt] = useState(0)
  // The desktop drops a browser's mirrors when its connection is lost.
  const connection = useWebState((state) => state.generation)
  const [problem, setProblem] = useState<string | null>(null)
  const [terminal, setTerminal] = useState<MirrorTerminalHandle | null>(null)
  const mirror = useRef<number | null>(null)

  useEffect(() => {
    if (!terminal) return
    let left = false
    let ended = false
    setProblem(null)
    outsideAgentsAPI
      .attach(agent, (frame) => {
        if (left) return
        if (frame.kind === 'end') {
          ended = true
          mirror.current = null
          setProblem(END_TEXT[frame.reason])
        } else terminal.show(frame)
      })
      .then((id) => {
        if (left) void outsideAgentsAPI.detach(id).catch(() => {})
        else if (!ended) mirror.current = id
      })
      .catch((error: unknown) => {
        if (!left) setProblem(error instanceof Error ? error.message : String(error))
      })
    return () => {
      left = true
      const id = mirror.current
      mirror.current = null
      if (id !== null) void outsideAgentsAPI.detach(id).catch(() => {})
    }
    // One process, whatever object describes it.
  }, [terminal, attempt, connection, agent.pid, agent.startedAt])

  useEffect(() => {
    if (shown && view === 'terminal' && !coarse) terminal?.focus()
  }, [shown, view, coarse, terminal])

  const type = useCallback(async (data: string) => {
    const id = mirror.current
    if (id === null) return false
    try {
      await outsideAgentsAPI.input(id, data)
      return true
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error))
      return false
    }
  }, [])

  const say = useCallback(async (text: string) => {
    // Line breaks as in a paste: they do not send.
    if (!(await type(text))) return false
    await new Promise((resolve) => setTimeout(resolve, ENTER_DELAY_MS))
    return type('\r')
  }, [type])

  return (
    <div className={styles.tab}>
      <div className={styles.bar}>
        <span className={styles.note}>{tx('Runs in another terminal. Closing this tab leaves it running.')}</span>
        {agent.agent === 'claude' && (
          <span className={styles.views} role="group" aria-label={tx('View')}>
            <IconButton icon="terminal" title="Terminal" size="small" pressed={view === 'terminal'} onClick={() => setView('terminal')} />
            <IconButton icon="review-comment" title="Chat" size="small" pressed={view === 'chat'} onClick={() => setView('chat')} />
          </span>
        )}
      </div>
      {problem && (
        <div className={styles.problem} role="alert">
          <span>{tx(problem)}</span>
          <Button size="small" onClick={() => setAttempt((n) => n + 1)}>{tx('Try Again')}</Button>
          <Button size="small" onClick={() => void editorService().closeInput?.(tabKey)}>{tx('Close Tab')}</Button>
        </div>
      )}
      {/* Kept while the chat is in front: it is what carries the typing. */}
      <div className={styles.view} hidden={view !== 'terminal'}>
        <MirrorTerminal onReady={setTerminal} onData={(data) => void type(data)} />
        {coarse && (
          <div className="web-keys" role="toolbar" aria-label={tx('Terminal keys')} onPointerDown={keepFocus} onMouseDown={keepFocus}>
            {KEYS.map(([text, label, data]) => (
              <button key={label} type="button" aria-label={tx(label)} onClick={() => void type(data)}>{text}</button>
            ))}
          </div>
        )}
      </div>
      {view === 'chat' && (
        <div className={styles.view}>
          <OutsideTranscript agent={agent} active={shown} />
          <Reply disabled={problem !== null} send={say} />
        </div>
      )}
    </div>
  )
}

function Reply({ disabled, send }: { disabled: boolean; send: (text: string) => Promise<boolean> }) {
  const tx = useTx()
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const submit = async (event?: FormEvent) => {
    event?.preventDefault()
    if (!text.trim() || sending || disabled) return
    setSending(true)
    if (await send(text)) setText('')
    setSending(false)
  }
  return (
    <form className={styles.reply} onSubmit={(event) => void submit(event)}>
      <textarea
        rows={2}
        value={text}
        aria-label={tx('Message')}
        placeholder={tx('Reply to the agent')}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
          event.preventDefault()
          void submit()
        }}
      />
      <IconButton type="submit" icon="arrow-up" title="Send" disabled={disabled || sending || !text.trim()} />
      <p className={styles.note}>{tx('Sent through the terminal. Answer permission questions in the Terminal view.')}</p>
    </form>
  )
}
