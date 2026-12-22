/**
 * The browser shows the desktop's project and never opens, switches or closes one. It reads which
 * one that is, follows when the desktop changes it, and catches up after a lost connection.
 */
import { listen } from '@tauri-apps/api/event'

import { diag } from '../diag'
import { editorController } from '../ide/editor/core/controller'
import { reconnect as reconnectChats } from '../ide/features/agents/store'
import { refreshPlugins } from '../ide/features/plugins/store'
import { tx } from '../ide/platform/i18n'
import { commands } from '../ide/platform/ipc'
import { useProject } from '../ide/platform/project'
import { refreshUnifiedTheme } from '../platform/theme/unifiedTheme'
import { forgetSaveRefusals } from './webSaving'
import { loadWebSettings } from './webSettings'
import { useWebState } from './webState'
import { onReconnected, setUnsavedCheck, webConnection } from './webMode'

export const PROJECT_CHANGED = 'ide://web-project-changed'
export const SETTINGS_CHANGED = 'settings:changed'

type ProjectInfo = NonNullable<Awaited<ReturnType<typeof commands.projectCurrent>>>

async function currentProject(): Promise<ProjectInfo | null> {
  return (await commands.projectCurrent()) ?? null
}

async function show(project: ProjectInfo | null): Promise<void> {
  // Without a project the settings still name the theme and the language.
  const settings = project?.settings ?? (await commands.settingsGet())
  useProject.setState({ project, settings, lightEdit: false })
}

export async function loadProject(): Promise<void> {
  await show(await currentProject())
}

/** The desktop has another project now: everything that belonged to the old one is let go. */
export async function followProject(): Promise<void> {
  useWebState.setState({ following: true })
  try {
    // First no project: the editor and the chats drop what they held, even if the root is the same.
    useProject.setState({ project: null })
    forgetSaveRefusals()
    await loadProject()
  } finally {
    useWebState.setState({ following: false })
  }
}

/** What was typed while disconnected belongs to a project the desktop has left: say what is lost. */
function warnOfLostEdits(): void {
  const { manager } = editorController()
  for (const model of manager.byPath.values()) {
    if (model.sync.idle) continue
    manager.notify({
      level: 'error',
      title: tx('Unsaved edits are not saved'),
      body: tx`The desktop changed its project while this browser was disconnected. The last edits to ${model.path} are lost.`,
    })
  }
}

/** After a reconnect the server knows nothing of this browser any more. */
export async function catchUp(): Promise<void> {
  const project = await currentProject()
  if ((project?.root ?? null) !== (useProject.getState().project?.root ?? null)) {
    warnOfLostEdits()
    await followProject()
  } else if (project) {
    await editorController().manager.rejoin()
    await reconnectChats()
  }
  useWebState.setState((state) => ({ generation: state.generation + 1 }))
  await Promise.all([loadWebSettings(), refreshPlugins()])
}

const report = (what: string) => (error: unknown) => diag.warn(`[web] could not ${what}`, error)

function on(event: string, handler: () => void): () => void {
  const listening = listen(event, handler).catch((error: unknown) => {
    report(`listen for ${event}`)(error)
    return () => {}
  })
  return () => void listening.then((stop) => stop())
}

export function followDesktop(): () => void {
  const stopProject = on(PROJECT_CHANGED, () => {
    followProject().catch(report('follow the desktop to its project'))
  })
  const stopSettings = on(SETTINGS_CHANGED, () => {
    loadWebSettings().then(refreshUnifiedTheme).catch(report('follow the settings'))
  })
  const stopReconnected = onReconnected(() => {
    catchUp().catch(report('catch up after reconnecting'))
  })
  // Edits typed while the server is away stay in the page until it is back.
  const stopConnection = webConnection.subscribe((state, previous) => {
    if (previous.state === 'open' && state.state !== 'open') editorController().manager.suspend()
  })
  const stopCheck = setUnsavedCheck(() =>
    [...editorController().manager.byPath.values()].some((model) => !model.sync.idle || model.getMeta().dirty),
  )
  return () => {
    stopCheck()
    stopProject()
    stopSettings()
    stopReconnected()
    stopConnection()
  }
}
