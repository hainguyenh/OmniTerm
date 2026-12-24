import { OmniTermPluginDetails } from '../plugins/OmniTermPluginDetails'
import { registerOmniTermPluginSource } from '../plugins/omnitermPluginSource'

import { hideInapplicableSettingsPages } from './hiddenSettingsPages'
import { registerOmniTermSettingsPages } from './registerOmniTermSettingsPages'
import { arrangeSettingsByFeature, defineIdeSettingsGroups } from './settingsLayout'

/**
 * OmniTerm's side of the Settings dialog (`file.settings`, opened in-app over the workbench): its
 * own pages (terminal, agents, git, files, backup, artwork, shortcuts, plugins, updates) next to the
 * IDE's, minus the pages for JVM tooling, with the tree arranged by feature and the IDE's own groups
 * listed on request.
 */
export function activateOmniTermSettings(): () => void {
  const disposers = [
    registerOmniTermSettingsPages(),
    hideInapplicableSettingsPages(),
    arrangeSettingsByFeature(),
    defineIdeSettingsGroups(),
    registerOmniTermPluginSource(window.omnitermAPI.plugin, OmniTermPluginDetails),
  ]
  return () => disposers.reverse().forEach((dispose) => dispose())
}
