import { useEffect, useRef } from 'react'

import { useTx } from '../../ide/platform/i18n'
import { TranscriptMessages } from '../../workbench/TranscriptMessages'

import type { OutsideAgent } from './outsideAgentsAPI'
import styles from './OutsideAgents.module.css'
import { useOutsideTranscript } from './useOutsideTranscript'

/** How close to the bottom still counts as following the conversation. */
const FOLLOW_SLACK_PX = 24

export function OutsideTranscript({ agent, active }: { agent: OutsideAgent; active: boolean }) {
  const tx = useTx()
  const view = useOutsideTranscript(agent, active)
  const scroller = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  useEffect(() => {
    const element = scroller.current
    if (element && following.current) element.scrollTop = element.scrollHeight
  }, [view.text])
  return (
    <div
      ref={scroller}
      className={styles.transcript}
      tabIndex={0}
      aria-label={tx('Conversation')}
      onScroll={(event) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget
        following.current = scrollHeight - scrollTop - clientHeight <= FOLLOW_SLACK_PX
      }}
    >
      {view.text ? (
        <TranscriptMessages text={view.text} />
      ) : (
        <p className={styles.note}>
          {view.failed
            ? tx('The conversation could not be read. Use the Terminal view.')
            : view.missing || !view.loading
              ? tx('No conversation yet.')
              : tx('Loading…')}
        </p>
      )}
    </div>
  )
}
