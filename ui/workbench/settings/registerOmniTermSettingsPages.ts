import { lazyComponent } from '../../ide/ui'
import { registerSettingsPage } from '../../ide/workbench/contributions'
import { diag } from '../../diag'
import { isWebClient, WEB_ACCESS_PAGE_ID } from '../../features/web-access/webAccessAPI'

import { agentSettingsPage, OMNITERM_SETTINGS_PAGES } from './settingsPageIds'

const pages = () => import('./OmniTermPages')
const shortcuts = () => import('./ShortcutsPage')

type Pages = Awaited<ReturnType<typeof pages>>

/** The agents with settings of their own (their quota limits, protection and wake-up). */
const AGENT_PAGES: ReadonlyArray<{
  kind: string
  title: string
  keywords: readonly string[]
  view: (m: Pages) => Pages['ClaudeAgentPage']
}> = [
  { kind: 'claude', title: 'Claude Code', keywords: ['claude', 'anthropic'], view: (m) => m.ClaudeAgentPage },
  { kind: 'codex', title: 'Codex', keywords: ['codex', 'openai'], view: (m) => m.CodexAgentPage },
  { kind: 'agy', title: 'Antigravity CLI', keywords: ['agy', 'antigravity'], view: (m) => m.AgyAgentPage },
]

/** True when the feature's `info` probe answers yes, i.e. it is switched on in the Plugins dialog. */
async function featureOn(probe: () => Promise<unknown>): Promise<boolean> {
  try {
    return !!(await probe())
  } catch (error) {
    diag.warn('[settings] feature probe failed', error)
    return false
  }
}

/**
 * OmniTerm's own settings pages, each in the group of its feature (`settingsLayout.ts` places the
 * groups): Terminal at the top level; Agents › Agent Sessions, one page per agent, Quota and Always awake (the
 * last three only while their built-in feature is switched on, following the Plugins dialog); Version Control › Git Utilities; Editor › Files &
 * Attachments; System Settings › Backup & Restore; Appearance › Artwork; Keymap; Plugins ›
 * Installed; Updates as the last top-level row.
 */
