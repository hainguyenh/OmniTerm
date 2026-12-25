import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'

import { diag } from '../../diag'
import { useProject } from '../../ide/platform/project'
import { tx } from '../../ide/platform/i18n'
import { notifications } from '../../ide/workbench/contributions'
import { useWorkspaceStore } from '../../platform/workspaceStore'
import { QUICK_START_AGENTS, quickStartProjects, workspaceQuickStartProjects, type QuickStartProject } from '../../utils/sessionQuickStart'
import { currentClaudeProfiles, refreshClaudeProfiles } from '../../utils/useClaudeProfiles'
import { decodeWorkspaceSelection } from '../../utils/workspaceSelection'
import { launchAgent } from '../../workbench/sessions/agentLauncher'
import { useShellPanels } from '../../workbench/shellPanelsStore'

const WEB_LAUNCH_EVENT = 'omniterm://web-launch-terminal'
const FOLDER_MAX = 4096
const PROFILE_MAX = 128

/** What a browser asks for: a terminal in an open folder, plain or running an agent's CLI. */
interface WebLaunchRequest {
  folder: string
  /** `null` or `terminal`: a shell; else an agent id or the name of a Claude profile launcher. */
  profileId: string | null
}

function parseWebLaunch(payload: unknown): WebLaunchRequest | null {
  if (typeof payload !== 'object' || payload === null) return null
  const { folder, profileId = null } = payload as Record<string, unknown>
  if (typeof folder !== 'string' || !folder.trim() || folder.length > FOLDER_MAX) return null
  if (profileId !== null && (typeof profileId !== 'string' || profileId.length > PROFILE_MAX)) return null
  return { folder, profileId: profileId || null }
}

const pathKey = (path: string) => {
  const normalized = path.replaceAll('\\', '/').replace(/\/+$/, '')
  return /^[a-z]:/i.test(normalized) ? normalized.toLowerCase() : normalized
}

/**
 * The open folder that is exactly `folder`: one of the workspaces' (the selected one first), else a
 * root of the project open in this window. The launch uses its path, never the browser's spelling.
 */
async function openFolder(folder: string): Promise<QuickStartProject | null> {
  if (!useWorkspaceStore.getState().loaded) await useWorkspaceStore.getState().refresh()
  const { workspaces, selection } = useWorkspaceStore.getState()
  const key = pathKey(folder)
  const matches = (project: QuickStartProject) => pathKey(project.cwd) === key
  const selected = decodeWorkspaceSelection(selection)?.workspaceId
  const listed = workspaceQuickStartProjects(workspaces, selected).find(matches) ?? quickStartProjects(workspaces).find(matches)
  if (listed) return listed
  const open = useProject.getState().project
  const root = (open?.workspace?.projects ?? (open ? [open.root] : [])).find((path) => pathKey(path) === key)
  return root ? { key, label: root, cwd: root, workspaceId: '' } : null
}

/** The command of a known profile; `undefined` for anything else, so a browser cannot name one. */
async function profileCommand(profileId: string | null): Promise<string | null | undefined> {
  if (profileId === null) return null
  const agent = QUICK_START_AGENTS.find((item) => item.id === profileId)
  if (agent) return agent.command
  const find = () => currentClaudeProfiles().find((choice) => choice.command === profileId)?.command
  if (find() === undefined) await refreshClaudeProfiles()
  return find()
}

function refuse(reason: string): false {
  notifications().notify({ level: 'warning', title: tx('Web Access could not open a terminal'), body: reason })
  return false
}

/** Opens the terminal a browser asked for, through the launcher the Sessions window uses. */
export async function launchFromWeb(payload: unknown): Promise<boolean> {
  const request = parseWebLaunch(payload)
  if (!request) return refuse(tx('The request from the browser was not valid.'))
  const project = await openFolder(request.folder)
  if (!project) return refuse(tx('The folder is not one of the open workspace folders.'))
  const command = await profileCommand(request.profileId)
  if (command === undefined) return refuse(tx('The chosen profile is not available on this computer.'))
  const start = useShellPanels.getState().sessions?.onStart
  if (!start) return refuse(tx('OmniTerm is still starting. Try again.'))
  // In the background: whoever sits at this computer keeps their pane and keyboard.
  launchAgent(project, command, (target, run) => start(target, run, { background: true }), 'terminal')
  return true
}

/** Listens in the main window only, so one request opens one terminal. */
export function listenForWebLaunches(): () => void {
  if (getCurrentWindow().label !== 'main') return () => {}
  const listening = listen<unknown>(WEB_LAUNCH_EVENT, (event) => {
    launchFromWeb(event.payload).catch((error: unknown) => diag.error('[web-access] could not open a terminal', error))
  }).catch((error: unknown) => {
    diag.error('[web-access] could not listen for terminal requests', error)
    return () => {}
  })
  return () => void listening.then((unlisten) => unlisten())
}
