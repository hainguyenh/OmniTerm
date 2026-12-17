import { useState } from 'react'

import { DEFAULT_LAUNCH, useAgentViewMode, type AgentViewMode } from './chatViewMode'

/** A per-launch override. The AI Agents preference remains the default for the next popup. */
export function useLaunchModePicker() {
  const preferred = useAgentViewMode(DEFAULT_LAUNCH)
  const [override, setOverride] = useState<AgentViewMode | null>(null)
  const mode = override ?? preferred
  const picker = (
    <div role="group" aria-label="AI agent launch mode" className="grid grid-cols-2 items-stretch gap-1 text-[11.5px]">
      {(['terminal', 'chat'] as const).map(value => (
        <button
          type="button"
          key={value}
          aria-pressed={value === mode}
          onClick={() => setOverride(value)}
          className="min-w-0 cursor-pointer rounded border border-transparent px-1 py-1 [overflow-wrap:anywhere] hover:bg-[var(--bg-hover)] aria-pressed:border-[var(--accent)] aria-pressed:bg-[var(--bg-selected)]"
        >
          {value === 'chat' ? 'Wrapper chat' : 'Terminal CLI'}
        </button>
      ))}
    </div>
  )
  return { mode, picker }
}
