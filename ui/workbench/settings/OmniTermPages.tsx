import { AlertTriangle } from 'lucide-react'
import { useEffect, useState } from 'react'

import AgentQuotaSettings, { type QuotaSettingsScope } from '../../features/agent-quota/AgentQuotaSettings'
import { parseQuotaConfig } from '../../features/agent-quota/quotaConfig'
import { registerQuotaCommands, updateQuota } from '../../features/agent-quota/quotaStore'
import AlwaysAwakeModal from '../../features/always-awake/AlwaysAwakeModal'
import { formatDeadline } from '../../features/always-awake/awakeSchedule'
import { useWebAccessBlocked } from '../../features/web-access/useWebAccessBlocked'
import { isWebClient, WEB_ACCESS_FEATURE_ID, WEB_ACCESS_PAGE_ID } from '../../features/web-access/webAccessAPI'
import { appLogo } from '../../assets/appLogo'
import { Row, Section } from '../../ide/features/settings/components/Form'
import styles from '../../ide/features/settings/pages/OmniTerm.module.css'
import { Button } from '../../ide/ui'
import { selectPage } from '../../ide/features/settings/model/staging'
import { useSettingsPages } from '../../ide/workbench/contributions'
import CustomArtSettings from '../../components/CustomArtSettings'
import EditorShortcutsSettings from '../../components/EditorShortcutsSettings'
import GeneralSettings, { type GeneralSettingsSection } from '../../components/GeneralSettings'
import PluginManager from '../../components/PluginManager'
import UpdateSettings from '../../components/UpdateSettings'
import { diag } from '../../diag'
import { useCustomArt } from '../../hooks/useCustomArt'
import { useUpdateActions } from '../../hooks/useUpdateActions'
import { useWorkspaceStore } from '../../platform/workspaceStore'
import { loadShellOptions, type ShellOption } from '../../shellOptions'

import { notifyCustomArtChanged } from './customArtSync'
import { OMNITERM_SETTINGS_PAGES } from './settingsPageIds'
import { TerminalAppearanceForm } from './TerminalAppearanceForm'
import { TerminalCtrlCForm } from './TerminalCtrlCForm'
import { useAppSettings } from './useAppSettings'
import { useDialogHost } from './useDialogHost'

const noop = () => {}

/** One feature's part of the app preferences (the sections of `GeneralSettings`). */
function GeneralSettingsPage({ sections, titledByPage }: { sections: readonly GeneralSettingsSection[]; titledByPage?: boolean }) {
  const { appSettings, setAppSettings } = useAppSettings()
  const { showAlert, host } = useDialogHost()
  if (!appSettings) return null
  return (
    <>
      <GeneralSettings
        appSettings={appSettings}
        setAppSettings={setAppSettings}
        shellOptions={[]}
        showAlert={showAlert}
        onCloseSettings={noop}
        sections={sections}
        titledByPage={titledByPage}
      />
      {host}
    </>
  )
}

/** Settings › Agents › Agent Sessions: what renewing an agent session does. */
export function AgentSessionsPage() {
  return <GeneralSettingsPage sections={['agents']} />
}

/** Settings › Version Control › Git › Git Utilities: the Activity Bar Git button and branch indicator. */
export function GitUtilitiesPage() {
  return <GeneralSettingsPage sections={['git']} titledByPage />
}

/** Settings › Terminal › Files & Attachments: the file viewer's limits and large pastes. */
export function FilesPage() {
  return <GeneralSettingsPage sections={['files']} />
}

/** Settings › Appearance & Behavior › System Settings › Backup & Restore. */
export function BackupPage() {
  return <GeneralSettingsPage sections={['backup']} />
}

