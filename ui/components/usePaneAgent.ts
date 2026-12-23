/**
 * The agent running in a pane, from its OSC title, its connection command or process presence. It
 * decides the image-paste strategy, read at paste time so that an agent launched inside an
 * existing shell applies without a remount.
 */
import { useEffect, useRef } from 'react'

import { onAgentLaunch } from '../utils/agentLaunchSignal'
import { getPanePresence } from '../utils/agentPresenceStore'
import { imagePasteModeFor, latchAgent } from '../utils/agentRegistry'
import { findSessionByTabId } from '../utils/agentSessionStorage'
import { parseAgentTitle } from '../utils/agentTitle'

import type { Connection } from './MainLayout'

export function usePaneAgent(id: string, connection: Connection) {
  const resolveCurrentAgent = (fallback: string | null) =>
    fallback ??
    findSessionByTabId(id)?.agent ??
    parseAgentTitle((connection as { localCommand?: string }).localCommand)?.agentName ??
    parseAgentTitle((connection as { command?: string }).command)?.agentName ??
    getPanePresence(id)?.agent ??
    null
  const initialAgent = parseAgentTitle(connection.name)?.agentName ??
    parseAgentTitle(connection.shell)?.agentName ??
    resolveCurrentAgent(null)
  const agentNameRef = useRef<string | null>(initialAgent)
  const currentAgent = () => resolveCurrentAgent(agentNameRef.current)
  const canInsertImagePaths = () => imagePasteModeFor(currentAgent()) === 'insert-path'

  useEffect(() => {
    return onAgentLaunch((sessionId, agent) => {
      if (sessionId === id) agentNameRef.current = latchAgent(agentNameRef.current, agent)
    })
  }, [id])

  return { agentNameRef, currentAgent, canInsertImagePaths }
}