export function registerOmniTermSettingsPages(): () => void {
  const ids = OMNITERM_SETTINGS_PAGES
  const disposers = [
    registerSettingsPage({
      id: ids.terminal,
      title: 'Terminal',
      order: 15,
      keywords: ['shell', 'default shell', 'workspace', 'ctrl+c', 'copy', 'interrupt', 'completion', 'close'],
      component: lazyComponent(() => pages().then((m) => m.TerminalPage)),
    }),
    registerSettingsPage({
      id: ids.agentSessions,
      title: 'Agent Sessions',
      group: 'Agents',
      // After Coding Agents (450).
      order: 455,
      keywords: ['agents', 'renew', 'refresh', 'restart', 'new conversation', 'clear'],
      component: lazyComponent(() => pages().then((m) => m.AgentSessionsPage)),
    }),
    registerSettingsPage({
      id: ids.gitUtilities,
      title: 'Git Utilities',
      order: 8.5,
      keywords: ['git', 'activity bar', 'branch indicator', 'footer'],
      component: lazyComponent(() => pages().then((m) => m.GitUtilitiesPage)),
    }),
    registerSettingsPage({
      id: ids.files,
      title: 'Files & Attachments',
      group: 'Editor',
      order: 28,
      keywords: ['viewer', 'file size', 'excluded file types', 'attachments', 'paste', 'large paste'],
      component: lazyComponent(() => pages().then((m) => m.FilesPage)),
    }),
    registerSettingsPage({
      id: ids.backup,
      title: 'Backup & Restore',
      order: 10,
      keywords: ['backup', 'restore', 'export', 'import', 'data'],
      component: lazyComponent(() => pages().then((m) => m.BackupPage)),
    }),
    registerSettingsPage({
      id: ids.artwork,
      title: 'Artwork',
      order: 20,
      keywords: ['idle', 'loading', 'image', 'custom art', 'pane'],
      component: lazyComponent(() => pages().then((m) => m.ArtworkPage)),
    }),
    registerSettingsPage({
      id: ids.shortcuts,
      title: 'OmniTerm Shortcuts',
      order: 10,
      keywords: ['keyboard', 'bindings', 'hotkeys', 'layout', 'zoom', 'session', 'sidebar'],
      component: lazyComponent(() => shortcuts().then((m) => m.ShortcutsPage)),
    }),
    registerSettingsPage({
      id: ids.editorShortcuts,
      title: 'Editor Shortcuts',
      order: 20,
      keywords: ['viewer', 'editor', 'keyboard', 'bindings', 'fold'],
      component: lazyComponent(() => pages().then((m) => m.EditorShortcutsPage)),
    }),
    registerSettingsPage({
      id: ids.nodePlugins,
      title: 'Installed',
      order: 10,
      keywords: ['plugins', 'omniterm plugins', 'bundled', 'built-in', 'enable', 'disable'],
      component: lazyComponent(() => pages().then((m) => m.BuiltinPluginsPage)),
    }),
    registerSettingsPage({
      id: ids.about,
      title: 'Updates',
      // The version and updater: one row at the end of the tree (`settingsLayout.ts`).
      order: 1000,
      keywords: ['version', 'update', 'release', 'release notes', 'about', 'license', 'omniterm', 'channel', 'source'],
      component: lazyComponent(() => pages().then((m) => m.AboutPage)),
    }),
  ]

  // Not behind the feature switch: the page sets the username and password the server needs first.
  if (!isWebClient()) {
    disposers.push(registerSettingsPage({
      id: WEB_ACCESS_PAGE_ID,
      title: 'Web Access',
      order: 12,
      keywords: ['web', 'browser', 'phone', 'tablet', 'remote', 'network', 'password', 'https'],
      component: lazyComponent(() => import('../../features/web-access/WebAccessSettings').then((m) => m.WebAccessSettings)),
    }))
  }

  let live = true
  const resyncs: Array<() => void> = []
  const conditional = (probe: () => Promise<unknown>, register: () => () => void) => {
    let unregister: (() => void) | null = null
    let generation = 0
    const sync = () => {
      const current = ++generation
      void featureOn(probe).then((on) => {
        // Only the latest probe decides, so a slow answer cannot undo a newer toggle.
        if (!live || current !== generation) return
        if (on && !unregister) unregister = register()
        else if (!on && unregister) {
          unregister()
          unregister = null
        }
      })
    }
    resyncs.push(sync)
    disposers.push(() => {
      unregister?.()
      unregister = null
    })
    sync()
  }
  conditional(
    () => window.omnitermAPI.agentQuota.info(),
    () => {
      const registered = [
        registerSettingsPage({
          id: ids.agentQuota,
          title: 'Quota',
          group: 'Agents',
          order: 480,
          keywords: ['agent quota', 'usage', 'limit', 'footer', 'quota lines', 'guard', 'loading artwork'],
          component: lazyComponent(() => pages().then((m) => m.AgentQuotaPage)),
        }),
        // One page per agent, before the pages the agents share.
        ...AGENT_PAGES.map((agent, index) => registerSettingsPage({
          id: agentSettingsPage(agent.kind),
          title: agent.title,
          group: 'Agents',
          order: 440 + index,
          keywords: [...agent.keywords, 'quota', 'limit', 'suspend', 'resume', 'wake'],
          component: lazyComponent(() => pages().then(agent.view)),
        })),
      ]
      return () => registered.reverse().forEach((dispose) => dispose())
    },
  )
  conditional(
    () => window.omnitermAPI.alwaysAwake.info(),
    () => registerSettingsPage({
      id: ids.alwaysAwake,
      title: 'Always awake',
      group: 'Agents',
      order: 490,
      keywords: ['sleep', 'awake', 'keep awake', 'power', 'caffeine'],
      component: lazyComponent(() => pages().then((m) => m.AlwaysAwakePage)),
    }),
  )

  // Switching a feature in the Plugins dialog (in any window) adds or removes its page at once.
  const stopWatching = window.omnitermAPI.plugin?.onChanged?.(() => resyncs.forEach((sync) => sync()))

  return () => {
    live = false
    stopWatching?.()
    disposers.reverse().forEach((dispose) => dispose())
  }
}