/** Settings › Terminal: appearance, Ctrl+C rules, the default shell and workspace, completion and close prompts. */
export function TerminalPage() {
  const { appSettings, setAppSettings, patch } = useAppSettings()
  const { showAlert, host } = useDialogHost()
  const workspaces = useWorkspaceStore((s) => s.workspaces)
  const refreshWorkspaces = useWorkspaceStore((s) => s.refresh)
  const [shellOptions, setShellOptions] = useState<ShellOption[]>([])
  useEffect(() => {
    void refreshWorkspaces()
    void loadShellOptions().then(setShellOptions).catch((error: unknown) => diag.warn('[settings] shell list failed', error))
  }, [refreshWorkspaces])
  if (!appSettings) return null
  return (
    <>
      <TerminalAppearanceForm
        value={appSettings.terminalLook}
        smartColors={appSettings.smartColors}
        onChange={(terminalLook) => patch({ terminalLook })}
        onSmartColorsChange={(smartColors) => patch({ smartColors })}
      />
      <TerminalCtrlCForm value={appSettings.terminalCtrlC} onChange={(terminalCtrlC) => patch({ terminalCtrlC })} />
      <GeneralSettings
        appSettings={appSettings}
        setAppSettings={setAppSettings}
        shellOptions={shellOptions}
        workspaces={workspaces}
        showAlert={showAlert}
        onCloseSettings={noop}
        sections={['terminal']}
      />
      {host}
    </>
  )
}

/** Settings › Appearance › Artwork. */
export function ArtworkPage() {
  const { appSettings } = useAppSettings()
  const art = useCustomArt(!!appSettings?.darkMode)
  if (!appSettings) return null
  return (
    <CustomArtSettings
      idleArtUrlLight={art.idleArtUrlLight}
      idleArtUrlDark={art.idleArtUrlDark}
      loadingArtUrlLight={art.loadingArtUrlLight}
      loadingArtUrlDark={art.loadingArtUrlDark}
      onArtChanged={() => { art.refreshCustomArt(); notifyCustomArtChanged() }}
    />
  )
}

/** Settings › Keymap › Editor Shortcuts (the terminal's file viewer/editor). */
export function EditorShortcutsPage() {
  const { appSettings, setAppSettings } = useAppSettings()
  const { showAlert, host } = useDialogHost()
  if (!appSettings) return null
  return (
    <>
      <EditorShortcutsSettings appSettings={appSettings} setAppSettings={setAppSettings} showAlert={showAlert} />
      {host}
    </>
  )
}

/** The settings page of each bundled plugin that has one (shown as its card's Configure link). */
const PLUGIN_SETTINGS_PAGES: Readonly<Record<string, string>> = {
  'omniterm.agent-quota': OMNITERM_SETTINGS_PAGES.agentQuota,
  'omniterm.always-awake': OMNITERM_SETTINGS_PAGES.alwaysAwake,
  [WEB_ACCESS_FEATURE_ID]: WEB_ACCESS_PAGE_ID,
}

/**
 * Settings › Plugins › Installed (and the Plugins dialog's OmniTerm tab): OmniTerm's built-in
 * features, one card each. `openPage` shows a plugin's settings page; inside Settings it selects it.
 */
export function BuiltinPluginsPage({
  openPage = selectPage,
  onlyPluginId,
}: {
  openPage?: (page: string) => void
  /** Show just this plugin (the Plugins dialog's details pane). */
  onlyPluginId?: string
}) {
  const { showAlert, showConfirm, host } = useDialogHost()
  const pages = useSettingsPages((s) => s.pages)
  const webAccessBlocked = useWebAccessBlocked()
  const configureAction = (pluginId: string) => {
    const page = PLUGIN_SETTINGS_PAGES[pluginId]
    // Web Access is not a registered page: the link to it opens its window.
    const reachable = page === WEB_ACCESS_PAGE_ID ? !isWebClient() : !!page && pages.has(page)
    return page && reachable ? () => openPage(page) : undefined
  }
  return (
    <>
      <PluginManager
        showAlert={showAlert}
        showConfirm={showConfirm}
        configureAction={configureAction}
        blockedReason={(pluginId) => (pluginId === WEB_ACCESS_FEATURE_ID ? webAccessBlocked : undefined)}
        onlyPluginId={onlyPluginId}
      />
      {host}
    </>
  )
}

/**
 * Settings › Agents › Quota (what the agents share) and Settings › Agents › <agent> (`scope` is that
 * agent). The engine runs in the main window; this edits its stored config.
 */
