import { useState } from 'react'

import { DEFAULT_LAUNCH, useAgentViewMode, type AgentViewMode } from './chatViewMode'

/** A per-launch override. The AI Agents preference remains the default for the next popup. */
export function useLaunchModePicker() {
  const preferred = useAgentViewMode(DEFAULT_LAUNCH)
  const [override, setOverride] = useState<AgentViewMode | null>(null)
  const mode = override ?? preferred
  const picker = (
    <div role="group" aria-label="AI agent launch mode" className="flex items-center gap-1 px-2 py-1 text-[11.5px]">
      {(['terminal', 'chat'] as const).map(value => (
        <button
          type="button"
          key={value}
          aria-pressed={value === mode}
          onClick={() => setOverride(value)}
          className="rounded border border-transparent px-2 py-1 hover:bg-[var(--bg-hover)] aria-pressed:border-[var(--accent)]"
        >
          {value === 'chat' ? 'Wrapper chat' : 'Terminal CLI'}
        </button>
      ))}
    </div>
  )
  return { mode, picker }
}
