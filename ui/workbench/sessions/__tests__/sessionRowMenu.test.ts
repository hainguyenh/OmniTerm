// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'

import type { MenuItem } from '../../../ide/ui/Menu'
import { DEFAULT_CLAUDE_CHOICE } from '../../../utils/sessionQuickStart'
import { agentChatMenuItems, claudeProfileMenuItems, projectStartMenuItems } from '../sessionRowMenu'
import { agentViewMode, DEFAULT_LAUNCH, setAgentViewMode } from '../chatViewMode'
import * as launcher from '../agentLauncher'

const project = { key: 'app', label: 'app', cwd: 'D:/work/app', workspaceId: 'w1' }
const claudeRow = (items: MenuItem[]) => items.find((item) => 'label' in item && item.label === 'New Claude Session')

describe('projectStartMenuItems', () => {
  it('has no profile list when only the default Claude profile exists', () => {
    expect(claudeRow(projectStartMenuItems(project, vi.fn()))).not.toHaveProperty('submenu')
    expect(claudeRow(projectStartMenuItems(project, vi.fn(), [DEFAULT_CLAUDE_CHOICE]))).not.toHaveProperty('submenu')
  })

  it('lists the profiles under Claude and starts the chosen launcher in the project', () => {
    const start = vi.fn()
    const row = claudeRow(projectStartMenuItems(project, start, [DEFAULT_CLAUDE_CHOICE, { label: 'claude-work', command: 'claude-work' }]))
    const submenu = (row as { submenu: Array<{ label: string; run: () => void }> }).submenu
    expect(submenu.map((item) => item.label)).toEqual(['claude (default)', 'claude-work'])
    submenu[1]?.run()
    expect(start).toHaveBeenCalledWith(project, 'claude-work')
  })
})

describe('claudeProfileMenuItems', () => {
  it('falls back to the default profile when the scan found none', () => {
    const start = vi.fn()
    const items = claudeProfileMenuItems(project, start, [])
    expect(items.map((item) => ('label' in item ? item.label : item.kind))).toEqual(['Start Claude with profile', 'claude (default)'])
    const fallback = items[1] as { run: () => void }
    fallback.run()
    expect(start).toHaveBeenCalledWith(project, 'claude')
  })
})

describe('Claude wrapper menu', () => {
  const named = [{ agent: 'claude', profileId: 'claude-work', profileBindingKey: 'proof', displayName: 'Work' }]
  const terminal = [
    DEFAULT_CLAUDE_CHOICE,
    { label: 'Local shortcut', command: 'claude-cli' },
    { label: 'Separate shell launcher', command: 'claude-work' },
  ]

  it('labels terminal launchers without giving them an action, even if the name also has a wrapper profile', () => {
    const launch = vi.spyOn(launcher, 'launchAgent').mockImplementation(() => {})
    try {
      const start = vi.fn()
      const items = agentChatMenuItems(project, start, false, named, terminal)
      const chat = items.find(item => 'label' in item && item.label === 'Claude chat')
      const choices = chat && 'submenu' in chat ? chat.submenu : undefined
      expect(choices?.map(item => 'label' in item && item.label)).toEqual([
        'Claude (default)', 'Work · Config profile', 'claude-cli · Terminal only', 'claude-work · Terminal only',
      ])
      expect(choices?.slice(2)).toEqual([
        expect.objectContaining({ disabled: true, label: 'claude-cli · Terminal only' }),
        expect.objectContaining({ disabled: true, label: 'claude-work · Terminal only' }),
      ])
      for (const marker of choices?.slice(2) ?? []) expect(marker).not.toHaveProperty('run')
      const work = choices?.[1]
      if (work && 'run' in work) work.run?.()
      expect(launch).toHaveBeenCalledExactlyOnceWith(project, 'claude', expect.any(Function), 'chat', { profileId: 'claude-work', profileBindingKey: 'proof' })
      expect(start).not.toHaveBeenCalled()
      expect(items.find(item => 'label' in item && item.label === 'Codex chat')).not.toHaveProperty('submenu')
    } finally {
      launch.mockRestore()
    }
  })

  it('offers a launcher the backend read as a profile in place of its Terminal only row', () => {
    const launch = vi.spyOn(launcher, 'launchAgent').mockImplementation(() => {})
    try {
      const read = [{ agent: 'claude', profileId: 'claude-work', profileBindingKey: 'proof', displayName: 'claude-work', launcher: true }]
      const items = agentChatMenuItems(project, vi.fn(), false, read, terminal)
      const chat = items.find(item => 'label' in item && item.label === 'Claude chat')
      const choices = chat && 'submenu' in chat ? chat.submenu : undefined
      expect(choices?.map(item => 'label' in item && item.label)).toEqual([
        'Claude (default)', 'claude-work', 'claude-cli · Terminal only',
      ])
      const work = choices?.[1]
      expect(work).not.toHaveProperty('disabled')
      if (work && 'run' in work) work.run?.()
      expect(launch).toHaveBeenCalledExactlyOnceWith(project, 'claude', expect.any(Function), 'chat', { profileId: 'claude-work', profileBindingKey: 'proof' })
    } finally {
      launch.mockRestore()
    }
  })

  it('opens the wrapper submenu for launcher-only Claude, without treating a path or the launcher as a profile', () => {
    const launch = vi.spyOn(launcher, 'launchAgent').mockImplementation(() => {})
    try {
      const items = agentChatMenuItems(project, vi.fn(), false, [], [
        DEFAULT_CLAUDE_CHOICE,
        { label: 'Local shortcut', command: 'claude-cli' },
        { label: 'Private path must not render', command: 'D:/private/example' },
      ])
      const chat = items.find(item => 'label' in item && item.label === 'Claude chat')
      const choices = chat && 'submenu' in chat ? chat.submenu : undefined
      expect(choices?.map(item => 'label' in item && item.label)).toEqual(['Claude (default)', 'claude-cli · Terminal only'])
      expect(choices?.[1]).toMatchObject({ disabled: true })
      expect(choices?.[1]).not.toHaveProperty('run')
      expect(launch).not.toHaveBeenCalled()
    } finally {
      launch.mockRestore()
    }
  })

  it('chooses mode-specific profiles even when chat is the preferred launch mode', () => {
    const previous = agentViewMode(DEFAULT_LAUNCH)
    setAgentViewMode(DEFAULT_LAUNCH, 'chat')
    try {
      const items = projectStartMenuItems(project, vi.fn(), terminal, named)
      expect(claudeRow(items)).toMatchObject({ submenu: [
        { label: 'Claude (default)' }, { label: 'Work · Config profile' },
        { label: 'claude-cli · Terminal only', disabled: true }, { label: 'claude-work · Terminal only', disabled: true },
      ] })
      expect(items.find(item => 'label' in item && item.label === 'Claude CLI')).toMatchObject({
        submenu: [{ label: 'claude (default)' }, { label: 'Local shortcut' }, { label: 'Separate shell launcher' }],
      })
    } finally {
      setAgentViewMode(DEFAULT_LAUNCH, previous)
    }
  })
})
