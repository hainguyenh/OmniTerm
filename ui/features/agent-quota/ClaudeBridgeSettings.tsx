import { useCallback, useEffect, useState } from 'react'

import type { ClaudeBridgeResult, ClaudeBridgeStatus, ProfileRow } from './claudeBridgeAPI'

import { Section } from '../../ide/features/settings/components/Form'
import styles from '../../ide/features/settings/pages/OmniTerm.module.css'
import { Button } from '../../ide/ui'
import { listAgentProfiles } from './agentQuotaAPI'
import { bridgeAgentName, bridgeLabel, bridgeRows, claudeBridge, rowKey } from './claudeBridgeAPI'
import { Tooltip } from '../../components/Tooltip'

type RowState = { status: ClaudeBridgeStatus | null; busy: boolean; error: string | null }

/**
 * Settings › Agent Quota › status line bridges. In a Claude profile the bridge makes Claude Code
 * hand OmniTerm its `rate_limits` after every reply (fresher than `claude -p /usage`, and with no
 * CLI run) and adds a guard that refuses a new sub-agent once the 5-hour or weekly limit set above
 * is reached; in an Antigravity profile it keeps the `quota` the CLI hands its status line. Agent
 * Quota installs it by itself; Remove here keeps it out. Acts at once on the profile's
 * settings.json — it is not part of the Apply draft.
 */
export function ClaudeBridgeSettings() {
  const [rows, setRows] = useState<ProfileRow[] | null>(null)
  const [states, setStates] = useState<Record<string, RowState>>({})

  const settle = useCallback((key: string, result: ClaudeBridgeResult) => {
    setStates((prev) => ({
      ...prev,
      [key]: result.ok
        ? { status: result.status, busy: false, error: null }
        : { status: prev[key]?.status ?? null, busy: false, error: result.message },
    }))
  }, [])

  useEffect(() => {
    let live = true
    void listAgentProfiles().then((profiles) => {
      if (!live) return
      const found = bridgeRows(profiles)
      setRows(found)
      for (const row of found) {
        void claudeBridge('status', row.dir, row.agent).then((result) => {
          if (live) settle(rowKey(row), result)
        })
      }
    })
    return () => { live = false }
  }, [settle])

  const run = (row: ProfileRow, command: 'install' | 'remove') => {
    const key = rowKey(row)
    setStates((prev) => ({ ...prev, [key]: { status: prev[key]?.status ?? null, busy: true, error: null } }))
    void claudeBridge(command, row.dir, row.agent).then((result) => settle(key, result))
  }

  return (
    <Section title="Status line bridges">
      <div className={styles.stack}>
        <p className={styles.note}>
          Claude Code and the Antigravity CLI pass their quota to the status line. OmniTerm keeps it per profile and shows
          your earlier status line unchanged; for Claude it also blocks the Agent/Task tool while a limit is reached. A
          reading older than 10 minutes is ignored and the agent&apos;s /usage is used again.
        </p>
        <p className={styles.note}>
          Live quota from the agent itself, so OmniTerm never freezes a new agent pane or types /usage into it. Installed
          automatically the first time a profile is seen; Remove keeps it out. Changes the profile&apos;s settings.json (a
          backup is kept in its omniterm folder).
        </p>
        {rows === null && <span className={styles.note}>Looking for profiles…</span>}
        {rows?.length === 0 && <span className={styles.note}>No Claude or Antigravity profile folder found.</span>}
        {rows?.map((row) => {
          const state = states[rowKey(row)]
          const status = state?.status ?? null
          const busy = state?.busy ?? false
          return (
            <div key={rowKey(row)} className={styles.inline} data-testid={`${row.agent}-bridge-${row.name}`}>
              <span className={styles.grow}>
                <span className={styles.title}>{row.name}</span>{' '}
                <span className={styles.note}>{bridgeAgentName(row.agent)}</span>{' '}
                <Tooltip content={row.dir} placement="top">
                  <span className={styles.note}>{state?.error ?? bridgeLabel(status, row.agent)}</span>
                </Tooltip>
              </span>
              {status && !status.unreadable && (!status.installed || !status.current) && (
                <Button size="small" disabled={busy} onClick={() => run(row, 'install')}>
                  {status.installed ? 'Update' : 'Install'}
                </Button>
              )}
              {status?.installed && (
                <Button size="small" disabled={busy} onClick={() => run(row, 'remove')}>
                  Remove
                </Button>
              )}
            </div>
          )
        })}
      </div>
    </Section>
  )
}
