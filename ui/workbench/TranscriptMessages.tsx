import { memo, useMemo } from 'react'

import styles from '../ide/features/agents/Session.module.css'

/** CLI transcripts are display text, not a source of commands, file paths or HTML. */
function transcriptTurns(text: string) {
  const turns: Array<{ speaker: string; time: string; content: string }> = []
  let start = 0
  let speaker = 'Transcript'
  let time = ''
  const append = (end: number) => {
    const content = text.slice(start, end).trim()
    if (content) turns.push({ speaker, time, content })
  }
  for (const match of text.matchAll(/^## (User|Claude)(?: — ([^\n]+))?\n\n/gm)) {
    append(match.index!)
    speaker = match[1]!
    time = match[2] ?? ''
    start = match.index! + match[0].length
  }
  append(text.length)
  return turns
}

const Turn = memo(function Turn({ speaker, time, content }: ReturnType<typeof transcriptTurns>[number]) {
  const user = speaker === 'User'
  return (
    <article className={user ? styles.userMessage : styles.agentMessage}>
      <header className={styles.messageHead}>
        <strong>{speaker}</strong>
        {time && <span className={styles.messageTime}>{time}</span>}
      </header>
      <div className={user ? styles.user : styles.agentCard}>
        {content.split(/(\x60{3}[^\n]*\n[\s\S]*?\x60{3}|^\[tool(?: error| result|: [^\]]+)?\][^\n]*)/gm).map((part, i) =>
          i % 2 === 1 ? (
            <pre key={i} className="overflow-x-auto rounded bg-[var(--bg-elev)] p-2 text-[12px]">{part}</pre>
          ) : <span key={i} className="whitespace-pre-wrap break-words">{part}</span>,
        )}
      </div>
    </article>
  )
})

export function TranscriptMessages({ text }: { text: string }) {
  const turns = useMemo(() => transcriptTurns(text), [text])
  return (
    <div className="flex flex-col gap-4 [--session-card-width:90%]" data-testid="subagent-viewer-text">
      {turns.length ? turns.map((turn, index) => <Turn key={index} {...turn} />) : 'No messages yet.'}
    </div>
  )
}
