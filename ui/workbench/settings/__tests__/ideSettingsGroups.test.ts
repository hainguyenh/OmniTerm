/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from 'vitest'

import { hasIdeSettings, withoutIdeGroups } from '../../../ide/features/settings/model/ideSettings'
import { buildPageTree, flatten } from '../../../ide/features/settings/model/pages'
import type { SettingsPageContribution } from '../../../ide/workbench/contributions'
import { agentSettingsPage, OMNITERM_SETTINGS_PAGES as IDS } from '../settingsPageIds'
import { arrangeSettingsByFeature, defineIdeSettingsGroups } from '../settingsLayout'

const page = (id: string, title: string, group?: string): SettingsPageContribution => ({ id, title, group })

const PAGES = [
  page('appearance', 'Appearance', 'Appearance & Behavior'),
  page('general', 'System Settings', 'Appearance & Behavior'),
  page('general.httpProxy', 'HTTP Proxy'),
  page('projectTrust', 'Project Trust', 'Security'),
  page('keymap', 'Keymap'),
  page('editor.vim', 'Vim', 'Editor'),
  page(IDS.terminal, 'Terminal'),
  page(IDS.files, 'Files & Attachments'),
  page('editor.font', 'Font', 'Editor'),
  page('agents.mcpServers', 'External MCP Servers', 'Agents'),
  page(agentSettingsPage('claude'), 'Claude Code', 'Agents'),
  page('vcs', 'VCS'),
  page('vcs.git', 'Git'),
  page('languages.rust', 'Rust', 'Languages & Frameworks'),
  page('build.debugger', 'Debugger', 'Build, Execution, Deployment'),
  page('plugins', 'Plugins'),
]

let stop: Array<() => void> = []
afterEach(() => {
  stop.splice(0).forEach((dispose) => dispose())
})

describe('the Settings tree without IDE settings', () => {
  it('leaves out Editor, Code and Run, and nothing else', () => {
    stop = [arrangeSettingsByFeature(), defineIdeSettingsGroups()]
    expect(hasIdeSettings()).toBe(true)
    const full = buildPageTree(PAGES)
    const shown = withoutIdeGroups(full)
    expect(full.map((n) => n.title).filter((title) => !shown.some((n) => n.title === title))).toEqual(['Editor', 'Code', 'Run'])
    expect(flatten(shown).map((n) => n.key)).toEqual(expect.arrayContaining([
      'general.httpProxy',
      'projectTrust',
      'agents.mcpServers',
      // Placed outside Editor by the layout, so terminal users keep them.
      'editor.vim',
      IDS.files,
    ]))
  })

  it('offers the whole tree once released', () => {
    defineIdeSettingsGroups()()
    expect(hasIdeSettings()).toBe(false)
    expect(withoutIdeGroups(buildPageTree(PAGES))).toHaveLength(buildPageTree(PAGES).length)
  })
})
