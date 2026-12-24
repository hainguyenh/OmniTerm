/**
 * The IDE features the browser mounts, a subset of the desktop's workbench (compare
 * workbench/activateWorkbenchFeatures.ts): the editor, the project tree, diffs, chats and plugins. What
 * needs a command a browser may not run is left out.
 */
import { diag } from '../diag'
import { registerOutsideAgents } from '../features/outside-agents/registerOutsideAgents'
import { activate as editor } from '../ide/editor/core'
import { activate as agents } from '../ide/features/agents'
import { useAgents } from '../ide/features/agents/store'
import { installLocaleSync } from '../ide/features/app/locale'
import { followPluginChanges } from '../ide/features/plugins/bridge'
import { trackIconTheme } from '../ide/features/plugins/iconThemes'
import { defineBuiltinUiPoints } from '../ide/features/plugins/points'
import { refreshPlugins } from '../ide/features/plugins/store'
import { activate as projectTree } from '../ide/features/project-tree'
import { setViewOption } from '../ide/features/project-tree/store'
import { DIFF_KIND, diffTitle, type DiffData } from '../ide/features/vcs/diffInput'
import { activate as viewers } from '../ide/features/viewers'
import { setContext } from '../ide/platform/context'
import { installKeyboardDispatcher } from '../ide/platform/keymap'
import { useProject } from '../ide/platform/project'
import { provideNotificationService, provideToolWindowService, registerEditorKind } from '../ide/workbench/contributions'
import { lazyComponent } from '../ide/ui'
import { notificationServiceImpl } from '../ide/workbench/notificationStore'
import { toolWindowServiceImpl } from '../ide/workbench/toolwindows/store'
import { registerPreviewKinds } from '../workbench/registerPreviewKinds'
import { installAgentSound } from './agentSound'
import { applyNarrowDefaults } from './narrowDefaults'
import { keepOnePaneOnPhones } from './onePane'
import { registerWebPluginSource } from './webPluginSource'
import { installWebSaving } from './webSaving'
import { WebTerminal } from './WebTerminal'
import { installTouchRows } from './touchRows'
import { WEB_TERMINAL_KIND, useWebTerminals } from './webTerminals'

function projectContext(): () => void {
  const apply = () => {
    const open = !!useProject.getState().project
    setContext('projectOpen', open)
    setContext('projectLocal', open)
  }
  apply()
  return useProject.subscribe(apply)
}

function terminalTabs(): () => void {
  return registerEditorKind({
    kind: WEB_TERMINAL_KIND,
    component: WebTerminal,
    title: (input) => {
      const { id, label } = input.data as { id: string; label: string }
      return useWebTerminals.getState().sessions.find((session) => session.id === id)?.label ?? label
    },
    icon: () => 'terminal',
    restorable: true,
    keepAlive: true,
    exemptFromTabLimit: true,
  })
}

/** The Git screen's diffs. The desktop's Git features need commands a browser may not run. */
function diffTabs(): () => void {
  return registerEditorKind({
    kind: DIFF_KIND,
    standalone: true,
    component: lazyComponent(() => import('../ide/features/vcs/DiffEditor').then((m) => m.DiffEditor)),
    title: (input) => diffTitle(input.data as DiffData),
    icon: () => 'diff',
  })
}

function plugins(): () => void {
  const disposers = [
    defineBuiltinUiPoints(),
    followPluginChanges(),
    trackIconTheme(),
    registerWebPluginSource(window.omnitermAPI.plugin),
  ]
  void refreshPlugins()
  return () => disposers.reverse().forEach((dispose) => dispose())
}

export function activateWebFeatures(): () => void {
  provideToolWindowService(toolWindowServiceImpl)
  provideNotificationService(notificationServiceImpl)
  // A chat opens as a tab: the browser has no tool window stripes to dock it in.
  useAgents.setState({ sessionLocation: 'editor' })
  applyNarrowDefaults(window.innerWidth)
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false
  // A finger cannot double-click.
  if (coarse) {
    setViewOption('singleClickOpen', true)
    setViewOption('singleClickExpand', true)
  }
  const steps: [string, () => void | (() => void)][] = [
    ['context', projectContext],
    ['locale', installLocaleSync],
    ['terminals', terminalTabs],
    ['diffs', diffTabs],
    ['previews', registerPreviewKinds],
    ['editor', editor],
    ['one-pane', keepOnePaneOnPhones],
    ['saving', installWebSaving],
    ['project-tree', projectTree],
    ['plugins', plugins],
    ['viewers', viewers],
    ['agents', agents],
    ['agent-sound', installAgentSound],
    ['outside-agents', registerOutsideAgents],
    // Last, as on the desktop: features' own key handlers run before the global dispatcher.
    ['keyboard', () => installKeyboardDispatcher()],
  ]
  const disposers: (() => void)[] = coarse ? [installTouchRows()] : []
  for (const [name, activate] of steps) {
    try {
      const dispose = activate()
      if (dispose) disposers.push(dispose)
    } catch (error) {
      diag.error(`[web] feature "${name}" failed to activate`, error)
    }
  }
  return () => disposers.reverse().forEach((dispose) => dispose())
}
