/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fitFontSize } from '../fitFontSize'
import { outsideAgentsAPI, type MirrorFrame, type OutsideAgent } from '../outsideAgentsAPI'
import { folderName, outsideAgentOf } from '../outsideAgentsStore'

const tauri = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({
  invoke: tauri.invoke,
  Channel: class {
    onmessage: (message: unknown) => void = () => {}
  },
}))

const agent: OutsideAgent = { pid: 7, startedAt: 100, agent: 'claude', folder: 'C:\\mock\\project', profileName: 'claude' }

beforeEach(() => tauri.invoke.mockReset())

describe('outsideAgentsAPI', () => {
  it('drops entries it does not understand', async () => {
    tauri.invoke.mockResolvedValue([agent, { pid: 'x' }, { ...agent, agent: 'other' }, null])
    expect(await outsideAgentsAPI.list()).toEqual([agent])
    tauri.invoke.mockResolvedValue('nonsense')
    expect(await outsideAgentsAPI.list()).toEqual([])
  })

  it('names the process by pid and start time and passes on valid frames only', async () => {
    tauri.invoke.mockResolvedValue(3)
    const frames: MirrorFrame[] = []
    expect(await outsideAgentsAPI.attach(agent, (frame) => frames.push(frame))).toBe(3)
    const [command, args] = tauri.invoke.mock.calls[0]!
    expect(command).toBe('outside_agent_attach')
    expect(args).toMatchObject({ pid: 7, startedAt: 100 })
    args.onFrame.onmessage({ kind: 'size', cols: 80, rows: 24 })
    args.onFrame.onmessage({ kind: 'end', reason: 'made up' })
    args.onFrame.onmessage({ kind: 'data' })
    expect(frames).toEqual([{ kind: 'size', cols: 80, rows: 24 }])
  })

  it('refuses a conversation of another shape', async () => {
    tauri.invoke.mockResolvedValue(null)
    expect(await outsideAgentsAPI.transcript(agent, null, 0, null)).toBeNull()
    tauri.invoke.mockResolvedValue({ sessionId: 's' })
    await expect(outsideAgentsAPI.transcript(agent, null, 0, null)).rejects.toThrow()
  })
})

describe('outside agent helpers', () => {
  it('names the folder and reads the agent back from a tab', () => {
    expect(folderName(agent)).toBe('project')
    expect(folderName({ ...agent, folder: null })).toBeNull()
    expect(outsideAgentOf({ kind: 'k', key: 'k', data: { ...agent } })).toEqual(agent)
    expect(outsideAgentOf({ kind: 'k', key: 'k', data: {} })).toBeNull()
  })

  it('scales the text to fit, never above the chosen size nor to nothing', () => {
    const box = (clientWidth: number, clientHeight: number) => ({ clientWidth, clientHeight })
    expect(fitFontSize(14, 14, box(1000, 500), box(500, 500))).toBe(7)
    expect(fitFontSize(7, 14, box(500, 250), box(2000, 2000))).toBe(14)
    expect(fitFontSize(14, 14, box(5000, 500), box(100, 500))).toBe(5)
    expect(fitFontSize(12, 14, box(0, 0), box(100, 100))).toBe(12)
  })
})