export function AgentQuotaPage({ scope = 'shared' }: { scope?: QuotaSettingsScope }) {
  const { appSettings } = useAppSettings()
  const raw = appSettings?.agentQuota
  useEffect(() => {
    updateQuota((state) => ({ ...state, available: true }))
    return registerQuotaCommands({
      saveConfig: (config) => {
        void Promise.resolve(window.omnitermAPI.settings.save({ agentQuota: config }))
          .catch((error: unknown) => diag.error('[settings] could not save the quota config', error))
      },
    })
  }, [])
  useEffect(() => {
    if (appSettings) updateQuota((state) => ({ ...state, config: parseQuotaConfig(raw) }))
  }, [appSettings, raw])
  if (!appSettings) return null
  return <AgentQuotaSettings refreshCustomArt={notifyCustomArtChanged} scope={scope} />
}

export function ClaudeAgentPage() {
  return <AgentQuotaPage scope="claude" />
}

export function CodexAgentPage() {
  return <AgentQuotaPage scope="codex" />
}

export function AgyAgentPage() {
  return <AgentQuotaPage scope="agy" />
}

/** Settings › Agents › Always Awake. */
export function AlwaysAwakePage() {
  const [status, setStatus] = useState<AlwaysAwakeStatus | null>(null)
  const [editing, setEditing] = useState(false)
  useEffect(() => {
    void window.omnitermAPI.alwaysAwake.getState().then(setStatus).catch(diag.error)
    return window.omnitermAPI.alwaysAwake.onState(setStatus)
  }, [])
  if (!status) return null
  const summary = !status.supported
    ? 'Not supported on this system.'
    : status.enabled
      ? status.alwaysAwake
        ? 'On, always awake.'
        : status.mode === 'always'
          ? `On until ${formatDeadline(status.expiresAtMs)}.`
          : 'On, only while terminals or chats are active.'
      : 'Off. The computer may sleep as usual.'
  return (
    <div className={styles.page}>
      <p className={styles.note}>
        Keeps this computer awake so long-running agent sessions are not interrupted by sleep.
      </p>
      <Section title="Always Awake">
        <Row label="Status">
          <span>{summary}</span>
          <Button size="small" onClick={() => setEditing(true)}>Configure…</Button>
        </Row>
      </Section>
      {status.error && (
        <p className={`${styles.inline} ${styles.error}`}><AlertTriangle className={styles.icon} />{status.error}</p>
      )}
      {editing && <AlwaysAwakeModal status={status} onClose={() => setEditing(false)} onSaved={setStatus} />}
    </div>
  )
}

/** Settings › System Settings › About & Updates. */
export function AboutPage() {
  const { appSettings, setAppSettings } = useAppSettings()
  const { showAlert, host } = useDialogHost()
  const [updateState, setUpdateState] = useState<UpdateState | null>(null)
  const actions = useUpdateActions({ updateState, setUpdateState, showAlert })
  useEffect(() => {
    void window.omnitermAPI.updates.state().then(setUpdateState).catch(diag.error)
    return window.omnitermAPI.updates.onState(setUpdateState)
  }, [])
  if (!appSettings) return null
  return (
    <div className={styles.page}>
      <div className={styles.inline}>
        <img src={appLogo} alt="OmniTerm" className={styles.logo} />
        <div className={styles.fill}>
          <div className={styles.inline}>
            <h2 className={styles.title}>OmniTerm</h2>
            <span className={styles.pill}>v{updateState?.current ?? '…'}</span>
          </div>
          <p className={styles.note}>
            A local terminal and project workspace. Nothing leaves this machine unless you connect it somewhere.
          </p>
        </div>
      </div>
      <UpdateSettings
        appSettings={appSettings}
        setAppSettings={setAppSettings}
        updateState={updateState}
        updateChecking={actions.updateChecking}
        installerChoiceOpen={actions.installerChoiceOpen}
        setInstallerChoiceOpen={actions.setInstallerChoiceOpen}
        checkForUpdates={actions.checkForUpdates}
        skipThisVersion={actions.skipThisVersion}
        clearSkippedVersion={actions.clearSkippedVersion}
        handleDownloadPortable={actions.handleDownloadPortable}
        handleDownloadInstaller={actions.handleDownloadInstaller}
      />
      {host}
    </div>
  )
}
