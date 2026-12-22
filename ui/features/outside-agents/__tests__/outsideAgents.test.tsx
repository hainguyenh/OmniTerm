/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useWebState } from '../../../web/webState'
import type { MirrorFrame, OutsideAgent } from '../outsideAgentsAPI'
import { OutsideAgentTab } from '../OutsideAgentTab'
import { useOutsideAgents } from '../outsideAgentsStore'
import { RunningElsewhere } from '../RunningElsewhere'

const api = vi.hoisted(() => ({
  list: vi.fn(),
  attach: vi.fn(),
  input: vi.fn(),
  detach: vi.fn(),
  transcript: vi.fn(),
}))
vi.mock('../outsideAgentsAPI', async (original) => ({
  ...(await original<typeof import('../outsideAgentsAPI')>()),
  outsideAgentsAPI: api,
}))

const editor = vi.hoisted(() => ({ openInput: vi.fn(() => Promise.resolve()), closeInput: vi.fn(() => Promise.resolve()) }))
vi.mock('../../../ide/workbench/contributions', async (original) => ({
  ...(await original<typeof import('../../../ide/workbench/contributions')>()),
  editorService: () => editor,
}))

const shown = vi.hoisted(() => ({ frames: [] as unknown[], type: (_data: string) => {} }))
vi.mock('../MirrorTerminal', async () => {
  const { useEffect } = await import('react')
  return {
    MirrorTerminal: ({ onReady, onData }: { onReady: (t: unknown) => void; onData: (data: string) => void }) => {
      shown.type = onData
      useEffect(() => {
        onReady({ show: (frame: unknown) => shown.frames.push(frame), focus: () => {} })
        return () => onReady(null)
      }, [onReady])
      return <div data-testid="terminal" />
    },
  }
})

const agent: OutsideAgent = { pid: 7, startedAt: 100, agent: 'claude', folder: 'C:\\mock\\project', profileName: 'claude-work' }
const tab = (of: OutsideAgent = agent) => ({ kind: 'outside-agent', key: 'outside-agent:7:100', data: { ...of } })
let send: (frame: MirrorFrame) => void

beforeEach(() => {
  vi.clearAllMocks()
  shown.frames = []
  useOutsideAgents.setState({ agents: [] })
  api.list.mockResolvedValue([agent])
  api.attach.mockImplementation((_agent: OutsideAgent, onFrame: typeof send) => {
    send = onFrame
    return Promise.resolve(5)
  })
  api.input.mockResolvedValue(null)
  api.detach.mockResolvedValue(null)
  api.transcript.mockResolvedValue({
    sessionId: 's1',
    chunk: { text: '## User\n\nMock question\n\n', nextOffset: 10, reset: true, more: false, speaker: 'User' },
  })
})
afterEach(cleanup)

describe('RunningElsewhere', () => {
  it('lists the agents and opens one only when asked', async () => {
    const onOpen = vi.fn()
    render(<RunningElsewhere onOpen={onOpen} />)
    expect(await screen.findByText('project')).toBeTruthy()
    expect(screen.getByText('claude-work')).toBeTruthy()
    expect(api.attach).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Take Control' }))
    expect(onOpen).toHaveBeenCalled()
    expect(editor.openInput).toHaveBeenCalledWith({ kind: 'outside-agent', key: 'outside-agent:7:100', data: agent })
  })

  it('shows nothing when there are none or they cannot be listed', async () => {
    api.list.mockRejectedValue(new Error('no'))
    const { container } = render(<RunningElsewhere />)
    await waitFor(() => expect(api.list).toHaveBeenCalled())
    expect(container.textContent).toBe('')
  })
})

describe('OutsideAgentTab', () => {
  it('shows the terminal, types into it and lets go when closed', async () => {
    const { unmount } = render(<OutsideAgentTab input={tab()} />)
    await act(async () => send({ kind: 'data', data: 'hello' }))
    expect(shown.frames).toEqual([{ kind: 'data', data: 'hello' }])
    await act(async () => shown.type('a'))
    expect(api.input).toHaveBeenCalledWith(5, 'a')
    unmount()
    expect(api.detach).toHaveBeenCalledWith(5)
  })

  it('lets go of a terminal that answers after the tab was closed', async () => {
    let answer: (id: number) => void = () => {}
    api.attach.mockReturnValue(new Promise<number>((resolve) => (answer = resolve)))
    const { unmount } = render(<OutsideAgentTab input={tab()} />)
    unmount()
    expect(api.detach).not.toHaveBeenCalled()
    await act(async () => answer(9))
    expect(api.detach).toHaveBeenCalledWith(9)
  })

  it('says why it ended and joins again on request', async () => {
    render(<OutsideAgentTab input={tab()} />)
    await act(async () => send({ kind: 'end', reason: 'elevated' }))
    expect(screen.getByRole('alert').textContent).toContain('runs as administrator')
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }))
    await waitFor(() => expect(api.attach).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('joins again after a browser got its connection back', async () => {
    render(<OutsideAgentTab input={tab()} />)
    await act(async () => {})
    api.attach.mockResolvedValue(6)
    await act(async () => useWebState.setState((state) => ({ generation: state.generation + 1 })))
    expect(api.attach).toHaveBeenCalledTimes(2)
    await act(async () => shown.type('a'))
    expect(api.input).toHaveBeenCalledWith(6, 'a')
  })

  it('does not type into a terminal that ended before it had answered', async () => {
    let answer: (id: number) => void = () => {}
    api.attach.mockImplementation((_agent: OutsideAgent, onFrame: typeof send) => {
      send = onFrame
      return new Promise<number>((resolve) => (answer = resolve))
    })
    api.input.mockRejectedValue(new Error('That terminal is no longer open.'))
    render(<OutsideAgentTab input={tab()} />)
    await act(async () => send({ kind: 'end', reason: 'elevated' }))
    await act(async () => answer(9))
    await act(async () => shown.type('a'))
    expect(api.input).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toContain('runs as administrator')
  })

  it('follows a Claude conversation and sends a message, then Enter on its own', async () => {
    render(<OutsideAgentTab input={tab()} />)
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: 'Chat' }))
    expect(await screen.findByText('Mock question')).toBeTruthy()
    expect(screen.getByTestId('terminal')).toBeTruthy()
    const box = screen.getByRole('textbox', { name: 'Message' })
    fireEvent.change(box, { target: { value: 'go on' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(api.input.mock.calls).toEqual([[5, 'go on'], [5, '\r']]))
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe(''))
  })

  it('keeps the message when it could not be sent, and offers no chat for other agents', async () => {
    const { unmount } = render(<OutsideAgentTab input={tab()} />)
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: 'Chat' }))
    api.input.mockRejectedValue(new Error('gone'))
    const box = screen.getByRole('textbox', { name: 'Message' })
    fireEvent.change(box, { target: { value: 'go on' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect((await screen.findByRole('alert')).textContent).toContain('gone')
    expect((box as HTMLTextAreaElement).value).toBe('go on')
    unmount()
    render(<OutsideAgentTab input={tab({ ...agent, agent: 'codex' })} />)
    await act(async () => {})
    expect(screen.queryByRole('button', { name: 'Chat' })).toBeNull()
  })
})
