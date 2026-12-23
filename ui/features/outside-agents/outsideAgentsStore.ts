import { useEffect } from 'react'
import { create } from 'zustand'

import { editorService, type EditorInput } from '../../ide/workbench/contributions'

import { isOutsideAgent, outsideAgentsAPI, type OutsideAgent } from './outsideAgentsAPI'

export const OUTSIDE_AGENT_KIND = 'outside-agent'
/** Finding the agents reads the computer's process list, so it is not done more often than this. */
export const REFRESH_MS = 8_000

export const useOutsideAgents = create<{ agents: readonly OutsideAgent[] }>()(() => ({ agents: [] }))

let watchers = 0
let timer: number | undefined
let reading = false

async function refresh(): Promise<void> {
  if (reading || document.hidden) return
  reading = true
  try {
    const agents = await outsideAgentsAPI.list()
    // The same list keeps its identity, so the rows are not drawn again.
    const same = JSON.stringify(agents) === JSON.stringify(useOutsideAgents.getState().agents)
    if (!same) useOutsideAgents.setState({ agents })
  } catch {
    // Not offered here (another system, or a browser that lost the permission): there is nothing to list.
    useOutsideAgents.setState({ agents: [] })
  } finally {
    reading = false
  }
}

/** Keeps the list up to date while a view of it is on screen. */
export function useWatchOutsideAgents(enabled = true): readonly OutsideAgent[] {
  const agents = useOutsideAgents((state) => state.agents)
  useEffect(() => {
    if (!enabled) return
    watchers += 1
    if (watchers === 1) timer = window.setInterval(() => void refresh(), REFRESH_MS)
    void refresh()
    return () => {
      watchers -= 1
      if (watchers === 0) window.clearInterval(timer)
    }
  }, [enabled])
  return enabled ? agents : []
}

const NAMES: Record<OutsideAgent['agent'], string> = { claude: 'Claude Code', codex: 'Codex', agy: 'Antigravity' }

export const agentName = (agent: OutsideAgent): string => NAMES[agent.agent]

export const folderName = (agent: OutsideAgent): string | null =>
  agent.folder?.split(/[\\/]/).findLast(Boolean) ?? null

export function outsideAgentOf(input: EditorInput): OutsideAgent | null {
  return isOutsideAgent(input.data) ? input.data : null
}

/** Opens the agent's terminal in a tab, or brings its tab to the front. */
export function takeControl(agent: OutsideAgent): void {
  void editorService().openInput({
    kind: OUTSIDE_AGENT_KIND,
    key: `${OUTSIDE_AGENT_KIND}:${agent.pid}:${agent.startedAt}`,
    data: { ...agent },
  })
}
