import { useMemo } from 'react'

import { Select } from '../../ide/ui'

import { findLaunchProfile, launchProfileOptions, runLaunchProfile, useLaunchProfiles } from './launchProfiles'

/**
 * A searchable list of the workspace's VS Code launch profiles, grouped by project; choosing one
 * runs it. Hidden when no project has a runnable `.vscode/launch.json` entry.
 */
export function LaunchProfilePicker() {
  const groups = useLaunchProfiles()
  const options = useMemo(() => launchProfileOptions(groups), [groups])
  if (groups.length === 0) return null
  return (
    <Select
      value={null}
      options={options}
      searchable
      placeholder="VS Code launch profiles…"
      aria-label="Run a VS Code launch profile"
      onChange={(id) => {
        const found = findLaunchProfile(groups, id)
        if (found) void runLaunchProfile(found.config, found.members)
      }}
    />
  )
}
