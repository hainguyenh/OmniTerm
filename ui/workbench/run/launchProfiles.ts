import { useEffect, useMemo, useState } from 'react'

import { configIcon } from '../../ide/features/run/configs'
import { adoptTemporary, loadConfigs, useRun } from '../../ide/features/run/store'
import { executeAction } from '../../ide/platform/actions'
import { call, commands, type LaunchProfiles, type RunConfig } from '../../ide/platform/ipc'
import type { SelectOption } from '../../ide/ui/Select'
import { selectedWorkspaceId, useWorkspaceStore } from '../../platform/workspaceStore'
import { quickStartProjects } from '../../utils/sessionQuickStart'
import { useShellPanels } from '../shellPanelsStore'

/**
 * The VS Code launch profiles the Run tool window offers: every runnable `.vscode/launch.json`
 * entry of the window's project and of the selected workspace's folders, grouped per folder.
 */

/** The folders of the selected workspace, as the session pickers list them. */
function useWorkspaceFolders(): string[] {
  const workspaces = useShellPanels((state) => state.sessions?.workspaces)
  const workspaceId = useWorkspaceStore((state) => selectedWorkspaceId(state.selection))
  const key = useMemo(() => {
    const own = (workspaces ?? []).filter((workspace) => workspace.id === workspaceId)
    return quickStartProjects(own).map((project) => project.cwd).join('\n')
  }, [workspaces, workspaceId])
  return useMemo(() => (key ? key.split('\n') : []), [key])
}

/** The launch profiles of the workspace's folders; empty while loading or when there are none. */
export function useLaunchProfiles(): LaunchProfiles[] {
  const folders = useWorkspaceFolders()
  const [groups, setGroups] = useState<LaunchProfiles[]>([])
  useEffect(() => {
    let current = true
    const load = () => {
      call(commands.runLaunchProfiles(folders))
        .then((found) => {
          if (current) setGroups(found)
        })
        // An untrusted project or an unreadable file lists nothing: the picker just stays hidden.
        .catch(() => {
          if (current) setGroups([])
        })
    }
    load()
    // A launch.json edited in an editor (often another app) shows once the user comes back.
    window.addEventListener('focus', load)
    return () => {
      current = false
      window.removeEventListener('focus', load)
    }
  }, [folders])
  return groups
}

/** The picker's options: a heading per folder, then its profiles. */
export function launchProfileOptions(groups: readonly LaunchProfiles[]): SelectOption[] {
  return groups.flatMap((group) => [
    { value: `folder:${group.root}`, label: group.name, verbatim: true, section: true, detail: group.root },
    ...group.configs.map((config) => ({
      value: config.id,
      label: config.name,
      verbatim: true,
      icon: configIcon(config),
      // Searching by folder name finds every profile of that project.
      keywords: group.name,
    })),
  ])
}

/** The profile `id` of `groups` and the configurations of the same folder it starts. */
export function findLaunchProfile(groups: readonly LaunchProfiles[], id: string): { config: RunConfig; members: RunConfig[] } | null {
  for (const group of groups) {
    const config = group.configs.find((candidate) => candidate.id === id)
    if (config) {
      const members = group.configs.filter((candidate) => (config.compound ?? []).includes(candidate.id))
      return { config, members }
    }
  }
  return null
}

/** Runs a launch profile as a temporary configuration, the way running from a context does. */
export async function runLaunchProfile(config: RunConfig, members: readonly RunConfig[] = []): Promise<void> {
  if (!useRun.getState().loaded) await loadConfigs()
  // A compound starts its members by id: they must be configurations too.
  for (const member of members) adoptTemporary(member)
  adoptTemporary(config)
  await executeAction('run.run')
}
